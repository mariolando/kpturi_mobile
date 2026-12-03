package br.com.kpturi.recorder

/** Splits an interleaved multichannel PCM frame into one mono buffer per channel. */
object Deinterleave {
    fun split(interleaved: ShortArray, channels: Int, frames: Int, out: Array<ShortArray>) {
        if (channels == 1) {
            System.arraycopy(interleaved, 0, out[0], 0, frames)
            return
        }
        for (i in 0 until frames) {
            val base = i * channels
            for (ch in 0 until channels) out[ch][i] = interleaved[base + ch]
        }
    }
}
