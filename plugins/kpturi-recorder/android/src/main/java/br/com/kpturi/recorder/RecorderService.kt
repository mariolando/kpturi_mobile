package br.com.kpturi.recorder

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors

/** What the JS side asked for (set before the service starts). */
data class RecorderOptions(
    val sessionId: String,
    val deviceId: String,
    val vad: VadConfig,
    val bitrate: Int,
    val multichannel: Boolean,
    val preferredInputId: Int?,
    /** Mic check: levels only, nothing is recorded or encoded. */
    val meterOnly: Boolean = false,
    /** Phone call: VOICE_RECOGNITION source (falls back to MIC), one channel. */
    val callMode: Boolean = false,
    /** false = the user wants the phone's own mic even with a USB / wired mic plugged in. */
    val preferExternal: Boolean = true,
)

/** Service → plugin events. */
interface RecorderListener {
    fun onSegment(channel: Int, filePath: String, startedAt: String, durationSeconds: Double, pcmSizeBytes: Int, sampleRate: Int)
    fun onLevel(channel: Int, rms: Double, peak: Double, speaking: Boolean)
    fun onInputChanged(inputName: String, channels: Int)
    fun onError(message: String)
}

/**
 * Foreground service (type microphone): keeps recording with the screen off.
 * Reads 16 kHz PCM, one VAD segmenter per channel, and encodes each closed
 * segment to `files/recordings/<uuid>.ogg` on a worker thread.
 */
class RecorderService : Service() {
    companion object {
        private const val TAG = "KpturiRecorder"
        private const val CHANNEL_ID = "kpturi_recording"
        private const val NOTIFICATION_ID = 4711
        const val SAMPLE_RATE = 16000
        const val FRAME = 320 // 20 ms

        @Volatile var options: RecorderOptions? = null
        @Volatile var listener: RecorderListener? = null
        @Volatile var instance: RecorderService? = null
        @Volatile var started: (channels: Int, inputName: String) -> Unit = { _, _ -> }
        @Volatile var startFailed: (message: String) -> Unit = {}
        /** Logged in: keep the app alive in the background (wake word, uploads, presence). */
        @Volatile var keepAlive = false

        fun recordingsDir(context: Context): File = File(context.filesDir, "recordings").apply { mkdirs() }
    }

