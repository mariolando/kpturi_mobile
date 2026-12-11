package br.com.kpturi.recorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class VadSegmenterTest {
    private val cfg = VadConfig(speechRms = 0.02, minPeakRms = 0.03, silenceMs = 800, maxSegmentMs = 10_000)
    private val frame = 320 // 20 ms at 16 kHz

    private fun speech(ms: Int): List<ShortArray> = (0 until ms / 20).map { f ->
        ShortArray(frame) { i -> (sin(2 * PI * 220 * (f * frame + i) / 16000.0) * 0.3 * Short.MAX_VALUE).toInt().toShort() }
    }

    private fun silence(ms: Int): List<ShortArray> = (0 until ms / 20).map { ShortArray(frame) }

    private fun run(vararg parts: List<ShortArray>, config: VadConfig = cfg): List<VadSegmenter.Segment> {
        val out = mutableListOf<VadSegmenter.Segment>()
        val seg = VadSegmenter(config, 16000) { out.add(it) }
        var t = 1_000_000L
        for (part in parts) for (f in part) { seg.feed(f, t); t += 20 }
        seg.flush()
        return out
    }

    // Phone call mode: thresholds at 0 = keep everything, cut only at maxSegmentMs.
    @Test fun zeroThresholdsRecordQuietAudioContinuously() {
        val quiet = (0 until 1500).map { f -> ShortArray(frame) { i -> (sin(2 * PI * 220 * (f * frame + i) / 16000.0) * 0.004 * Short.MAX_VALUE).toInt().toShort() } }
        val out = run(quiet, config = VadConfig(speechRms = 0.0, minPeakRms = 0.0, silenceMs = 650, maxSegmentMs = 10_000))
        assertEquals(listOf(10_000L, 10_000L, 10_000L), out.map { it.durationMs })
    }

    @Test fun pureSilenceProducesNothing() {
        assertTrue(run(silence(5000)).isEmpty())
    }

    @Test fun threeSecondsThenSilenceIsOneSegment() {
        val out = run(speech(3000), silence(1500))
        assertEquals(1, out.size)
        assertEquals(3000L, out[0].durationMs)
        assertEquals(1_000_000L, out[0].startedAtMs)
    }

    @Test fun longSpeechIsCut() {
        val out = run(speech(25_000), silence(1000))
        assertEquals(3, out.size)
        assertEquals(10_000L, out[0].durationMs)
        assertEquals(out[0].startedAtMs + 10_000, out[1].startedAtMs)
    }

    @Test fun secondSegmentStartsAfterFirstPlusSilence() {
        val out = run(speech(3000), silence(1500), speech(2000), silence(1000))
        assertEquals(2, out.size)
        assertEquals(out[0].startedAtMs + out[0].durationMs + 1500, out[1].startedAtMs)
    }

    @Test fun quietNoiseIsDropped() {
        val quiet = VadConfig(speechRms = 0.02, minPeakRms = 0.5, silenceMs = 800, maxSegmentMs = 10_000)
        assertTrue(run(speech(2000), silence(1000), config = quiet).isEmpty())
    }
}
