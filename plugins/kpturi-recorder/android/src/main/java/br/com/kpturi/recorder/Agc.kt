package br.com.kpturi.recorder

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Automatic gain control for a recorded segment (calls and meetings).
 *
 * One fixed gain per segment (the old way) made a whole 30 s chunk quieter
 * when it contained a single loud moment (cough, notification). Here the gain
 * follows the voice every 20 ms: it rises slowly towards TARGET_RMS (up to
 * maxGain), a per-frame peak limiter catches loud moments instantly without
 * pulling the smoothed gain down, and below the silence gate the gain is held
 * (pauses and hiss are not pumped up). The output never clips.
 */
object Agc {
    const val TARGET_RMS = 0.12
    private const val GATE_RMS = 0.006
    private const val ATTACK = 0.1   // per 20 ms frame, when the voice gets louder
    private const val RELEASE = 0.02 // per 20 ms frame (~1 s), when it gets quieter
    private const val CEILING = 0.97 * 32767

    fun process(pcm: ShortArray, rate: Int, maxGain: Double): ShortArray {
        val frame = max(1, rate / 50)
        val out = ShortArray(pcm.size)
        var gain = 1.0
        var applied = 1.0
        var i = 0
        while (i < pcm.size) {
            val end = min(pcm.size, i + frame)
            var sum = 0.0
            var peak = 1
            for (k in i until end) {
                val v = pcm[k].toInt()
                sum += v.toDouble() * v
                peak = max(peak, abs(v))
            }
            val rms = sqrt(sum / (end - i)) / 32767
            if (rms >= GATE_RMS) {
                val desired = (TARGET_RMS / rms).coerceIn(1.0, maxGain)
                gain += (desired - gain) * (if (desired < gain) ATTACK else RELEASE)
            }
            val target = min(gain, CEILING / peak) // limiter: this frame only
            for (k in i until end) {
                val g = applied + (target - applied) * (k - i + 1) / (end - i) // no zipper noise
                out[k] = (pcm[k] * g).coerceIn(-CEILING, CEILING).toInt().toShort()
            }
            applied = target
            i = end
        }
        return out
    }
}
