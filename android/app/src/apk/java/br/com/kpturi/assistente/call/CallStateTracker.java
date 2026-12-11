package br.com.kpturi.assistente.call;

/**
 * Pure state machine for a call started by the app's "Ligar e gravar" button.
 * States are TelephonyManager.CALL_STATE_* values (IDLE=0, RINGING=1, OFFHOOK=2).
 * Nothing is emitted unless the app dialed (only its own calls are recorded).
 */
public class CallStateTracker {
    public enum Event { ACTIVE, ENDED, TIMEOUT }

    private static final int IDLE = 0, OFFHOOK = 2;
    private final long timeoutMs;
    private long dialedAt = -1;
    private boolean active = false;
    private boolean finished = false;

    public CallStateTracker() { this(60_000); }

    public CallStateTracker(long timeoutMs) { this.timeoutMs = timeoutMs; }

    public void onDialed(long nowMs) {
        dialedAt = nowMs;
        active = false;
        finished = false;
    }

    public Event onPhoneState(int state, long nowMs) {
        if (dialedAt < 0 || finished) return null;
        if (state == OFFHOOK && !active) {
            active = true;
            return Event.ACTIVE;
        }
        // An IDLE before OFFHOOK is the initial state reported on registration.
        if (state == IDLE && active) {
            finished = true;
            return Event.ENDED;
        }
        return null;
    }

    public Event onTick(long nowMs) {
        if (dialedAt < 0 || finished || active) return null;
        if (nowMs - dialedAt >= timeoutMs) {
            finished = true;
            return Event.TIMEOUT;
        }
        return null;
    }
}
