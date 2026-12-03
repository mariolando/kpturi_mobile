package br.com.kpturi.recorder

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayOutputStream

class OggOpusWriterTest {
    @Test fun crcMatchesKnownVector() {
        // CRC of "OggS" pages uses poly 0x04C11DB7, no reflection; "123456789" → 0x89A1897F.
        assertEquals(0x89A1897FL, OggCrc.compute("123456789".toByteArray()).toLong() and 0xFFFFFFFFL)
    }

    @Test fun writesHeadersAndPacketPages() {
        val out = ByteArrayOutputStream()
        val w = OggOpusWriter(out, serial = 7, preSkip = 312, inputSampleRate = 16000)
        val packet = ByteArray(40) { 0x08 } // TOC 0x08 = SILK 20 ms, 1 frame → 960 samples @48k
        w.writePacket(packet)
        w.writePacket(packet)
        w.finish(totalPcmSamples16k = 640)
        val bytes = out.toByteArray()
        val pages = OggReader.pages(bytes)
        assertEquals(4, pages.size)
        assertArrayEquals("OpusHead".toByteArray(), pages[0].data.copyOfRange(0, 8))
        assertEquals(0x02, pages[0].headerType)
        assertArrayEquals("OpusTags".toByteArray(), pages[1].data.copyOfRange(0, 8))
        assertEquals(312L + 960, pages[2].granule)
        assertEquals(0x04, pages[3].headerType and 0x04)
        assertEquals(312L + 640 * 3, pages[3].granule)
        pages.forEach { assertEquals(it.storedCrc, it.computedCrc) }
    }

    @Test fun packetSamplesFromToc() {
        assertEquals(960, OpusToc.samples48k(byteArrayOf(0x08)))           // SILK 20 ms
        assertEquals(480, OpusToc.samples48k(byteArrayOf(0x40))) // SILK cfg 8 = 10 ms
        assertEquals(1920, OpusToc.samples48k(byteArrayOf(0x09)))          // 2 frames of 20 ms
        assertEquals(2880, OpusToc.samples48k(byteArrayOf(0x0B, 0x03)))    // code 3, 3 frames
    }
}
