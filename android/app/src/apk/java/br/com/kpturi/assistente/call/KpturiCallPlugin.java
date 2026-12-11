package br.com.kpturi.assistente.call;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.CallLog;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyManager;
import androidx.activity.result.ActivityResult;
import br.com.kpturi.recorder.RecorderService;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * "Ligar e gravar" (apk flavor only): picks a contact, dials it with the
 * normal dialer and reports the call state ('active' | 'ended' | 'timeout')
 * so the JS side records it with the KpturiRecorder plugin.
 */
@CapacitorPlugin(
    name = "KpturiCall",
    permissions = {
        @Permission(alias = "phone", strings = { Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE, Manifest.permission.READ_CALL_LOG }),
    }
)
public class KpturiCallPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final CallStateTracker tracker = new CallStateTracker();
    private TelephonyManager telephony;
    private Object stateCallback; // TelephonyCallback (API 31+) or PhoneStateListener
    private Runnable ticker;
    private boolean speaker;
    private long dialedAt;
    private boolean watching;

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(new JSObject().put("accessibility", accessibilityOn()).put("phone", phoneState()).put("inCall", inCall()));
    }

    @PluginMethod
    public void requestPhonePermission(PluginCall call) {
        if (getPermissionState("phone") == PermissionState.GRANTED) {
            call.resolve(new JSObject().put("phone", "granted"));
            return;
        }
        requestPermissionForAlias("phone", call, "phonePermissionDone");
    }

    @PermissionCallback
    private void phonePermissionDone(PluginCall call) {
        call.resolve(new JSObject().put("phone", phoneState()));
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void pickContact(PluginCall call) {
        // Picking from Phone.CONTENT_URI grants read access to the chosen row only:
        // no READ_CONTACTS permission needed.
        Intent i = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        startActivityForResult(call, i, "contactPicked");
    }

    @ActivityCallback
    private void contactPicked(PluginCall call, ActivityResult result) {
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        String[] cols = { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER };
        try (Cursor c = getContext().getContentResolver().query(uri, cols, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                call.resolve(new JSObject().put("name", c.getString(0) == null ? "" : c.getString(0)).put("number", c.getString(1)));
                return;
            }
        } catch (Exception e) {
            call.reject("Não consegui ler o contato: " + e.getMessage());
            return;
        }
        call.resolve(new JSObject().put("cancelled", true));
    }

    @PluginMethod
    public void dial(PluginCall call) {
        String number = call.getString("number", "").trim();
        if (number.isEmpty()) {
            call.reject("Número vazio");
            return;
        }
        if (getPermissionState("phone") != PermissionState.GRANTED) {
            call.reject("Permissão de telefone negada");
            return;
        }
        if (inCall()) {
            call.reject("Você já está em uma ligação");
            return;
        }
        speaker = Boolean.TRUE.equals(call.getBoolean("speaker", false));
        stopWatching();
        dialedAt = System.currentTimeMillis();
        tracker.onDialed(dialedAt);
        startWatching();
        Intent i = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(number))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (Exception e) {
            stopWatching();
            call.reject("Não consegui abrir a ligação: " + e.getMessage());
            return;
        }
        call.resolve();
    }

    /** Dial without recording (no state tracking). */
    @PluginMethod
    public void dialOnly(PluginCall call) {
        String number = call.getString("number", "").trim();
        Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    private void onState(int state) {
        main.post(() -> emit(tracker.onPhoneState(state, System.currentTimeMillis())));
    }

    private void emit(CallStateTracker.Event event) {
        if (event == null) return;
        if (event == CallStateTracker.Event.ACTIVE && speaker) {
            AudioManager am = getContext().getSystemService(AudioManager.class);
            am.setMode(AudioManager.MODE_IN_CALL);
            am.setSpeakerphoneOn(true);
        }
        if (event == CallStateTracker.Event.ACTIVE) {
            notifyListeners("callState", new JSObject().put("state", "active"), true);
            return;
        }
        stopWatching();
        if (event == CallStateTracker.Event.TIMEOUT) {
            notifyListeners("callState", new JSObject().put("state", "timeout"), true);
            return;
        }
        // OFFHOOK comes when the call is placed, not when it is answered: the
        // call log (written right after hang-up) tells whether anyone picked up.
        final long since = dialedAt;
        main.postDelayed(() -> notifyListeners("callState",
            new JSObject().put("state", "ended").put("answered", answered(since)), true), 1500);
    }

    /** Duration of the app's outgoing call in the call log; unknown → true (keep the recording). */
    private boolean answered(long since) {
        String[] cols = { CallLog.Calls.DURATION };
        String where = CallLog.Calls.TYPE + " = ? AND " + CallLog.Calls.DATE + " >= ?";
        String[] args = { String.valueOf(CallLog.Calls.OUTGOING_TYPE), String.valueOf(since - 5000) };
        try (Cursor c = getContext().getContentResolver().query(CallLog.Calls.CONTENT_URI, cols, where, args, CallLog.Calls.DATE + " DESC")) {
            if (c != null && c.moveToFirst()) return c.getLong(0) > 0;
        } catch (Exception e) {
            // no READ_CALL_LOG or no log: keep the recording
        }
        return true;
    }

    private boolean inCall() {
        try {
            TelephonyManager tm = getContext().getSystemService(TelephonyManager.class);
            return tm != null && tm.getCallState() != TelephonyManager.CALL_STATE_IDLE;
        } catch (SecurityException e) {
            return false;
        }
    }

    /** App closed mid-call (WebView gone): nobody would stop the recorder at hang-up. */
    @Override
    protected void handleOnDestroy() {
        boolean wasWatching = watching;
        stopWatching();
        if (wasWatching) {
            RecorderService svc = RecorderService.Companion.getInstance();
            if (svc != null) new Thread(svc::finishRecording).start();
        }
        super.handleOnDestroy();
    }

    @SuppressWarnings("deprecation")
    private void startWatching() {
        telephony = getContext().getSystemService(TelephonyManager.class);
        watching = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            CallStateCallback cb = new CallStateCallback();
            telephony.registerTelephonyCallback(getContext().getMainExecutor(), cb);
            stateCallback = cb;
        } else {
            PhoneStateListener l = new PhoneStateListener() {
                @Override public void onCallStateChanged(int state, String phoneNumber) { onState(state); }
            };
            telephony.listen(l, PhoneStateListener.LISTEN_CALL_STATE);
            stateCallback = l;
        }
        ticker = new Runnable() {
            @Override public void run() {
                emit(tracker.onTick(System.currentTimeMillis()));
                if (ticker == this) main.postDelayed(this, 1000);
            }
        };
        main.postDelayed(ticker, 1000);
    }

    @SuppressWarnings("deprecation")
    private void stopWatching() {
        if (ticker != null) main.removeCallbacks(ticker);
        ticker = null;
        watching = false;
        if (telephony != null && stateCallback != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && stateCallback instanceof TelephonyCallback) {
                telephony.unregisterTelephonyCallback((TelephonyCallback) stateCallback);
            } else if (stateCallback instanceof PhoneStateListener) {
                telephony.listen((PhoneStateListener) stateCallback, PhoneStateListener.LISTEN_NONE);
            }
        }
        stateCallback = null;
    }

    private class CallStateCallback extends TelephonyCallback implements TelephonyCallback.CallStateListener {
        @Override public void onCallStateChanged(int state) { onState(state); }
    }

    private String phoneState() {
        PermissionState s = getPermissionState("phone");
        return s == PermissionState.GRANTED ? "granted" : s == PermissionState.DENIED ? "denied" : "prompt";
    }

    private boolean accessibilityOn() {
        Context ctx = getContext();
        String enabled = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        String self = ctx.getPackageName() + "/" + KpturiAccessibilityService.class.getName();
        String shortSelf = ctx.getPackageName() + "/.call.KpturiAccessibilityService";
        for (String s : enabled.split(":")) {
            if (s.equalsIgnoreCase(self) || s.equalsIgnoreCase(shortSelf)) return true;
        }
        return false;
    }
}
