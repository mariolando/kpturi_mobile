/**
 * User choice of which microphone does what, stored per phone:
 *  - meetings: automatic (external when plugged in) or always the phone's mic;
 *  - voice assistant: the phone's mic (WebView) or the external one through
 *    the native recorder (the WebView cannot see USB audio inputs).
 */
export const MEETING_MIC_KEY = 'mic.meeting'
export const ASSISTANT_MIC_KEY = 'mic.assistant'

export type MeetingMicSetting = 'auto' | 'phone'
export type AssistantMicSetting = 'phone' | 'external'

function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch { /* private storage off: keeps the default */ }
}

export const meetingMicSetting = (): MeetingMicSetting => (read(MEETING_MIC_KEY) === 'phone' ? 'phone' : 'auto')
export const setMeetingMicSetting = (v: MeetingMicSetting): void => write(MEETING_MIC_KEY, v)
export const assistantMicSetting = (): AssistantMicSetting => (read(ASSISTANT_MIC_KEY) === 'external' ? 'external' : 'phone')
export const setAssistantMicSetting = (v: AssistantMicSetting): void => write(ASSISTANT_MIC_KEY, v)

/** Meetings use the external mic (and so free the WebView mic) only in "auto". */
export function meetingUsesExternal(setting: MeetingMicSetting, hasExternal: boolean): boolean {
  return setting === 'auto' && hasExternal
}

export type AssistantSource = 'web' | 'native-external'

/**
 * Where the assistant listens: the native recorder on the external input only
 * when the user chose it, the phone has one, and no meeting owns the recorder.
 */
export function assistantSource(o: { setting: AssistantMicSetting; externalInputId: string | null; meetingActive: boolean; native: boolean }): AssistantSource {
  return o.setting === 'external' && o.native && o.externalInputId !== null && !o.meetingActive ? 'native-external' : 'web'
}

/** First external (not built-in) input id, or null. */
export function externalInputId(inputs: ReadonlyArray<{ id: string; builtin?: boolean }>): string | null {
  return inputs.find((i) => !i.builtin)?.id ?? null
}
