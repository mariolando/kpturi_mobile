package br.com.kpturi.recorder

import android.Manifest
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

@CapacitorPlugin(
    name = "KpturiRecorder",
    permissions = [
        Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
        Permission(alias = "bluetooth", strings = [Manifest.permission.BLUETOOTH_CONNECT]),
    ],
)
class KpturiRecorderPlugin : Plugin(), RecorderListener {

    @PluginMethod
    fun start(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAliases(arrayOf("microphone", "notifications"), call, "permissionsDone")
            return
        }
        doStart(call)
    }

    @PermissionCallback
    private fun permissionsDone(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Permissão de microfone negada. Libere o microfone nas configurações do aparelho.")
            return
        }
        doStart(call)
    }

    private fun doStart(call: PluginCall) {
        val vad = call.getObject("vad") ?: JSObject()
        val opts = RecorderOptions(
            sessionId = call.getString("sessionId") ?: return call.reject("sessionId obrigatório"),
            deviceId = call.getString("deviceId") ?: return call.reject("deviceId obrigatório"),
            vad = VadConfig(
                speechRms = vad.optDouble("speechRms", 0.02),
                minPeakRms = vad.optDouble("minPeakRms", 0.03),
                silenceMs = vad.optInt("silenceMs", 900),
                maxSegmentMs = vad.optInt("maxSegmentMs", 30_000),
            ),
            bitrate = call.getInt("bitrate") ?: 32000,
            multichannel = call.getBoolean("multichannel") ?: false,
            preferredInputId = call.getString("inputId")?.toIntOrNull(),
            meterOnly = call.getBoolean("meterOnly") ?: false,
            callMode = call.getBoolean("callMode") ?: false,
            preferExternal = call.getBoolean("preferExternal") ?: true,
        )
        RecorderService.instance?.let { if (it.isCapturing()) it.finishRecording() }
        RecorderService.options = opts
        RecorderService.listener = this
        RecorderService.started = { channels, name ->
            call.resolve(JSObject().put("channels", channels).put("inputName", name))
        }
        RecorderService.startFailed = { message ->
            call.reject(message)
        }
        val intent = Intent(context, RecorderService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        val svc = RecorderService.instance
        if (svc == null) {
            call.resolve()
            return
        }
        Thread {
            svc.finishRecording()
            call.resolve()
        }.start()
    }

    /** Logged in → keep the app alive in the background (foreground service, notification "KPTURI ativo"). */
    @PluginMethod
    fun keepAlive(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: true
        RecorderService.keepAlive = enabled
        BootReceiver.setWanted(context, enabled)
        BootReceiver.clearReminder(context)
        val svc = RecorderService.instance
        if (enabled) {
            if (getPermissionState("microphone") != PermissionState.GRANTED) {
                call.resolve(JSObject().put("active", false))
                return
            }
            if (svc == null) {
                val intent = Intent(context, RecorderService::class.java)
                context.startForegroundService(intent)
            }
            call.resolve(JSObject().put("active", true))
        } else {
            if (svc != null && !svc.isCapturing()) Thread { svc.shutdown() }.start()
            call.resolve(JSObject().put("active", false))
        }
    }

    /** true = not restricted by battery optimization (Doze / OEM killers). */
    @PluginMethod
    fun batteryStatus(call: PluginCall) {
        val pm = context.getSystemService(android.os.PowerManager::class.java)
        call.resolve(JSObject().put("unrestricted", pm.isIgnoringBatteryOptimizations(context.packageName)))
    }

    /** System dialog "allow to run in the background without restriction?". */
    @PluginMethod
    fun requestBatteryExemption(call: PluginCall) {
        val pm = context.getSystemService(android.os.PowerManager::class.java)
        if (!pm.isIgnoringBatteryOptimizations(context.packageName)) {
            try {
                val i = Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(android.net.Uri.parse("package:" + context.packageName))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(i)
            } catch (e: Exception) {
                openSettings()
            }
        }
        call.resolve()
    }

    /** App details screen (Xiaomi/Samsung "autostart" and battery options live there). */
    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        openSettings()
        call.resolve()
    }

    private fun openSettings() {
        val i = Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(android.net.Uri.parse("package:" + context.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
    }

    @PluginMethod
    fun listInputs(call: PluginCall) {
        val am = context.getSystemService(AudioManager::class.java)
        val arr = JSArray()
        am.getDevices(AudioManager.GET_DEVICES_INPUTS)
            .filter { it.type != AudioDeviceInfo.TYPE_TELEPHONY && it.type != AudioDeviceInfo.TYPE_REMOTE_SUBMIX }
            .forEach {
                arr.put(JSObject().put("id", it.id.toString()).put("name", it.productName.toString()).put("channels", it.channelCounts.maxOrNull() ?: 1).put("builtin", it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC))
            }
        call.resolve(JSObject().put("inputs", arr))
    }

    override fun onSegment(channel: Int, filePath: String, startedAt: String, durationSeconds: Double, pcmSizeBytes: Int, sampleRate: Int) {
        notifyListeners("segment", JSObject()
            .put("channel", channel).put("filePath", filePath).put("startedAt", startedAt)
            .put("durationSeconds", durationSeconds).put("sampleRate", sampleRate).put("channels", 1)
            .put("pcmSizeBytes", pcmSizeBytes), true)
    }

    override fun onLevel(channel: Int, rms: Double, peak: Double, speaking: Boolean) {
        notifyListeners("level", JSObject().put("channel", channel).put("rms", rms).put("peak", peak).put("speaking", speaking))
    }

    override fun onInputChanged(inputName: String, channels: Int) {
        notifyListeners("inputChanged", JSObject().put("inputName", inputName).put("channels", channels))
    }

    override fun onError(message: String) {
        notifyListeners("error", JSObject().put("message", message))
    }
}
