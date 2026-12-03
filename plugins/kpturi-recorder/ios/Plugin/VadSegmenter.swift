import Foundation

struct VadConfig {
    var speechRms: Double
    var minPeakRms: Double
    var silenceMs: Int
    var maxSegmentMs: Int
}

/// Same rules as the Android VadSegmenter: open on speech, close after
/// `silenceMs` of silence (trailing silence trimmed) or at `maxSegmentMs`,
/// drop if the loudest frame stays under `minPeakRms`.
final class VadSegmenter {
    struct Segment {
        let pcm: [Int16]
        let startedAtMs: Int64
        let durationMs: Int64
        let peakRms: Double
    }

    private let cfg: VadConfig
    private let sampleRate: Int
    private let onSegment: (Segment) -> Void
    private var buf: [Int16] = []
    private var lastSpeechEnd = 0
    private var active = false
    private var startedAtMs: Int64 = 0
    private var silenceMs = 0.0
    private var peak = 0.0
    private(set) var lastRms = 0.0

    init(_ cfg: VadConfig, sampleRate: Int, onSegment: @escaping (Segment) -> Void) {
        self.cfg = cfg
        self.sampleRate = sampleRate
        self.onSegment = onSegment
    }

    var isSpeaking: Bool { lastRms >= cfg.speechRms }

    func feed(_ frame: [Int16], frameStartMs: Int64) {
        let rms = VadSegmenter.rms(frame)
        lastRms = rms
        let frameMs = Double(frame.count) * 1000.0 / Double(sampleRate)
        let speaking = rms >= cfg.speechRms
        if !active {
            guard speaking else { return }
            active = true
            startedAtMs = frameStartMs
            buf.removeAll(keepingCapacity: true)
            lastSpeechEnd = 0
            silenceMs = 0
            peak = 0
        }
        buf.append(contentsOf: frame)
        if speaking {
            silenceMs = 0
            lastSpeechEnd = buf.count
            peak = max(peak, rms)
        } else {
            silenceMs += frameMs
        }
        if silenceMs >= Double(cfg.silenceMs) {
            close(lastSpeechEnd)
        } else if Int64(buf.count) * 1000 / Int64(sampleRate) >= Int64(cfg.maxSegmentMs) {
            close(buf.count)
        }
    }

    func flush() {
        if active { close(lastSpeechEnd) }
    }

    private func close(_ end: Int) {
        active = false
        guard end > 0, peak >= cfg.minPeakRms else { return }
        let pcm = Array(buf[0..<end])
        onSegment(Segment(pcm: pcm, startedAtMs: startedAtMs, durationMs: Int64(end) * 1000 / Int64(sampleRate), peakRms: peak))
    }

    static func rms(_ frame: [Int16]) -> Double {
        guard !frame.isEmpty else { return 0 }
        var sum = 0.0
        for s in frame {
            let v = Double(s) / 32768.0
            sum += v * v
        }
        return (sum / Double(frame.count)).squareRoot()
    }
}
