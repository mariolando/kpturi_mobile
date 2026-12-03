import AVFoundation
import Foundation

/// Encodes one 16 kHz mono PCM segment to Ogg/Opus with AVAudioConverter
/// (Opus at 48 kHz, 20 ms packets). Written to `.tmp` and moved into place.
enum OpusSegmentEncoder {
    enum Failure: Error { case format, converter, encode(String) }

    static func encode(_ pcm: [Int16], to target: URL, bitrate: Int) throws {
        guard let inFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else { throw Failure.format }
        var desc = AudioStreamBasicDescription(
            mSampleRate: 48000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
            mFramesPerPacket: 960, mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
        guard let outFormat = AVAudioFormat(streamDescription: &desc),
              let converter = AVAudioConverter(from: inFormat, to: outFormat) else { throw Failure.converter }
        converter.bitRate = bitrate

        guard let input = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: AVAudioFrameCount(max(pcm.count, 1))) else { throw Failure.format }
        input.frameLength = AVAudioFrameCount(pcm.count)
        pcm.withUnsafeBufferPointer { src in
            input.int16ChannelData![0].update(from: src.baseAddress!, count: pcm.count)
        }

        let writer = OggOpusWriter(serial: UInt32(truncatingIfNeeded: target.lastPathComponent.hashValue))
        var fed = false
        let maxPacket = max(converter.maximumOutputPacketSize, 1500)
        while true {
            let out = AVAudioCompressedBuffer(format: outFormat, packetCapacity: 32, maximumPacketSize: maxPacket)
            var error: NSError?
            let status = converter.convert(to: out, error: &error) { _, outStatus in
                if fed {
                    outStatus.pointee = .endOfStream
                    return nil
                }
                fed = true
                outStatus.pointee = .haveData
                return input
            }
            if status == .error { throw Failure.encode(error?.localizedDescription ?? "erro") }
            if let descs = out.packetDescriptions {
                for i in 0..<Int(out.packetCount) {
                    let d = descs[i]
                    let start = out.data.advanced(by: Int(d.mStartOffset)).assumingMemoryBound(to: UInt8.self)
                    writer.writePacket(Array(UnsafeBufferPointer(start: start, count: Int(d.mDataByteSize))))
                }
            }
            if status == .endOfStream || (status == .inputRanDry && fed && out.packetCount == 0) { break }
        }
        let data = writer.finish(totalPcmSamples16k: Int64(pcm.count))
        let tmp = target.appendingPathExtension("tmp")
        try data.write(to: tmp, options: .atomic)
        if FileManager.default.fileExists(atPath: target.path) { try FileManager.default.removeItem(at: target) }
        try FileManager.default.moveItem(at: tmp, to: target)
    }
}
