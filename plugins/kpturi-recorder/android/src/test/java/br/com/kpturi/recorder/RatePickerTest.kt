package br.com.kpturi.recorder

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayOutputStream

class RatePickerTest {
    @Test fun prefers48kHz() {
        assertEquals(48000, RatePicker.pick(intArrayOf(48000)))             // USB lapel receiver
        assertEquals(48000, RatePicker.pick(intArrayOf(8000, 16000, 48000))) // built-in mic
        assertEquals(48000, RatePicker.pick(intArrayOf()))                   // "any rate"
        assertEquals(16000, RatePicker.pick(intArrayOf(8000, 16000, 44100).filter { it != 44100 }.toIntArray()))
        assertEquals(44100, RatePicker.pick(intArrayOf(32000, 44100)))       // best it has
    }

    @Test fun callsStayAt16kHz() {
        assertEquals(16000, RatePicker.pick(intArrayOf(48000), callMode = true))
    }

    @Test fun oggGranuleAt48kHz() {
        val out = ByteArrayOutputStream()
        val w = OggOpusWriter(out, serial = 1, preSkip = 312, inputSampleRate = 48000)
        w.writePacket(ByteArray(40) { 0x08 })
        w.finish(totalPcmSamples16k = 960) // samples at the input rate
        assertEquals(312L + 960, OggReader.pages(out.toByteArray()).last().granule)
    }
}