    private var thread: Thread? = null
    @Volatile private var running = false
    private val encoder = Executors.newSingleThreadExecutor()
    private var wakeLock: PowerManager.WakeLock? = null
    private var audioManager: AudioManager? = null
    private var record: AudioRecord? = null
    private var inputId: Int? = null
    private var currentOptions: RecorderOptions? = null
    private val deviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = reportRoute()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            val opts = currentOptions
            if (opts != null && opts.multichannel && removed.any { it.id == inputId }) {
                // USB interface unplugged mid-meeting: keep the session going
                // on the phone's own mic (channel 0) instead of stopping.
                Thread { restartOnBuiltInMic(opts) }.start()
            } else reportRoute()
        }
    }

    /** Serializes begin / stop / restart / shutdown (they run on different threads). */
    private val lock = Any()
    @Volatile private var readRetries = 0

    private fun restartOnBuiltInMic(opts: RecorderOptions) {
        synchronized(lock) {
            val current = currentOptions ?: return // already shut down
            if (!current.multichannel) return // a second callback for the same unplug
            stopCapture()
            begin(opts.copy(multichannel = false, preferredInputId = null))
        }
        listener?.onInputChanged("Microfone do aparelho", 1)
    }

    /** The mic stopped delivering audio (e.g. taken by another app): reopen it. */
    private fun restartAfterReadError() {
        Thread.sleep(1000L * readRetries.coerceAtMost(5))
        synchronized(lock) {
            val opts = currentOptions ?: return
            stopCapture()
            begin(opts)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val opts = options
        if (opts == null && !keepAlive) {
            stopSelf()
            return START_NOT_STICKY
        }
        startInForeground(recording = opts != null)
        instance = this
        if (opts != null) synchronized(lock) { if (!running) begin(opts) } else holdStandby()
        return START_NOT_STICKY
    }

    /** Standby (no meeting): CPU stays on so the app keeps listening and syncing with the screen off. */
    private var standbyLock: PowerManager.WakeLock? = null

    private fun holdStandby() {
        if (standbyLock?.isHeld == true) return
        standbyLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kpturi:standby").apply { acquire(24 * 60 * 60 * 1000L) }
    }

    private fun releaseStandby() {
        standbyLock?.let { if (it.isHeld) it.release() }
        standbyLock = null
    }

    fun isCapturing(): Boolean = running

    /**
     * Meeting over: stops capture, waits for the last segments to be encoded,
     * then stays alive in standby (logged in) or stops the service.
     */
    fun finishRecording() {
        synchronized(lock) {
            currentOptions = null
            stopCapture()
        }
        runCatching { encoder.submit {}.get(60, java.util.concurrent.TimeUnit.SECONDS) }
        options = null
        if (keepAlive) {
            startInForeground(recording = false)
            holdStandby()
        } else {
            shutdown()
        }
    }

    private fun startInForeground(recording: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "KPTURI", NotificationManager.IMPORTANCE_LOW))
        }
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        val pending = launch?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(if (recording) "KPTURI gravando reunião" else "KPTURI ativo")
            .setContentText(if (recording) "O microfone está gravando a sessão." else "Ouvindo “Hey KPTURI” e sincronizando em segundo plano.")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setContentIntent(pending)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    @SuppressLint("MissingPermission")
    private fun begin(opts: RecorderOptions) {
        audioManager = getSystemService(AudioManager::class.java)
        val input = pickInput(opts)
        val channels = if (opts.multichannel && !opts.callMode) (input?.channelCounts?.maxOrNull() ?: 1).coerceIn(1, 8) else 1
        // 48 kHz end to end (see RatePicker): no conversion in the app.
        val captureRate = RatePicker.pick(input?.sampleRates ?: IntArray(0), opts.callMode)
        val frame = captureRate / 50 // 20 ms
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(captureRate).apply {
            if (channels > 1) setChannelIndexMask((1 shl channels) - 1) else setChannelMask(AudioFormat.CHANNEL_IN_MONO)
        }.build()
        val minBuf = AudioRecord.getMinBufferSize(captureRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        // Phone call: VOICE_RECOGNITION carries both sides on most devices (with
        // the app's accessibility service on); some refuse it, then plain MIC.
        val sources = if (opts.callMode) listOf(MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC)
            else listOf(MediaRecorder.AudioSource.MIC)
        var lastError: Exception? = null
        var rec: AudioRecord? = null
        for (source in sources) {
            try {
                val candidate = AudioRecord.Builder()
                    .setAudioSource(source)
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(maxOf(minBuf, frame * 2 * channels) * 4)
                    .build()
                if (candidate.state == AudioRecord.STATE_INITIALIZED) { rec = candidate; break }
                candidate.release()
            } catch (e: Exception) {
                lastError = e
            }
        }
        if (rec == null) {
            val msg = "Não foi possível abrir o microfone: ${lastError?.message ?: "não inicializou"}"
            listener?.onError(msg)
            val fail = startFailed
            started = { _, _ -> }
            startFailed = {}
            fail(msg)
            options = null
            if (keepAlive) {
                startInForeground(recording = false)
                holdStandby()
            } else {
                stopSelf()
            }
            return
        }
        input?.let { rec.setPreferredDevice(it) }
        inputId = input?.id
        currentOptions = opts
        record = rec
        val actualChannels = rec.channelCount
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kpturi:recording").apply { acquire(12 * 60 * 60 * 1000L) }
        audioManager?.registerAudioDeviceCallback(deviceCallback, null)
        running = true
        try {
            rec.startRecording()
        } catch (e: Exception) {
            val msg = "Não foi possível iniciar o microfone: ${e.message ?: "erro ao gravar"}"
            stopCapture()
            currentOptions = null
            options = null
            listener?.onError(msg)
            val fail = startFailed
            started = { _, _ -> }
            startFailed = {}
            fail(msg)
            if (keepAlive) {
                startInForeground(recording = false)
                holdStandby()
            } else {
                stopSelf()
            }
            return
        }
        val name = rec.routedDevice?.productName?.toString() ?: input?.productName?.toString() ?: "Microfone do aparelho"
        val ok = started
        started = { _, _ -> }
        startFailed = {}
        ok(actualChannels, name)
        // Mono capture on an external multichannel receiver: tell the app how many channels it offers.
        if (input != null && !opts.multichannel) listener?.onInputChanged(name, input.channelCounts.maxOrNull() ?: 1)
        thread = Thread({ loop(rec, opts, actualChannels, captureRate) }, "kpturi-recorder").apply { start() }
    }

    private fun pickInput(opts: RecorderOptions): AudioDeviceInfo? {
        val inputs = audioManager?.getDevices(AudioManager.GET_DEVICES_INPUTS) ?: return null
        val infos = inputs.map { InputInfo(it.id, it.type, it.channelCounts.maxOrNull() ?: 1) }
        val id = InputChooser.choose(infos, opts.multichannel, opts.preferredInputId, opts.callMode, opts.preferExternal) ?: return null
        return inputs.firstOrNull { it.id == id }
    }

    private fun loop(rec: AudioRecord, opts: RecorderOptions, channels: Int, rate: Int) {
        val frame = rate / 50 // 20 ms
        val segmenters = (0 until channels).map { ch ->
            VadSegmenter(opts.vad, rate) { seg -> if (!opts.meterOnly) encodeAsync(ch, seg, opts, rate) }
        }
        // Level meter per 100 ms window: RMS and peak of every sample, per channel.
        val sumSq = DoubleArray(channels)
        val peak = DoubleArray(channels)
        var windowSamples = 0
        var diagRms = 0.0
        var diagPeak = 0.0
        var diagWindows = 0
        val interleaved = ShortArray(frame * channels)
        val frames = Array(channels) { ShortArray(frame) }
        val t0 = System.currentTimeMillis()
        var samples = 0L
        var lastLevel = 0L
        var readFailed = false
        while (running) {
            var read = 0
            while (read < interleaved.size && running) {
                val n = rec.read(interleaved, read, interleaved.size - read)
                if (n < 0) { readFailed = true; break }
                read += n
            }
            if (readFailed || read < interleaved.size) break
            if (samples == rate * 30L) readRetries = 0 // healthy again for 30 s
            val frameStart = t0 + samples * 1000 / rate
            Deinterleave.split(interleaved, channels, frame, frames)
            for (ch in 0 until channels) {
                segmenters[ch].feed(frames[ch], frameStart)
                for (v in frames[ch]) {
                    val x = v / 32768.0
                    sumSq[ch] += x * x
                    val a = kotlin.math.abs(x)
                    if (a > peak[ch]) peak[ch] = a
                }
            }
            windowSamples += frame
            samples += frame
            val now = System.currentTimeMillis()
            if (now - lastLevel >= 100) {
                lastLevel = now
                for (ch in 0 until channels) {
                    val rms = kotlin.math.sqrt(sumSq[ch] / windowSamples)
                    if (opts.callMode) {
                        // Diagnostic (call recording): loudest 100 ms window of each second.
                        if (rms > diagRms) diagRms = rms
                        if (peak[ch] > diagPeak) diagPeak = peak[ch]
                        if (++diagWindows >= 10) {
                            Log.i(TAG, "call level rms=%.4f peak=%.4f".format(diagRms, diagPeak))
                            diagRms = 0.0; diagPeak = 0.0; diagWindows = 0
                        }
                    }
                    listener?.onLevel(ch, rms, peak[ch], segmenters[ch].isSpeaking())
                    sumSq[ch] = 0.0
                    peak[ch] = 0.0
                }
                windowSamples = 0
            }
        }
        segmenters.forEach { it.flush() }
        if (readFailed && running) {
            readRetries += 1
            listener?.onError("O microfone parou de enviar áudio. Tentando reabrir (tentativa $readRetries)…")
            Thread({ restartAfterReadError() }, "kpturi-recorder-retry").start()
        }
    }

    private fun encodeAsync(channel: Int, seg: VadSegmenter.Segment, opts: RecorderOptions, rate: Int) {
        encoder.execute {
            try {
                val file = File(recordingsDir(this), "${UUID.randomUUID()}.ogg")
                // Continuous volume control (never clipped): calls up to 8x, meetings up to 4x.
                val pcm = Agc.process(seg.pcm, rate, if (opts.callMode) CallGain.MAX_GAIN else CallGain.MEETING_MAX_GAIN)
                OpusSegmentEncoder.encode(pcm, file, opts.bitrate, rate)
                val startedAt = Instant.ofEpochMilli(seg.startedAtMs).toString()
                // Sidecar: lets the app recover segments whose event never reached JS.
                val meta = org.json.JSONObject()
                    .put("channel", channel).put("filePath", "recordings/${file.name}").put("startedAt", startedAt)
                    .put("durationSeconds", seg.durationMs / 1000.0).put("pcmSizeBytes", seg.pcm.size * 2)
                    .put("sessionId", opts.sessionId).put("deviceId", opts.deviceId).put("sampleRate", rate)
                File(file.parentFile, file.nameWithoutExtension + ".json").writeText(meta.toString())
                listener?.onSegment(
                    channel, "recordings/${file.name}", startedAt,
                    seg.durationMs / 1000.0, seg.pcm.size * 2, rate,
                )
            } catch (e: Exception) {
                Log.e(TAG, "encode failed", e)
                listener?.onError("Falha ao codificar um trecho: ${e.message}")
            }
        }
    }

    private fun reportRoute() {
        val rec = record ?: return
        val dev = rec.routedDevice
        listener?.onInputChanged(dev?.productName?.toString() ?: "Microfone do aparelho", dev?.channelCounts?.maxOrNull() ?: 1)
    }

    /** Stops reading (closing open segments) but keeps the service alive. */
    private fun stopCapture() {
        running = false
        if (Thread.currentThread() != thread) thread?.join(3000)
        thread = null
        runCatching { record?.stop() }
        record?.release()
        record = null
        audioManager?.unregisterAudioDeviceCallback(deviceCallback)
        wakeLock?.let { if (it.isHeld) it.release() }
    }

    /** Stops capture, closes the open segments and waits for the encoder. */
    fun shutdown() {
        synchronized(lock) {
            currentOptions = null
            stopCapture()
        }
        releaseStandby()
        encoder.shutdown()
        encoder.awaitTermination(30, java.util.concurrent.TimeUnit.SECONDS)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        instance = null
    }

    /** App swiped away: without the WebView nothing listens any more, so leave
     *  standby (the notification would lie). A running meeting keeps recording. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!isCapturing()) Thread { shutdown() }.start()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        if (running || standbyLock != null) shutdown()
        super.onDestroy()
    }
}
