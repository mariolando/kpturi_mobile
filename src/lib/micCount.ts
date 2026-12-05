import type { AudioInput } from '../plugins/kpturiRecorder/definitions'

/** Mics this phone really records with right now: the channels of a plugged
 *  USB interface (up to the ones configured), otherwise its own mic only.
 *  Saved channel settings alone never count — the interface may be unplugged. */
export function connectedMicCount(o: { hubOn: boolean; configured: number; inputs: AudioInput[] }): number {
  if (!o.hubOn) return 1
  const usb = Math.max(0, ...o.inputs.filter((i) => i.channels > 1).map((i) => i.channels))
  if (usb < 2) return 1
  return Math.max(1, Math.min(o.configured, usb))
}
