import Foundation

/// Ogg CRC-32 (poly 0x04C11DB7, init 0, not reflected, no final xor).
enum OggCrc {
    private static let table: [UInt32] = (0..<256).map { i in
        var r = UInt32(i) << 24
        for _ in 0..<8 { r = (r & 0x8000_0000) != 0 ? (r << 1) ^ 0x04C1_1DB7 : r << 1 }
        return r
    }

    static func compute(_ data: [UInt8]) -> UInt32 {
        var crc: UInt32 = 0
        for b in data { crc = (crc << 8) ^ table[Int(((crc >> 24) ^ UInt32(b)) & 0xFF)] }
        return crc
    }
}

/// Duration of an Opus packet in 48 kHz samples, from its TOC byte.
enum OpusToc {
    static func samples48k(_ packet: [UInt8]) -> Int {
        guard let toc = packet.first.map(Int.init) else { return 0 }
        let config = toc >> 3
        let frame: Int
        if config < 12 { frame = [480, 960, 1920, 2880][config % 4] }
        else if config < 16 { frame = [480, 960][config % 2] }
        else { frame = [120, 240, 480, 960][config % 4] }
        let frames: Int
        switch toc & 3 {
        case 0: frames = 1
        case 1, 2: frames = 2
        default: frames = packet.count > 1 ? Int(packet[1] & 0x3F) : 0
        }
        return frame * frames
    }
}

/// Minimal Ogg Opus muxer (RFC 7845), same layout as the Android writer.
final class OggOpusWriter {
    private var out = [UInt8]()
    private let serial: UInt32
    private var preSkip: Int
    private let inputSampleRate: Int
    private var sequence: UInt32 = 0
    private var granule: Int64 = 0
    private var headersWritten = false
    private var pending: [UInt8]?

    init(serial: UInt32, preSkip: Int = 312, inputSampleRate: Int = 16000) {
        self.serial = serial
        self.preSkip = preSkip
        self.inputSampleRate = inputSampleRate
    }

    func setPreSkip(_ value: Int) {
        precondition(!headersWritten)
        preSkip = value
    }

    private func writeHeaders() {
        guard !headersWritten else { return }
        headersWritten = true
        var head = Array("OpusHead".utf8)
        head += [1, 1]
        head += le16(preSkip)
        head += le32(UInt32(inputSampleRate))
        head += [0, 0, 0]
        writePage(head, granule: 0, headerType: 0x02)
        let vendor = Array("kpturi".utf8)
        var tags = Array("OpusTags".utf8)
        tags += le32(UInt32(vendor.count)) + vendor + le32(0)
        writePage(tags, granule: 0, headerType: 0x00)
        granule = Int64(preSkip)
    }

    func writePacket(_ packet: [UInt8]) {
        writeHeaders()
        if let p = pending { flush(p, eos: false, endGranule: nil) }
        pending = packet
    }

    func finish(totalPcmSamples16k: Int64) -> Data {
        writeHeaders()
        let exact = Int64(preSkip) + totalPcmSamples16k * Int64(48000 / inputSampleRate)
        flush(pending ?? [], eos: true, endGranule: exact)
        pending = nil
        return Data(out)
    }

    private func flush(_ packet: [UInt8], eos: Bool, endGranule: Int64?) {
        granule += Int64(OpusToc.samples48k(packet))
        let g = endGranule.map { min(granule, $0) } ?? granule
        writePage(packet, granule: g, headerType: eos ? 0x04 : 0x00)
    }

    private func writePage(_ data: [UInt8], granule: Int64, headerType: UInt8) {
        var lacing = [UInt8]()
        var remaining = data.count
        while remaining >= 255 { lacing.append(255); remaining -= 255 }
        lacing.append(UInt8(remaining))
        var page = Array("OggS".utf8)
        page += [0, headerType]
        for i in 0..<8 { page.append(UInt8(truncatingIfNeeded: UInt64(bitPattern: granule) >> (8 * UInt64(i)))) }
        page += le32(serial)
        page += le32(sequence)
        sequence += 1
        page += [0, 0, 0, 0]
        page.append(UInt8(lacing.count))
        page += lacing
        page += data
        let crc = le32(OggCrc.compute(page))
        page.replaceSubrange(22..<26, with: crc)
        out += page
    }

    private func le16(_ v: Int) -> [UInt8] { [UInt8(v & 0xFF), UInt8((v >> 8) & 0xFF)] }
    private func le32(_ v: UInt32) -> [UInt8] { (0..<4).map { UInt8((v >> (8 * UInt32($0))) & 0xFF) } }
}
