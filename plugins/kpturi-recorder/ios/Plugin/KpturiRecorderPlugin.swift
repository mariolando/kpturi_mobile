import AVFoundation
import Capacitor
import Foundation

/// Native recorder: AVAudioEngine captures the selected input (keeps running
/// with the screen locked thanks to UIBackgroundModes=audio), resamples each
/// channel to 16 kHz, cuts segments with the VAD and writes Ogg/Opus files
/// to Documents/recordings (Capacitor `Directory.Data`).
@objc(KpturiRecorderPlugin)
public class KpturiRecorderPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KpturiRecorderPlugin"
    public let jsName = "KpturiRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listInputs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAlive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "batteryStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestBatteryExemption", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
    ]

    /// iOS has no per-app battery optimization to opt out of.
    @objc func batteryStatus(_ call: CAPPluginCall) {
        call.resolve(["unrestricted": true])
    }

    @objc func requestBatteryExemption(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// iOS only allows background audio while recording (the meeting): no standby mode.
    @objc func keepAlive(_ call: CAPPluginCall) {
        call.resolve(["active": false])
    }

    private func micState() -> String {
        switch AVAudioSession.sharedInstance().recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "prompt"
        }
    }

    @objc override public func checkPermissions(_ call: CAPPluginCall) {
        call.resolve(["microphone": micState()])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        AVAudioSession.sharedInstance().requestRecordPermission { _ in
            call.resolve(["microphone": self.micState()])
        }
    }

    private static let sampleRate = 16000
    private static let frame = 320

    private let engine = AVAudioEngine()
    private let work = DispatchQueue(label: "kpturi.recorder")
    private let encodeQueue = DispatchQueue(label: "kpturi.recorder.encode")
    private var segmenters: [VadSegmenter] = []
    private var converters: [AVAudioConverter] = []
    private var pendingSamples: [[Int16]] = []
    private var samplesDone: Int64 = 0
    private var t0Ms: Int64 = 0
    private var lastLevelMs: Int64 = 0
    private var running = false
    private var bitrate = 32000
    private var sessionId = ""
    private var deviceId = ""
    private var vadConfig = VadConfig(speechRms: 0.02, minPeakRms: 0.03, silenceMs: 900, maxSegmentMs: 30000)
    private var multichannel = false
    /// Mic check: levels only, nothing is recorded or encoded.
    private var meterOnly = false
    private var sumSq: [Double] = []
    private var peaks: [Double] = []
    private var windowSamples = 0

    private var recordingsDir: URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let dir = docs.appendingPathComponent("recordings", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    @objc func start(_ call: CAPPluginCall) {
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            guard granted else {
                call.reject("Permissão de microfone negada. Libere o microfone em Ajustes.")
                return
            }
            self.work.async { self.begin(call) }
        }
    }

    private func begin(_ call: CAPPluginCall) {
        if running { finishCapture() }
        guard let sessionId = call.getString("sessionId"), let deviceId = call.getString("deviceId") else {
            call.reject("sessionId e deviceId são obrigatórios")
            return
        }
        self.sessionId = sessionId
        self.deviceId = deviceId
        let vad = call.getObject("vad") ?? [:]
        let cfg = VadConfig(
            speechRms: (vad["speechRms"] as? Double) ?? 0.02,
            minPeakRms: (vad["minPeakRms"] as? Double) ?? 0.03,
            silenceMs: (vad["silenceMs"] as? Int) ?? 900,
            maxSegmentMs: (vad["maxSegmentMs"] as? Int) ?? 30000)
        bitrate = call.getInt("bitrate") ?? 32000
        multichannel = call.getBool("multichannel") ?? false
        meterOnly = call.getBool("meterOnly") ?? false
        vadConfig = cfg

        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .allowBluetooth, .defaultToSpeaker])
            if let inputId = call.getString("inputId"),
               let port = session.availableInputs?.first(where: { $0.uid == inputId }) {
                try session.setPreferredInput(port)
            } else if multichannel, let usb = session.availableInputs?.first(where: { $0.portType == .usbAudio }) {
                try session.setPreferredInput(usb)
            } else if call.getBool("preferExternal") == false,
                      let builtin = session.availableInputs?.first(where: { $0.portType == .builtInMic }) {
                try session.setPreferredInput(builtin)
            }
            try session.setActive(true)
            if multichannel {
                try? session.setPreferredInputNumberOfChannels(session.maximumInputNumberOfChannels)
            }
        } catch {
            call.reject("Não foi possível abrir o microfone: \(error.localizedDescription)")
            return
        }

        do {
            let channels = try startCapture(channels: multichannel ? nil : 1)
            running = true
            NotificationCenter.default.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
            NotificationCenter.default.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
            call.resolve(["channels": channels, "inputName": session.currentRoute.inputs.first?.portName ?? "Microfone do aparelho"])
        } catch {
            call.reject("Não foi possível iniciar a gravação: \(error.localizedDescription)")
        }
    }

    /// Installs the tap and starts the engine. `channels` nil = every channel
    /// of the current input (multichannel interface).
    @discardableResult
    private func startCapture(channels wanted: Int?) throws -> Int {
        let input = engine.inputNode
        let hwFormat = input.inputFormat(forBus: 0)
        let channels = max(1, wanted ?? Int(hwFormat.channelCount))
        guard let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(Self.sampleRate), channels: 1, interleaved: true),
              let monoIn = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: hwFormat.sampleRate, channels: 1, interleaved: false) else {
            throw NSError(domain: "KpturiRecorder", code: 1, userInfo: [NSLocalizedDescriptionKey: "Formato de áudio indisponível"])
        }
        converters = (0..<channels).compactMap { _ in AVAudioConverter(from: monoIn, to: target) }
        pendingSamples = Array(repeating: [], count: channels)
        let cfg = vadConfig
        segmenters = (0..<channels).map { ch in
            VadSegmenter(cfg, sampleRate: Self.sampleRate) { [weak self] seg in self?.encode(channel: ch, seg) }
        }
        samplesDone = 0
        t0Ms = Int64(Date().timeIntervalSince1970 * 1000)
        input.installTap(onBus: 0, bufferSize: 4096, format: hwFormat) { [weak self] buffer, _ in
            self?.work.async { self?.process(buffer, monoIn: monoIn, target: target) }
        }
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw error
        }
        return channels
    }

    private func process(_ buffer: AVAudioPCMBuffer, monoIn: AVAudioFormat, target: AVAudioFormat) {
        guard running, let data = buffer.floatChannelData else { return }
        let frames = Int(buffer.frameLength)
        for ch in 0..<segmenters.count {
            guard let mono = AVAudioPCMBuffer(pcmFormat: monoIn, frameCapacity: AVAudioFrameCount(frames)) else { continue }
            mono.frameLength = AVAudioFrameCount(frames)
            let srcIndex = min(ch, Int(buffer.format.channelCount) - 1)
            mono.floatChannelData![0].update(from: data[srcIndex], count: frames)
            let ratio = Double(Self.sampleRate) / monoIn.sampleRate
            guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(frames) * ratio) + 64) else { continue }
            var given = false
            _ = converters[ch].convert(to: out, error: nil) { _, status in
                if given { status.pointee = .noDataNow; return nil }
                given = true
                status.pointee = .haveData
                return mono
            }
            let n = Int(out.frameLength)
            if n > 0 { pendingSamples[ch].append(contentsOf: UnsafeBufferPointer(start: out.int16ChannelData![0], count: n)) }
        }
        // Feed every channel frame by frame, in lock-step, with the same clock.
        while pendingSamples.allSatisfy({ $0.count >= Self.frame }) && !pendingSamples.isEmpty {
            let start = t0Ms + samplesDone * 1000 / Int64(Self.sampleRate)
            if sumSq.count != segmenters.count {
                sumSq = Array(repeating: 0, count: segmenters.count)
                peaks = Array(repeating: 0, count: segmenters.count)
                windowSamples = 0
            }
            for ch in 0..<segmenters.count {
                let frame = Array(pendingSamples[ch].prefix(Self.frame))
                pendingSamples[ch].removeFirst(Self.frame)
                segmenters[ch].feed(frame, frameStartMs: start)
                for v in frame {
                    let x = Double(v) / 32768.0
                    sumSq[ch] += x * x
                    peaks[ch] = max(peaks[ch], abs(x))
                }
            }
            windowSamples += Self.frame
            samplesDone += Int64(Self.frame)
        }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        if now - lastLevelMs >= 100 {
            lastLevelMs = now
            for (ch, s) in segmenters.enumerated() {
                let rms = windowSamples > 0 && ch < sumSq.count ? (sumSq[ch] / Double(windowSamples)).squareRoot() : s.lastRms
                let peak = ch < peaks.count ? peaks[ch] : 0
                notifyListeners("level", data: ["channel": ch, "rms": rms, "peak": peak, "speaking": s.isSpeaking])
                if ch < sumSq.count { sumSq[ch] = 0; peaks[ch] = 0 }
            }
            windowSamples = 0
        }
    }

    private func encode(channel: Int, _ seg: VadSegmenter.Segment) {
        if meterOnly { return }
        let sessionId = self.sessionId, deviceId = self.deviceId, bitrate = self.bitrate
        let dir = recordingsDir
        encodeQueue.async {
            let name = UUID().uuidString.lowercased()
            let file = dir.appendingPathComponent("\(name).ogg")
            let startedAt = ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: Double(seg.startedAtMs) / 1000))
            do {
                try OpusSegmentEncoder.encode(seg.pcm, to: file, bitrate: bitrate)
                let meta: [String: Any] = [
                    "channel": channel, "filePath": "recordings/\(name).ogg", "startedAt": startedAt,
                    "durationSeconds": Double(seg.durationMs) / 1000, "pcmSizeBytes": seg.pcm.count * 2,
                    "sessionId": sessionId, "deviceId": deviceId,
                ]
                // Sidecar: lets the app recover segments whose event never reached JS.
                if let json = try? JSONSerialization.data(withJSONObject: meta) {
                    try? json.write(to: dir.appendingPathComponent("\(name).json"), options: .atomic)
                }
                self.notifyListeners("segment", data: [
                    "channel": channel, "filePath": "recordings/\(name).ogg", "startedAt": startedAt,
                    "durationSeconds": Double(seg.durationMs) / 1000, "sampleRate": 16000, "channels": 1,
                    "pcmSizeBytes": seg.pcm.count * 2,
                ], retainUntilConsumed: true)
            } catch {
                self.notifyListeners("error", data: ["message": "Falha ao codificar um trecho: \(error)"])
            }
        }
    }

    @objc private func routeChanged(_ note: Notification) {
        let route = AVAudioSession.sharedInstance().currentRoute
        let input = route.inputs.first
        let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init)
        if running && multichannel && reason == .oldDeviceUnavailable {
            // USB interface unplugged: keep the meeting going on the built-in mic.
            work.async {
                self.engine.inputNode.removeTap(onBus: 0)
                self.engine.stop()
                self.segmenters.forEach { $0.flush() }
                self.multichannel = false
                do {
                    try self.startCapture(channels: 1)
                    self.notifyListeners("inputChanged", data: ["inputName": input?.portName ?? "Microfone do aparelho", "channels": 1])
                } catch {
                    self.running = false
                    self.notifyListeners("error", data: ["message": "Não foi possível continuar no microfone do aparelho: \(error.localizedDescription)"])
                }
            }
            return
        }
        notifyListeners("inputChanged", data: [
            "inputName": input?.portName ?? "Microfone do aparelho",
            "channels": input?.channels?.count ?? 1,
        ])
    }

    @objc private func interrupted(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .ended && running {
            work.async {
                try? AVAudioSession.sharedInstance().setActive(true)
                try? self.engine.start()
            }
        }
    }

    private func finishCapture() {
        running = false
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        NotificationCenter.default.removeObserver(self)
        segmenters.forEach { $0.flush() }
        segmenters = []
    }

    @objc func stop(_ call: CAPPluginCall) {
        work.async {
            if self.running { self.finishCapture() }
            // Wait for the segments still being encoded.
            self.encodeQueue.sync {}
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            call.resolve()
        }
    }

    @objc func listInputs(_ call: CAPPluginCall) {
        let session = AVAudioSession.sharedInstance()
        let inputs = (session.availableInputs ?? []).map { port -> [String: Any] in
            [
                "id": port.uid,
                "name": port.portName,
                "channels": port.channels?.count ?? 1,
                "builtin": port.portType == .builtInMic,
            ]
        }
        call.resolve(["inputs": inputs])
    }
}
