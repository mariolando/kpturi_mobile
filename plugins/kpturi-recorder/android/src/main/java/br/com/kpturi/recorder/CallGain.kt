package br.com.kpturi.recorder

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Phone calls are captured far quieter than a meeting mic (≈ -40 dBFS while
 * talking): each segment is raised so its peak reaches TARGET_PEAK, at most
 * MAX_GAIN times, never attenuated and never clipped.
 */
object CallGain {
    const val TARGET_PEAK = 0.7
    const val MAX_GAIN = 8.0
    /** Meetings: a closer mic, so a gentler lift. */
    const val MEETING_MAX_GAIN = 4.0

    fun normalize(pcm: ShortArray, maxGain: Double = MAX_GAIN): ShortArray {
        val peak = pcm.maxOfOrNull { abs(it.toInt()) } ?: 0
        if (peak == 0) return pcm
        val gain = min(maxGain, TARGET_PEAK * 32767 / peak)
        if (gain <= 1.0) return pcm
        return ShortArray(pcm.size) { i -> (pcm[i] * gain).roundToInt().coerceIn(-32768, 32767).toShort() }
    }
}
