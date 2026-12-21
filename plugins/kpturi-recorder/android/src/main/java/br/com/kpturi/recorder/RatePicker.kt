package br.com.kpturi.recorder

/**
 * Capture rate: 48 kHz whenever the device supports it (built-in mic, USB
 * lapel receivers fixed at 48 kHz) — recorded and uploaded as is, with no
 * conversion; the server converts to 16 kHz only internally for transcription
 * and voice biometrics. Asking a 48 kHz-only device for 16 kHz makes Android
 * silently fall back to the built-in mic. Phone calls stay at 16 kHz (the
 * telephony path never carries more).
 */
object RatePicker {
    const val HIGH = 48000
    const val CALL = 16000

    fun pick(supported: IntArray, callMode: Boolean = false): Int {
        if (callMode) return CALL
        if (supported.isEmpty() || HIGH in supported) return HIGH
        if (CALL in supported) return CALL
        return supported.max()
    }
}
