package br.com.kpturi.recorder

import kotlin.math.max
import kotlin.math.sqrt

data class VadConfig(val speechRms: Double, val minPeakRms: Double, val silenceMs: Int, val maxSegmentMs: Int)

/**
 * Cuts a 16 kHz mono stream into speech segments. A segment opens on the
 * first frame whose RMS reaches `speechRms`, closes after `silenceMs` of
 * silence (trailing silence trimmed) or at `maxSegmentMs`, and is dropped if
 * its loudest frame stays under `minPeakRms`. Times are wall-clock ms of the
 * first recorded sample, so uploads keep the recording time.
 */
class VadSegmenter(private val cfg: VadConfig, private val sampleRate: Int, private val onSegment: (Segment) -> Unit) {
    class Segment(val pcm: ShortArray, val startedAtMs: Long, val durationMs: Long, val peakRms: Double)

    private var buf = ShortArray(sampleRate * 4)
    private var size = 0
    private var lastSpeechEnd = 0
    private var active = false
    private var startedAtMs = 0L
    private var silenceMs = 0.0
    private var peak = 0.0

    var lastRms = 0.0
        private set

    fun feed(frame: ShortArray, frameStartMs: Long) {
        val rms = rms(frame)
        lastRms = rms
        val frameMs = frame.size * 1000.0 / sampleRate
        val speaking = rms >= cfg.speechRms
        if (!active) {
            if (!speaking) return
            active = true
            startedAtMs = frameStartMs
            size = 0
            lastSpeechEnd = 0
            silenceMs = 0.0
            peak = 0.0
        }
        append(frame)
        if (speaking) {
            silenceMs = 0.0
            lastSpeechEnd = size
            peak = max(peak, rms)
        } else {
            silenceMs += frameMs
        }
        when {
            silenceMs >= cfg.silenceMs -> close(lastSpeechEnd)
            size * 1000L / sampleRate >= cfg.maxSegmentMs -> close(size)
        }
    }

    fun isSpeaking(): Boolean = lastRms >= cfg.speechRms

    /** Closes the open segment (end of recording). */
    fun flush() {
        if (active) close(lastSpeechEnd)
    }

    private fun close(end: Int) {
        active = false
        if (end <= 0 || peak < cfg.minPeakRms) return
        val pcm = buf.copyOf(end)
        onSegment(Segment(pcm, startedAtMs, end * 1000L / sampleRate, peak))
    }

    private fun append(frame: ShortArray) {
        if (size + frame.size > buf.size) buf = buf.copyOf(max(buf.size * 2, size + frame.size))
        System.arraycopy(frame, 0, buf, size, frame.size)
        size += frame.size
    }

    companion object {
        fun rms(frame: ShortArray): Double {
            if (frame.isEmpty()) return 0.0
            var sum = 0.0
            for (s in frame) {
                val v = s / 32768.0
                sum += v * v
            }
            return sqrt(sum / frame.size)
        }
    }
}
