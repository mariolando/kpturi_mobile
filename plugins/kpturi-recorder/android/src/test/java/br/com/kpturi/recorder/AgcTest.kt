package br.com.kpturi.recorder

import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt

class AgcTest {
    private val rate = 48000
    private fun tone(seconds: Double, amp: Double) =
        ShortArray((seconds * rate).toInt()) { (amp * 32767 * sin(2 * PI * 300 * it / rate)).toInt().toShort() }
    private fun rms(a: ShortArray, from: Int, to: Int): Double {
        var s = 0.0; for (i in from until to) s += a[i].toDouble() * a[i]; return sqrt(s / (to - from)) / 32767
    }

    @Test fun aLoudMomentDoesNotLowerTheWholeConversation() {
        // quiet talk, a 0.3 s loud spike (cough/notification), quiet talk again
        val pcm = tone(5.0, 0.03) + tone(0.3, 0.95) + tone(5.0, 0.03)
        val out = Agc.process(pcm, rate, maxGain = 8.0)
        val before = rms(out, rate * 3, rate * 5)
        val after = rms(out, out.size - rate * 2, out.size)
        assertTrue("voz baixa foi levantada ($before)", before > 0.1)
        assertTrue("depois do pico volta ao mesmo nível ($before vs $after)", abs(after - before) / before < 0.2)
    }

    @Test fun neverClips() {
        val out = Agc.process(tone(3.0, 0.03) + tone(1.0, 0.99), rate, maxGain = 8.0)
        assertTrue(out.all { it != Short.MAX_VALUE && it != Short.MIN_VALUE })
    }

    @Test fun silenceIsNotAmplified() {
        val noise = ShortArray(rate * 3) { ((it * 7919) % 41 - 20).toShort() } // ~ -64 dBFS hiss
        val out = Agc.process(noise, rate, maxGain = 8.0)
        assertTrue(rms(out, rate, rate * 3) < 2 * rms(noise, rate, rate * 3))
    }
}
