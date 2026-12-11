package br.com.kpturi.assistente.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import br.com.kpturi.assistente.call.CallStateTracker.Event;
import org.junit.Test;

public class CallStateTrackerTest {
    private static final int IDLE = 0, OFFHOOK = 2;

    @Test public void dialThenOffhookThenIdle_activeThenEnded() {
        CallStateTracker t = new CallStateTracker();
        t.onDialed(1000);
        assertEquals(Event.ACTIVE, t.onPhoneState(OFFHOOK, 2000));
        assertEquals(Event.ENDED, t.onPhoneState(IDLE, 9000));
    }

    @Test public void initialIdleIsIgnored() {
        CallStateTracker t = new CallStateTracker();
        t.onDialed(1000);
        assertNull(t.onPhoneState(IDLE, 1001));
        assertEquals(Event.ACTIVE, t.onPhoneState(OFFHOOK, 1500));
    }

    @Test public void timeoutAfter60sWithoutActive() {
        CallStateTracker t = new CallStateTracker();
        t.onDialed(1000);
        assertNull(t.onTick(1000 + 59_999));
        assertEquals(Event.TIMEOUT, t.onTick(1000 + 60_000));
        assertNull(t.onTick(1000 + 61_000));
    }

    @Test public void nothingWithoutDial() {
        CallStateTracker t = new CallStateTracker();
        assertNull(t.onPhoneState(OFFHOOK, 1000));
        assertNull(t.onTick(100_000));
    }

    @Test public void secondOffhookIsIgnored() {
        CallStateTracker t = new CallStateTracker();
        t.onDialed(0);
        assertEquals(Event.ACTIVE, t.onPhoneState(OFFHOOK, 10));
        assertNull(t.onPhoneState(OFFHOOK, 20));
        assertNull(t.onTick(120_000));
    }
}
