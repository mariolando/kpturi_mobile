package br.com.kpturi.recorder

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class DeinterleaveTest {
    @Test fun deinterleave4chBufferYields4MonoBuffers() {
        val frames = 5
        val interleaved = ShortArray(frames * 4) { i -> ((i % 4) * 1000 + i / 4).toShort() }
        val out = Array(4) { ShortArray(frames) }
        Deinterleave.split(interleaved, 4, frames, out)
        for (ch in 0 until 4) assertArrayEquals(ShortArray(frames) { (ch * 1000 + it).toShort() }, out[ch])
    }

    @Test fun monoIsCopiedAsIs() {
        val interleaved = shortArrayOf(1, 2, 3)
        val out = arrayOf(ShortArray(3))
        Deinterleave.split(interleaved, 1, 3, out)
        assertArrayEquals(interleaved, out[0])
    }
}
