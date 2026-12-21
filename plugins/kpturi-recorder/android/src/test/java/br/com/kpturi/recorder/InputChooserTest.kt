package br.com.kpturi.recorder

import android.media.AudioDeviceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InputChooserTest {
    private val builtin = InputInfo(1, AudioDeviceInfo.TYPE_BUILTIN_MIC, 1)
    private val usb4 = InputInfo(2, AudioDeviceInfo.TYPE_USB_DEVICE, 4)
    private val usb1 = InputInfo(3, AudioDeviceInfo.TYPE_USB_HEADSET, 1)
    private val wired = InputInfo(4, AudioDeviceInfo.TYPE_WIRED_HEADSET, 1)
    private val tel = InputInfo(5, AudioDeviceInfo.TYPE_TELEPHONY, 1)

    @Test fun usesDefaultWithoutExternalMic() = assertNull(InputChooser.choose(listOf(builtin), false, null, false))
    @Test fun prefersUsbOverBuiltin() = assertEquals(2, InputChooser.choose(listOf(builtin, usb4), false, null, false))
    @Test fun picksUsbWithMostChannels() = assertEquals(2, InputChooser.choose(listOf(usb1, usb4, builtin), false, null, false))
    @Test fun usbBeatsWired() = assertEquals(3, InputChooser.choose(listOf(wired, usb1), false, null, false))
    @Test fun wiredWhenNoUsb() = assertEquals(4, InputChooser.choose(listOf(builtin, wired), false, null, false))
    @Test fun callModeKeepsDefault() = assertNull(InputChooser.choose(listOf(builtin, usb4, wired), false, null, true))
    @Test fun preferredIdWins() = assertEquals(1, InputChooser.choose(listOf(builtin, usb4), false, 1, false))
    @Test fun neverTelephony() = assertNull(InputChooser.choose(listOf(tel), false, tel.id, false))
    @Test fun multichannelOnlyUsb() = assertNull(InputChooser.choose(listOf(builtin, wired), true, null, false))
    @Test fun multichannelPicksUsb() = assertEquals(2, InputChooser.choose(listOf(builtin, usb4), true, null, false))
    @Test fun phoneMicWhenExternalNotPreferred() = assertNull(InputChooser.choose(listOf(builtin, usb4, wired), false, null, false, false))
    @Test fun explicitInputBeatsPhoneMicSetting() = assertEquals(2, InputChooser.choose(listOf(builtin, usb4), false, 2, false, false))
    @Test fun hubKeepsUsbEvenIfExternalNotPreferred() = assertEquals(2, InputChooser.choose(listOf(builtin, usb4), true, null, false, false))
}
