package br.com.kpturi.recorder

import android.media.AudioDeviceInfo

/** What the chooser needs to know about an audio input (testable without Android). */
data class InputInfo(val id: Int, val type: Int, val channels: Int)

/** Decides which input the recorder asks Android to use. */
object InputChooser {
    private val USB = setOf(AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET)
    private val NEVER = setOf(AudioDeviceInfo.TYPE_TELEPHONY, AudioDeviceInfo.TYPE_REMOTE_SUBMIX)

    /** Returns the chosen input id, or null for the system default route. */
    fun choose(inputs: List<InputInfo>, multichannel: Boolean, preferredId: Int?, callMode: Boolean, preferExternal: Boolean = true): Int? {
        val usable = inputs.filter { it.type !in NEVER }
        preferredId?.let { id -> usable.firstOrNull { it.id == id }?.let { return it.id } }
        val usb = usable.filter { it.type in USB }.maxByOrNull { it.channels }
        if (multichannel) return usb?.id
        if (callMode) return null // a phone call keeps the default route
        if (!preferExternal) return null // user chose the phone's own microphone
        if (usb != null) return usb.id
        return usable.firstOrNull { it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET }?.id
    }
}
