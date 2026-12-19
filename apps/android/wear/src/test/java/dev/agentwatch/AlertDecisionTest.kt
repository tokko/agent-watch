package dev.agentwatch

import dev.agentwatch.cloud.Ask
import dev.agentwatch.cloud.Commands
import dev.agentwatch.cloud.PushMsg
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.Snapshot
import dev.agentwatch.cloud.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Notification actions are bound to the alert's own ask, and freshness is judged per session. */
class AlertDecisionTest {
    private fun session(id: String, state: State, askId: String? = null) = Session(
        id = id, harness = "claude", state = state, stateSince = 0, lastEventAt = 0, lastProgressAt = 0,
        title = id, label = id, replyCaps = setOf("approve", "deny", "open"), openUrl = null, lastMessage = null,
        ask = askId?.let { Ask(it, "approval", "Bash: ls", listOf("approve", "deny"), false) },
    )

    private fun snap(rev: Long, vararg s: Session) = Snapshot(rev, 0, s.toList(), "watch")

    private fun alert(rev: Long, id: String, kind: String, askId: String?) =
        PushMsg("alert", rev, null, id, kind, "t", "b", askId)

    @Test fun snapshotLessAlertNewerThanHeld_showsWithoutActions() {
        val d = AlertDecision.of(alert(10, "A", "needs_input", "a-1"), snap(9, session("A", State.WORKING)))
        assertEquals(AlertDecision.Plain, d)
    }

    @Test fun pulledSnapshotHasNewerAsk_alertAIsSuperseded_neverGetsBsButtons() {
        // Alert A (ask a-1) came without a snapshot; the pull returns the same session already on ask a-2.
        val d = AlertDecision.of(alert(10, "A", "needs_input", "a-1"), snap(11, session("A", State.NEEDS_INPUT, "a-2")))
        assertEquals(AlertDecision.Drop, d)
    }

    @Test fun sameAskInPulledSnapshot_getsActionsBoundToIt() {
        val d = AlertDecision.of(alert(10, "A", "needs_input", "a-1"), snap(11, session("A", State.NEEDS_INPUT, "a-1")))
        assertTrue(d is AlertDecision.Actions)
        assertEquals("a-1", (d as AlertDecision.Actions).session.ask?.id)
    }

    @Test fun otherSessionMadeSnapshotNewer_delayedAlertForAIsStillShown() {
        // Session B's change raised the global rev past A's alert; A is still waiting on the same ask.
        val held = snap(20, session("A", State.NEEDS_INPUT, "a-1"), session("B", State.DONE))
        assertTrue(AlertDecision.of(alert(10, "A", "needs_input", "a-1"), held) is AlertDecision.Actions)
    }

    @Test fun sessionMovedOn_delayedAlertDropped() {
        val held = snap(20, session("A", State.WORKING), session("B", State.DONE))
        assertEquals(AlertDecision.Drop, AlertDecision.of(alert(10, "A", "needs_input", "a-1"), held))
    }

    @Test fun removedSession_delayedAlertDropped_currentTestAlertShown() {
        val held = snap(20, session("B", State.DONE))
        assertEquals(AlertDecision.Drop, AlertDecision.of(alert(10, "A", "done", null), held))
        assertEquals(AlertDecision.Plain, AlertDecision.of(alert(20, "smoke:test", "done", null), held))
    }

    @Test fun doneAlertWithoutAsk_matchesDoneSessionWithoutAsk() {
        val held = snap(20, session("A", State.DONE))
        assertTrue(AlertDecision.of(alert(15, "A", "done", null), held) is AlertDecision.Actions)
    }

    @Test fun delayedOlderAlertMatchingCache_neverReplacesNewerSnapshotLessAlert() {
        // Ask a-1 cached at rev 11; snapshot-less alert B (a-2) at rev 12 is shown first.
        val cached = snap(11, session("A", State.NEEDS_INPUT, "a-1"))
        assertEquals(AlertDecision.Plain, AlertDecision.of(alert(12, "A", "needs_input", "a-2"), cached, lastAlertRev = 0))
        // Delayed alert for a-1 at rev 10 still matches the cache, but B (rev 12) was already shown.
        assertEquals(AlertDecision.Drop, AlertDecision.of(alert(10, "A", "needs_input", "a-1"), cached, lastAlertRev = 12))
        // B's own silent re-post after its pull is not older than itself.
        val pulled = snap(12, session("A", State.NEEDS_INPUT, "a-2"))
        assertTrue(AlertDecision.of(alert(12, "A", "needs_input", "a-2"), pulled, lastAlertRev = 12) is AlertDecision.Actions)
        // Another session's alert history does not matter (the memo is per session).
        assertTrue(AlertDecision.of(alert(10, "A", "needs_input", "a-1"), cached, lastAlertRev = 0) is AlertDecision.Actions)
    }

    @Test fun replyIdIsStablePerAskAcrossRetriesAndPaths() {
        val s = session("A", State.NEEDS_INPUT, "a-1")
        val first = Commands.replyId(s.id, s.ask?.id, s.stateSince, "approve")
        // A retry after an ambiguous failure, a re-tap, or the session screen: same answer, same id.
        assertEquals(first, Commands.replyId(s.id, "a-1", s.stateSince, "approve"))
        assertNotEquals(first, Commands.replyId(s.id, "a-1", s.stateSince, "deny"))
        assertNotEquals(first, Commands.replyId(s.id, "a-2", s.stateSince, "approve"))
        assertNotEquals(first, Commands.replyId("B", "a-1", s.stateSince, "approve"))
        // Free text with no ask: stable within the state episode, new once the session moved on.
        assertEquals(Commands.replyId("A", null, 5, "text", "go"), Commands.replyId("A", null, 5, "text", "go"))
        assertNotEquals(Commands.replyId("A", null, 5, "text", "go"), Commands.replyId("A", null, 6, "text", "go"))
        assertNotEquals(Commands.replyId("A", null, 5, "text", "go"), Commands.replyId("A", null, 5, "text", "stop"))
    }

    @Test fun generationsDifferPerAsk_soResultsCannotTouchANewerAlert() {
        assertNotEquals(
            AlertDecision.generation(alert(10, "A", "needs_input", "a-1")),
            AlertDecision.generation(alert(11, "A", "needs_input", "a-2")),
        )
        assertEquals( // the same ask re-alerted keeps its generation (same reply_id on retry)
            AlertDecision.generation(alert(10, "A", "needs_input", "a-1")),
            AlertDecision.generation(alert(12, "A", "needs_input", "a-1")),
        )
    }
}
