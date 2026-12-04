import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { MicCheck, SILENCE_MS, TURN_MS, type ChannelResult } from './micCheck'

export type CheckStep =
  | { kind: 'starting' }
  | { kind: 'silence'; remainingMs: number }
  | { kind: 'turn'; channel: number; channels: number; remainingMs: number; level: number }
  | { kind: 'done'; results: ChannelResult[] }
  | { kind: 'error'; message: string }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Runs the mic check on the native recorder (phone mic or every channel of
 * the USB interface) in "meter only" mode: nothing is recorded.
 */
export async function runMicCheck(multichannel: boolean, onStep: (s: CheckStep) => void): Promise<ChannelResult[] | null> {
  onStep({ kind: 'starting' })
  let check: MicCheck | null = null
  let phase: 'silence' | number | null = null
  let level = 0
  const handle = await KpturiRecorder.addListener('level', (l) => {
    if (l.channel === phase) level = l.rms
    if (check && phase !== null) check.add(phase, { channel: l.channel, rms: l.rms, peak: l.peak ?? 0 })
  })
  try {
    const { channels } = await KpturiRecorder.start({
      sessionId: 'mic-check', deviceId: 'mic-check', bitrate: 32000, multichannel, meterOnly: true,
      vad: { speechRms: 0.02, minPeakRms: 0.03, silenceMs: 900, maxSegmentMs: 30000 },
    })
    check = new MicCheck(channels)
    phase = 'silence'
    for (let t = SILENCE_MS; t > 0; t -= 250) { onStep({ kind: 'silence', remainingMs: t }); await wait(250) }
    for (let ch = 0; ch < channels; ch++) {
      phase = ch
      for (let t = TURN_MS; t > 0; t -= 100) {
        onStep({ kind: 'turn', channel: ch, channels, remainingMs: t, level })
        await wait(100)
      }
    }
    phase = null
    const results = check.results()
    onStep({ kind: 'done', results })
    return results
  } catch (error) {
    onStep({ kind: 'error', message: error instanceof Error ? error.message : 'Não foi possível abrir o microfone.' })
    return null
  } finally {
    phase = null
    await KpturiRecorder.stop().catch(() => undefined)
    await handle.remove()
  }
}
