package dev.agentwatch

import dev.agentwatch.cloud.PushMsg
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.Snapshot

/**
 * What to do with an `alert` push, judged per session (pure; unit-tested).
 *  - The snapshot we hold is older than the alert: show the alert's own text without actions
 *    (AlertWork pulls and decides again).
 *  - Otherwise the held snapshot is at least as new, even if it is newer because of other sessions:
 *    the alert is still current only if its session is still in the alerted state with the same
 *    ask. Then actions are attached, bound to that ask. Any other ask or state = superseded.
 *  - An alert older than one already shown for the same session is superseded, whatever the cache says.
 */
sealed interface AlertDecision {
    data object Drop : AlertDecision
    data object Plain : AlertDecision
    data class Actions(val session: Session) : AlertDecision

    companion object {
        /** [lastAlertRev]: highest rev of an alert already shown for this session; older ones never replace it. */
        fun of(m: PushMsg, snap: Snapshot?, lastAlertRev: Long = 0): AlertDecision {
            if (m.rev < lastAlertRev) return Drop
            if (snap == null || snap.rev < m.rev) return Plain
            val s = snap.sessions.firstOrNull { it.id == m.sessionId }
                ?: return if (m.rev >= snap.rev) Plain else Drop // unknown session: only a current-rev test alert shows
            if (s.state.wire != m.kind) return Drop
            if ((s.ask?.id ?: "") != (m.askId ?: "")) return Drop
            return Actions(s)
        }

        /**
         * Whether a snapshot clears a session's alert: the session left the alerted state [was], and
         * the snapshot is not older than the alert ([alertRev]); a stale snapshot says nothing about it.
         */
        fun reconcileCancels(was: String, nowState: String?, snapRev: Long, alertRev: Long): Boolean =
            snapRev >= alertRev && nowState != was

        /** Notification generation: a result or follow-up only touches the notification it belongs to. */
        fun generation(m: PushMsg): String =
            "${m.kind}|${m.askId.orEmpty()}|" + if (m.askId == null) m.rev.toString() else ""
    }
}
