import XCTest
@testable import KpturiRecorder

/// Mirrors the Kotlin VadSegmenterTest (runs only on a Mac with Xcode).
final class VadSegmenterTests: XCTestCase {
    private let cfg = VadConfig(speechRms: 0.02, minPeakRms: 0.03, silenceMs: 800, maxSegmentMs: 10_000)
    private let frame = 320

    private func speech(_ ms: Int) -> [[Int16]] {
        (0..<(ms / 20)).map { f in
            (0..<frame).map { i in Int16(sin(2 * Double.pi * 220 * Double(f * frame + i) / 16000) * 0.3 * Double(Int16.max)) }
        }
    }

    private func silence(_ ms: Int) -> [[Int16]] { Array(repeating: Array(repeating: 0, count: frame), count: ms / 20) }

    private func run(_ parts: [[[Int16]]], _ config: VadConfig? = nil) -> [VadSegmenter.Segment] {
        var out: [VadSegmenter.Segment] = []
        let seg = VadSegmenter(config ?? cfg, sampleRate: 16000) { out.append($0) }
        var t: Int64 = 1_000_000
        for part in parts { for f in part { seg.feed(f, frameStartMs: t); t += 20 } }
        seg.flush()
        return out
    }

    func testPureSilenceProducesNothing() { XCTAssertTrue(run([silence(5000)]).isEmpty) }

    func testThreeSecondsThenSilenceIsOneSegment() {
        let out = run([speech(3000), silence(1500)])
        XCTAssertEqual(out.count, 1)
        XCTAssertEqual(out[0].durationMs, 3000)
    }

    func testLongSpeechIsCut() {
        let out = run([speech(25_000), silence(1000)])
        XCTAssertEqual(out.count, 3)
        XCTAssertEqual(out[1].startedAtMs, out[0].startedAtMs + 10_000)
    }

    func testSecondSegmentStartsAfterFirstPlusSilence() {
        let out = run([speech(3000), silence(1500), speech(2000), silence(1000)])
        XCTAssertEqual(out.count, 2)
        XCTAssertEqual(out[1].startedAtMs, out[0].startedAtMs + out[0].durationMs + 1500)
    }

    func testOggCrcKnownVector() {
        XCTAssertEqual(OggCrc.compute(Array("123456789".utf8)), 0x89A1_897F)
    }
}
