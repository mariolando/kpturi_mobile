import { WebPlugin } from '@capacitor/core'
import type { AudioInput, KpturiRecorderPlugin, PermissionStatus, RecorderStartOptions } from './definitions'

/**
 * Browser stand-in for development: getUserMedia + MediaRecorder, one file
 * per `maxSegmentMs` (no VAD). Files live in memory (`webRecordings`) and the
 * disk queue reads them from there.
 */
export const webRecordings = new Map<string, Blob>()

export class KpturiRecorderWeb extends WebPlugin implements Pick<KpturiRecorderPlugin, 'start' | 'stop' | 'listInputs' | 'checkPermissions' | 'requestPermissions' | 'keepAlive' | 'batteryStatus' | 'requestBatteryExemption' | 'openAppSettings'> {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private levelTimer: ReturnType<typeof setInterval> | null = null
  private audioCtx: AudioContext | null = null
  private running = false

  async start(o: RecorderStartOptions): Promise<{ channels: number; inputName: string }> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } })
    this.running = true
    const track = this.stream.getAudioTracks()[0]
    this.audioCtx = new AudioContext()
    const analyser = this.audioCtx.createAnalyser()
    this.audioCtx.createMediaStreamSource(this.stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    this.levelTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf)
      const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length)
      const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      this.notifyListeners('level', { channel: 0, rms, peak, speaking: rms >= o.vad.speechRms })
    }, 100)
    this.recordChunk(o)
    return { channels: 1, inputName: track?.label || 'Microfone' }
  }

  private recordChunk(o: RecorderStartOptions): void {
    if (!this.running || !this.stream) return
    const startedAt = new Date()
    const chunks: Blob[] = []
    const rec = new MediaRecorder(this.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: o.bitrate })
    this.recorder = rec
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = () => {
      if (o.meterOnly) return
      const blob = new Blob(chunks, { type: 'audio/webm' })
      const filePath = `web/${crypto.randomUUID()}.webm`
      webRecordings.set(filePath, blob)
      const durationSeconds = (Date.now() - startedAt.getTime()) / 1000
      this.notifyListeners('segment', {
        channel: 0, filePath, startedAt: startedAt.toISOString(), durationSeconds,
        sampleRate: 16000, channels: 1, pcmSizeBytes: Math.round(durationSeconds * 32000),
      })
      this.recordChunk(o)
    }
    rec.start()
    setTimeout(() => rec.state === 'recording' && rec.stop(), o.vad.maxSegmentMs)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.levelTimer) clearInterval(this.levelTimer)
    if (this.recorder?.state === 'recording') this.recorder.stop()
    this.stream?.getTracks().forEach((t) => t.stop())
    await this.audioCtx?.close().catch(() => undefined)
    this.stream = null
  }

  async checkPermissions(): Promise<PermissionStatus> {
    try {
      const st = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      return { microphone: st.state }
    } catch {
      return { microphone: 'prompt' }
    }
  }

  async requestPermissions(): Promise<PermissionStatus> {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true })
      s.getTracks().forEach((t) => t.stop())
      return { microphone: 'granted' }
    } catch {
      return { microphone: 'denied' }
    }
  }

  async keepAlive(): Promise<{ active: boolean }> {
    return { active: false }
  }

  async batteryStatus(): Promise<{ unrestricted: boolean }> {
    return { unrestricted: true }
  }

  async requestBatteryExemption(): Promise<void> {}

  async openAppSettings(): Promise<void> {}

  async listInputs(): Promise<{ inputs: AudioInput[] }> {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return { inputs: devices.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, name: d.label || 'Microfone', channels: 1 })) }
  }
}
