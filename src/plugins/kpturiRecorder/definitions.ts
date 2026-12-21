import type { PluginListenerHandle } from '@capacitor/core'

export interface RecorderStartOptions {
  sessionId: string
  /** device_id of this phone (registered with the user's login). */
  deviceId: string
  vad: { speechRms: number; minPeakRms: number; silenceMs: number; maxSegmentMs: number }
  /** Opus bitrate (default 32000). */
  bitrate: number
  /** Read every channel of a multichannel USB interface separately. */
  multichannel: boolean
  /** Preferred input (id from listInputs); default = the device microphone. */
  inputId?: string
  /** Mic check: emit levels only, record nothing. */
  meterOnly?: boolean
  /** Android: recording a phone call (VOICE_RECOGNITION source, one channel). */
  callMode?: boolean
  /** Android: false = always the phone's own mic, even with a USB / wired mic plugged in (default true). */
  preferExternal?: boolean
}

export interface SegmentReady {
  channel: number
  /** Relative to the app's data directory (Capacitor `Directory.Data`). */
  filePath: string
  /** ISO time the first sample was recorded (not the upload time). */
  startedAt: string
  durationSeconds: number
  /** 48000 (16000 in phone calls). */
  sampleRate: number
  channels: 1
  pcmSizeBytes: number
}

export interface LevelEvent { channel: number; rms: number; peak?: number; speaking: boolean }
export interface InputChanged { inputName: string; channels: number }
export interface AudioInput { id: string; name: string; channels: number; /** The phone's own microphone. */ builtin?: boolean }

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'
export interface PermissionStatus { microphone: MicPermissionState; notifications?: MicPermissionState; bluetooth?: MicPermissionState }

export interface KpturiRecorderPlugin {
  checkPermissions(): Promise<PermissionStatus>
  requestPermissions(options?: { permissions: Array<'microphone' | 'notifications' | 'bluetooth'> }): Promise<PermissionStatus>
  start(options: RecorderStartOptions): Promise<{ channels: number; inputName: string }>
  stop(): Promise<void>
  listInputs(): Promise<{ inputs: AudioInput[] }>
  /** Android: keeps the app alive in the background while logged in. iOS/web: no-op (active=false). */
  keepAlive(options: { enabled: boolean }): Promise<{ active: boolean }>
  /** Android: true when the app is not restricted by battery optimization. iOS/web: always true. */
  batteryStatus(): Promise<{ unrestricted: boolean }>
  requestBatteryExemption(): Promise<void>
  openAppSettings(): Promise<void>
  addListener(event: 'segment', cb: (s: SegmentReady) => void): Promise<PluginListenerHandle>
  addListener(event: 'level', cb: (l: LevelEvent) => void): Promise<PluginListenerHandle>
  addListener(event: 'inputChanged', cb: (i: InputChanged) => void): Promise<PluginListenerHandle>
  /** Capture or encoding failed (the recorder retries capture by itself). */
  addListener(event: 'error', cb: (e: { message: string }) => void): Promise<PluginListenerHandle>
  removeAllListeners(): Promise<void>
}
