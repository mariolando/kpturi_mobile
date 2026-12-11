package br.com.kpturi.recorder

import org.junit.Assert.assertEquals
import org.junit.Test

class CallGainTest {
    @Test fun quietCallIsBroughtUpToTheTarget() {
        val pcm = ShortArray(1000) { if (it % 2 == 0) 1000 else -1000 } // peak ≈ 0.03
        val out = CallGain.normalize(pcm)
        assertEquals(8000, out.maxOf { kotlin.math.abs(it.toInt()) }) // capped at 8x
    }

    @Test fun reachesTargetPeakWithoutClipping() {
        val pcm = ShortArray(100) { if (it == 50) 8000 else 100 } // peak ≈ 0.244
        val out = CallGain.normalize(pcm)
        assertEquals(0.7 * 32767, out[50].toDouble(), 2.0)
    }

    @Test fun loudOrSilentAudioIsLeftAlone() {
        val loud = ShortArray(10) { 30000 }
        assertEquals(30000, CallGain.normalize(loud)[0].toInt())
        val silent = ShortArray(10)
        assertEquals(0, CallGain.normalize(silent)[0].toInt())
    }
}
