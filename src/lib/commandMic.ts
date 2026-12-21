/**
 * Phone: the voice assistant (wake word / commands) listens through the
 * WebView, which picks Android's default mic. When an external mic is plugged
 * in (USB lavalier receiver, wired headset) the assistant should hear through
 * it too. Android's WebView lists it as e.g. "USB audio" / "Wired headset".
 */
const USB = /usb/i
const WIRED = /wired|headset mic|fone com fio/i
const PHONE = /earpiece|speaker|default|built-?in|padr[aã]o/i

export function pickExternalWebMic(devices: MediaDeviceInfo[]): string | undefined {
  const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
  return (
    inputs.find((d) => USB.test(d.label))?.deviceId ??
    inputs.find((d) => WIRED.test(d.label) && !PHONE.test(d.label))?.deviceId
  )
}

/** The external mic the WebView sees right now (undefined = phone mic). */
export async function findExternalWebMic(md: MediaDevices | undefined = globalThis.navigator?.mediaDevices): Promise<string | undefined> {
  if (!md?.enumerateDevices) return undefined
  return pickExternalWebMic(await md.enumerateDevices())
}
