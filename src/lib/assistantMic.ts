/**
 * Decides (and applies) where the voice assistant listens: the WebView mic, or
 * the native recorder on the external input (see micRouting / nativeChunk).
 * While the native capture is in use the WebView mic is suspended.
 */
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { getPhoneDeviceId } from './auth'
import { meeting } from './meeting'
import { assistantMicSetting, assistantSource, externalInputId, type AssistantSource } from './micRouting'
import type { NativeChunkDeps } from './nativeChunk'
import { resumeWebMic, suspendWebMic } from './webMic'

export const ASSISTANT_WEBMIC_REASON = 'assistant-external'
export const MIC_SETTINGS_EVENT = 'mic:settings'

let current: { source: AssistantSource; inputId: string | null } = { source: 'web', inputId: null }

export const assistantSourceNow = (): AssistantSource => current.source
export const assistantInputId = (): string | null => current.inputId

/** Re-reads setting + inputs + meeting state; suspends / resumes the WebView mic on change. */
export async function refreshAssistantSource(): Promise<AssistantSource> {
  let inputId: string | null = null
  const setting = assistantMicSetting()
  if (setting === 'external' && Capacitor.isNativePlatform()) {
    inputId = externalInputId((await KpturiRecorder.listInputs().catch(() => ({ inputs: [] }))).inputs)
  }
  const source = assistantSource({ setting, externalInputId: inputId, meetingActive: meeting.active(), native: Capacitor.isNativePlatform() })
  const was = current.source
  current = { source, inputId }
  if (source === 'native-external' && was !== 'native-external') await suspendWebMic(ASSISTANT_WEBMIC_REASON)
  else if (source === 'web' && was === 'native-external') resumeWebMic(ASSISTANT_WEBMIC_REASON)
  return source
}

export const nativeChunkDeps: NativeChunkDeps = {
  recorder: KpturiRecorder,
  deviceId: getPhoneDeviceId,
  readBlob: async (path) => {
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
    const res = await fetch(Capacitor.convertFileSrc(uri))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.blob()
  },
  discard: async (filePath) => {
    for (const path of [filePath, filePath.replace(/\.[^./]+$/, '.json')]) {
      await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => undefined)
    }
  },
}
