import { Capacitor } from '@capacitor/core'
import type { KpturiCallPlugin } from '../plugins/kpturiCall/definitions'
import type { MeetingRecorder } from './meetingRecorder'

export type Contact = { name: string; number: string }
export type StartResult = 'started' | 'busy' | 'needs-accessibility' | 'needs-permission' | 'in-call' | 'no-org' | 'session-failed'
export type CallUiState = 'dialing' | 'recording' | 'finishing' | 'done' | 'not-answered'

export type CallDeps = {
  call: Pick<KpturiCallPlugin, 'status' | 'pickContact' | 'dial' | 'addListener'>
  /** Creates the session on the server (devices not notified); returns its id. */
  startSession(title: string, contactName: string): Promise<string>
  meeting: Pick<MeetingRecorder, 'begin' | 'end'>
  org(): string | null
  /** User setting: speakerphone on when the call becomes active. */
  speaker(): boolean
}

/** "Ligar e gravar" exists only in the Android apk build. */
export function callRecordingAvailable(): boolean {
  return Capacitor.isPluginAvailable('KpturiCall')
}

/**
 * A call started by the app's button: session first, recorder running
 * before dialing (the ring is recorded too), session ended on hang-up or
 * when the call never becomes active (native 60 s limit).
 */
export function createCallRecorder(deps: CallDeps) {
  // One recorded call at a time (Android may report 'resume' twice → two starts).
  let busy = false
  const release = () => { busy = false }

  async function startCall(contact: Contact, on: { state(s: CallUiState): void }): Promise<StartResult> {
    const status = await deps.call.status()
    if (!status.accessibility) return 'needs-accessibility'
    if (status.phone !== 'granted') return 'needs-permission'
    if (status.inCall) return 'in-call'
    if (!deps.org()) return 'no-org'

    let sessionId: string
    try {
      const who = contact.name.trim() || contact.number
      sessionId = await deps.startSession(`Ligação com ${who}`, who)
    } catch {
      return 'session-failed'
    }

    const finish = async (last: CallUiState) => {
      await handle.remove().catch(() => undefined)
      // Unanswered: the server ends it without the ata/Autentique flow.
      await deps.meeting.end(sessionId, { answered: last === 'done' }).catch((err) => console.error('[call] end', err))
      release()
      on.state(last)
    }
    const handle = await deps.call.addListener('callState', (e) => {
      if (e.state === 'active') on.state('recording')
      else if (e.state === 'ended' && e.answered !== false) {
        on.state('finishing')
        void finish('done')
      } else void finish('not-answered')
    })

    try {
      await deps.meeting.begin(sessionId, { onEnded: () => undefined, callMode: true })
      on.state('dialing')
      await deps.call.dial({ number: contact.number, speaker: deps.speaker() })
    } catch (err) {
      await finish('not-answered')
      throw err
    }
    return 'started'
  }

  return {
    async pick(): Promise<Contact | null> {
      const picked = await deps.call.pickContact()
      return 'cancelled' in picked ? null : picked
    },

    async start(contact: Contact, on: { state(s: CallUiState): void }): Promise<StartResult> {
      if (busy) return 'busy'
      busy = true
      try {
        const result = await startCall(contact, on)
        if (result !== 'started') release() // a started call releases when it ends
        return result
      } catch (err) {
        release()
        throw err
      }
    },
  }
}

export type CallRecorder = ReturnType<typeof createCallRecorder>
