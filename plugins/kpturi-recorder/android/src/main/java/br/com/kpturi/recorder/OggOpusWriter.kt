package br.com.kpturi.recorder

import java.io.OutputStream

/** Ogg CRC-32 (poly 0x04C11DB7, init 0, not reflected, no final xor). */
object OggCrc {
    private val table = IntArray(256) { i ->
        var r = i shl 24
        repeat(8) { r = if (r and 0x80000000.toInt() != 0) (r shl 1) xor 0x04C11DB7 else r shl 1 }
        r
    }

    fun compute(data: ByteArray, from: Int = 0, to: Int = data.size): Int {
        var crc = 0
        for (i in from until to) crc = (crc shl 8) xor table[((crc ushr 24) xor (data[i].toInt() and 0xFF)) and 0xFF]
        return crc
    }
}

/** Duration of an Opus packet in 48 kHz samples, from its TOC byte (RFC 6716 §3.1). */
object OpusToc {
    fun samples48k(packet: ByteArray): Int {
        if (packet.isEmpty()) return 0
        val toc = packet[0].toInt() and 0xFF
        val config = toc shr 3
        val frame = when {
            config < 12 -> intArrayOf(480, 960, 1920, 2880)[config % 4]
            config < 16 -> intArrayOf(480, 960)[config % 2]
            else -> intArrayOf(120, 240, 480, 960)[config % 4]
        }
        val frames = when (toc and 3) {
            0 -> 1
            1, 2 -> 2
            else -> if (packet.size > 1) packet[1].toInt() and 0x3F else 0
        }
        return frame * frames
    }
}

/**
 * Minimal Ogg Opus muxer (RFC 7845): OpusHead + OpusTags, then one packet per
 * page with the 48 kHz granule position. `finish` writes the end-of-stream
 * page whose granule trims the encoder's padding to the real PCM length.
 */
class OggOpusWriter(
    private val out: OutputStream,
    private val serial: Int,
    private var preSkip: Int = 312,
    private val inputSampleRate: Int = 16000,
) {
    private var sequence = 0
    private var granule = 0L
    private var headersWritten = false
    private var pending: ByteArray? = null

    fun setPreSkip(value: Int) {
        check(!headersWritten) { "headers already written" }
        preSkip = value
    }

    private fun writeHeaders() {
        if (headersWritten) return
        headersWritten = true
        val head = ByteArray(19)
        "OpusHead".toByteArray().copyInto(head)
        head[8] = 1 // version
        head[9] = 1 // channels
        le16(head, 10, preSkip)
        le32(head, 12, inputSampleRate)
        // output gain 0, mapping family 0
        writePage(head, 0L, 0x02)
        val vendor = "kpturi".toByteArray()
        val tags = ByteArray(8 + 4 + vendor.size + 4)
        "OpusTags".toByteArray().copyInto(tags)
        le32(tags, 8, vendor.size)
        vendor.copyInto(tags, 12)
        le32(tags, 12 + vendor.size, 0)
        writePage(tags, 0L, 0x00)
        granule = preSkip.toLong()
    }

    /** Packets are written one page behind so the last one can carry EOS. */
    fun writePacket(packet: ByteArray) {
        writeHeaders()
        pending?.let { flushPending(it, eos = false, endGranule = null) }
        pending = packet
    }

    fun finish(totalPcmSamples16k: Long) {
        writeHeaders()
        val exact = preSkip + totalPcmSamples16k * (48000 / inputSampleRate)
        val last = pending ?: ByteArray(0)
        pending = null
        flushPending(last, eos = true, endGranule = exact)
        out.flush()
    }

    private fun flushPending(packet: ByteArray, eos: Boolean, endGranule: Long?) {
        granule += OpusToc.samples48k(packet)
        val g = if (endGranule != null) minOf(granule, endGranule) else granule
        writePage(packet, g, if (eos) 0x04 else 0x00)
    }

    private fun writePage(data: ByteArray, granulePos: Long, headerType: Int) {
        val lacing = ArrayList<Int>()
        var remaining = data.size
        while (remaining >= 255) { lacing.add(255); remaining -= 255 }
        lacing.add(remaining)
        require(lacing.size <= 255) { "packet too large for one page" }
        val page = ByteArray(27 + lacing.size + data.size)
        "OggS".toByteArray().copyInto(page)
        page[4] = 0
        page[5] = headerType.toByte()
        for (i in 0 until 8) page[6 + i] = (granulePos ushr (8 * i)).toByte()
        le32(page, 14, serial)
        le32(page, 18, sequence++)
        page[26] = lacing.size.toByte()
        lacing.forEachIndexed { i, v -> page[27 + i] = v.toByte() }
        data.copyInto(page, 27 + lacing.size)
        le32(page, 22, OggCrc.compute(page))
        out.write(page)
    }

    private fun le16(b: ByteArray, at: Int, v: Int) { b[at] = v.toByte(); b[at + 1] = (v shr 8).toByte() }
    private fun le32(b: ByteArray, at: Int, v: Int) { for (i in 0 until 4) b[at + i] = (v shr (8 * i)).toByte() }
}
