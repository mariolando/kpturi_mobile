package br.com.kpturi.recorder

import android.media.MediaCodec
import android.media.MediaFormat
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Encodes one mono PCM segment (48 kHz, or 16 kHz for calls) to an Ogg/Opus file with the platform
 * encoder (MediaCodec "audio/opus", Android 10+). Written to `<name>.tmp`
 * and renamed, so a half-written file is never queued.
 */
object OpusSegmentEncoder {
    private const val TIMEOUT_US = 10_000L

    fun encode(pcm: ShortArray, target: File, bitrate: Int, sampleRate: Int = 16000) {
        val tmp = File(target.parentFile, target.name + ".tmp")
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, sampleRate, 1).apply {
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, sampleRate / 25 * 8) // 40 ms x 4
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            FileOutputStream(tmp).use { fos ->
                val writer = OggOpusWriter(fos, serial = target.name.hashCode(), inputSampleRate = sampleRate)
                val bytes = ByteBuffer.allocate(pcm.size * 2).order(ByteOrder.LITTLE_ENDIAN)
                bytes.asShortBuffer().put(pcm)
                val raw = bytes.array()
                var offset = 0
                var inputDone = false
                var outputDone = false
                var samplesIn = 0L
                val info = MediaCodec.BufferInfo()
                // A stuck codec must not block every later segment on the single encoder thread.
                val deadline = System.nanoTime() + (10_000L + pcm.size * 1000L / sampleRate) * 1_000_000L
                while (!outputDone) {
                    if (System.nanoTime() > deadline) throw IllegalStateException("encoder sem resposta")
                    if (!inputDone) {
                        val idx = codec.dequeueInputBuffer(TIMEOUT_US)
                        if (idx >= 0) {
                            val buf = codec.getInputBuffer(idx)!!
                            buf.clear()
                            val n = minOf(buf.remaining(), raw.size - offset, sampleRate / 25 * 4)
                            val ptsUs = samplesIn * 1_000_000L / sampleRate
                            if (n <= 0) {
                                codec.queueInputBuffer(idx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                buf.put(raw, offset, n)
                                codec.queueInputBuffer(idx, 0, n, ptsUs, 0)
                                offset += n
                                samplesIn += n / 2
                            }
                        }
                    }
                    val out = codec.dequeueOutputBuffer(info, TIMEOUT_US)
                    if (out >= 0) {
                        val buf = codec.getOutputBuffer(out)!!
                        val data = ByteArray(info.size)
                        buf.position(info.offset)
                        buf.get(data)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            preSkipFromHead(data)?.let { writer.setPreSkip(it) }
                        } else if (data.isNotEmpty()) {
                            writer.writePacket(data)
                        }
                        codec.releaseOutputBuffer(out, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
                    }
                }
                writer.finish(pcm.size.toLong())
                fos.fd.sync()
            }
            if (!tmp.renameTo(target)) throw IllegalStateException("rename failed: $target")
        } finally {
            runCatching { codec.stop() }
            codec.release()
            if (tmp.exists()) tmp.delete()
        }
    }

    /** The encoder's csd-0 is an OpusHead; its pre-skip is at byte 10 (LE). */
    private fun preSkipFromHead(csd: ByteArray): Int? {
        if (csd.size < 12 || String(csd, 0, 8) != "OpusHead") return null
        return (csd[10].toInt() and 0xFF) or ((csd[11].toInt() and 0xFF) shl 8)
    }
}
