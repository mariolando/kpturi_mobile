package br.com.kpturi.recorder

/** Minimal Ogg page parser used by the tests to check what the writer produced. */
object OggReader {
    class Page(val headerType: Int, val granule: Long, val data: ByteArray, val storedCrc: Int, val computedCrc: Int)

    fun pages(bytes: ByteArray): List<Page> {
        val out = mutableListOf<Page>()
        var pos = 0
        while (pos < bytes.size) {
            require(String(bytes, pos, 4) == "OggS") { "bad capture pattern at $pos" }
            val headerType = bytes[pos + 5].toInt() and 0xFF
            var granule = 0L
            for (i in 0 until 8) granule = granule or ((bytes[pos + 6 + i].toLong() and 0xFF) shl (8 * i))
            var crc = 0
            for (i in 0 until 4) crc = crc or ((bytes[pos + 22 + i].toInt() and 0xFF) shl (8 * i))
            val nSeg = bytes[pos + 26].toInt() and 0xFF
            var len = 0
            for (i in 0 until nSeg) len += bytes[pos + 27 + i].toInt() and 0xFF
            val headerLen = 27 + nSeg
            val page = bytes.copyOfRange(pos, pos + headerLen + len)
            for (i in 22 until 26) page[i] = 0
            out.add(Page(headerType, granule, bytes.copyOfRange(pos + headerLen, pos + headerLen + len), crc, OggCrc.compute(page)))
            pos += headerLen + len
        }
        return out
    }
}
