import { meeting } from './meeting'

export { meeting }

/** Event the App listens to: the session was ended elsewhere while recording. */
export const ENDED_REMOTELY = 'meeting:ended-remotely'

/** Starts recording the session with this phone's microphone. */
export function startPhoneRecording(sessionId: string, report: (text: string) => void): void {
  meeting
    .begin(sessionId, { onEnded: () => window.dispatchEvent(new Event(ENDED_REMOTELY)) })
    .catch((error) => {
      console.error('[meeting] failed to start recording', error)
      report(`Não consegui abrir o microfone do aparelho: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    })
}
