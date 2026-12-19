package dev.agentwatch

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import dev.agentwatch.cloud.ChoiceMatch
import dev.agentwatch.cloud.Commands
import dev.agentwatch.cloud.PushMsg
import dev.agentwatch.cloud.Snapshot
import dev.agentwatch.cloud.State
import dev.agentwatch.complication.glyph

/**
 * Watch-local notifications (technical-spec 5.6, K12: snapshot.notifier == "watch"). One per session
 * (tag = session id), updated in place, cancelled when the session leaves the state it alerted for.
 * Each carries a generation (kind + ask, [AlertDecision.generation]); actions, follow-ups and reply
 * results only ever touch the generation they were made for.
 */
object Alerts {
    private const val TAG = "AwAlerts"
    private const val CH_ALERT = "alerts"
    private const val CH_DONE = "done"
    private const val NID = 1
    private const val X_STATE = "aw_state"
    private const val X_GEN = "aw_gen"
    const val KEY_REPLY = "reply"

    private fun nm(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)
    private fun memo(ctx: Context) = ctx.getSharedPreferences("alerts", Context.MODE_PRIVATE)

    private fun channels(ctx: Context) {
        nm(ctx).createNotificationChannels(
            listOf(
                NotificationChannel(CH_ALERT, "Needs you", NotificationManager.IMPORTANCE_HIGH),
                NotificationChannel(CH_DONE, "Done", NotificationManager.IMPORTANCE_DEFAULT),
            ),
        )
    }

    private fun openIntent(ctx: Context, id: String, known: Boolean) = PendingIntent.getActivity(
        ctx, id.hashCode(),
        (if (known) Intent(ctx, SessionActivity::class.java).putExtra(SessionActivity.EXTRA_ID, id)
        else Intent(ctx, SessionListActivity::class.java)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /*
     * All reads of a session's generation and all notification mutations happen under this object's
     * monitor, and the memo (written in-process before notify) is the authority for the latest
     * generation, so a check can never be overtaken by a newer post before its mutation.
     */

    /** Generation of the last notification posted for the session. */
    private fun generationOf(ctx: Context, id: String): String? = memo(ctx).getString("g:$id", null)

    @Synchronized
    fun isShowing(ctx: Context, id: String, gen: String) =
        generationOf(ctx, id) == gen && nm(ctx).activeNotifications.any { it.tag == id && it.id == NID }

    /**
     * Posts the notification for an `alert` push (every high-priority push ends in one, 5.6), as
     * [AlertDecision] says: Drop = superseded, Plain = the alert's own text without actions,
     * Actions = bound to the alert's ask. Returns the decision. [silent]: update without buzzing.
     */
    @Synchronized
    fun post(ctx: Context, m: PushMsg, snap: Snapshot?, silent: Boolean = false): AlertDecision {
        val id = m.sessionId ?: return AlertDecision.Drop
        if ((snap?.notifier ?: "watch") != "watch") return AlertDecision.Drop
        val d = AlertDecision.of(m, snap, memo(ctx).getLong("r:$id", 0))
        val gen = AlertDecision.generation(m)
        Log.i(TAG, "alert $id ${m.kind} ask=${m.askId} rev=${m.rev} -> ${d::class.simpleName} silent=$silent")
        if (d is AlertDecision.Drop) return d
        val s = (d as? AlertDecision.Actions)?.session
        val state = State.entries.firstOrNull { it.wire == m.kind } ?: State.NEEDS_INPUT
        channels(ctx)
        val b = NotificationCompat.Builder(ctx, if (state == State.DONE) CH_DONE else CH_ALERT)
            .setSmallIcon(glyph(state))
            .setContentTitle(m.title ?: state.word)
            .setContentText(m.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(m.body))
            .setSubText(s?.label)
            .setContentIntent(openIntent(ctx, id, s != null))
            .setAutoCancel(true)
            .setOnlyAlertOnce(silent)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .addExtras(Bundle().apply { putString(X_STATE, state.wire); putString(X_GEN, gen) })
        if (s != null) {
            val caps = s.replyCaps
            val ask = s.ask // == the alert's ask (AlertDecision checked it)
            val askId = m.askId.orEmpty()
            if (state == State.NEEDS_INPUT && "approve" in caps) {
                b.addAction(action(ctx, id, askId, gen, "approve", "Approve"))
                b.addAction(action(ctx, id, askId, gen, "deny", "Deny"))
            }
            if ("text" in caps || "choice" in caps) {
                val ri = RemoteInput.Builder(KEY_REPLY).setLabel(if (ask?.kind == "choice") "Pick an option" else "Reply")
                if (ask?.kind == "choice" && ask.options.isNotEmpty()) {
                    ri.setChoices(ask.options.toTypedArray()).setAllowFreeFormInput(ask.allowOther)
                }
                b.addAction(
                    NotificationCompat.Action.Builder(0, "Reply", pi(ctx, id, askId, gen, "reply", mutable = true))
                        .addRemoteInput(ri.build()).setAllowGeneratedReplies(false).build(),
                )
            }
            if (state == State.STALLED) b.addAction(action(ctx, id, askId, gen, "snooze", "Snooze 30 min"))
        }
        // Wear may dismiss the notification when an action is tapped; status() still needs these.
        memo(ctx).edit().putString("t:$id", m.title ?: state.word).putString("s:$id", state.wire)
            .putString("g:$id", gen).putLong("r:$id", m.rev).apply()
        notify(ctx, id, b)
        return d
    }

    /**
     * Replaces the session's notification with a status line (no actions), but only while generation
     * [gen] is still the session's latest: a late result never overwrites a newer alert.
     */
    @Synchronized
    fun status(ctx: Context, id: String, gen: String, text: String) {
        if (generationOf(ctx, id) != gen) { Log.i(TAG, "status for old generation of $id skipped"); return }
        val old = nm(ctx).activeNotifications.firstOrNull { it.tag == id && it.id == NID }?.notification
        channels(ctx)
        val known = Store.state.value.snapshot?.sessions?.any { it.id == id } == true
        val title = old?.extras?.getCharSequence(NotificationCompat.EXTRA_TITLE) ?: memo(ctx).getString("t:$id", null) ?: "Agent Watch"
        val wasState = old?.extras?.getString(X_STATE) ?: memo(ctx).getString("s:$id", null)
        val b = NotificationCompat.Builder(ctx, CH_DONE)
            .setSmallIcon(R.drawable.g_working)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openIntent(ctx, id, known))
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .addExtras(Bundle().apply { wasState?.let { putString(X_STATE, it) }; putString(X_GEN, gen) })
        notify(ctx, id, b)
    }

    private fun notify(ctx: Context, id: String, b: NotificationCompat.Builder) {
        try {
            nm(ctx).notify(id, NID, b.build())
        } catch (e: SecurityException) {
            Log.w(TAG, "POST_NOTIFICATIONS not granted: $e")
        }
    }

    /**
     * Cancels notifications whose session left the state it alerted for (5.6), judged only by a
     * snapshot at least as new as the alert: an older snapshot cannot clear a newer alert.
     */
    @Synchronized
    fun reconcile(ctx: Context, snap: Snapshot?) {
        val sessions = snap?.sessions?.associateBy { it.id } ?: return
        for (n in nm(ctx).activeNotifications) {
            val tag = n.tag ?: continue
            if (n.id != NID) continue
            val was = n.notification.extras.getString(X_STATE) ?: continue
            if (AlertDecision.reconcileCancels(was, sessions[tag]?.state?.wire, snap.rev, memo(ctx).getLong("r:$tag", 0))) {
                nm(ctx).cancel(tag, NID)
            }
        }
    }

    /** Cancels the session's notification only if it still shows generation [gen]. */
    @Synchronized
    fun cancel(ctx: Context, id: String, gen: String) {
        if (generationOf(ctx, id) == gen) nm(ctx).cancel(id, NID)
    }

    /** Ask id and generation are part of the PendingIntent identity (data URI + request code). */
    private fun pi(ctx: Context, id: String, askId: String, gen: String, act: String, mutable: Boolean = false): PendingIntent =
        PendingIntent.getBroadcast(
            ctx, "$id|$gen|$act".hashCode(),
            Intent(ctx, AlertActionReceiver::class.java)
                .setData(Uri.parse("agentwatch-action://$act/${Uri.encode(id)}/${Uri.encode(gen)}"))
                .putExtra("id", id).putExtra("ask", askId).putExtra("gen", gen).putExtra("act", act),
            PendingIntent.FLAG_UPDATE_CURRENT or if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE,
        )

    private fun action(ctx: Context, id: String, askId: String, gen: String, act: String, label: String) =
        NotificationCompat.Action.Builder(0, label, pi(ctx, id, askId, gen, act)).build()
}

/**
 * Notification actions -> inbox/<reply_id> (4.5). Rejects an action whose ask is no longer the
 * session's open ask. The reply_id comes from [Commands.replyId]: the same answer to the same ask is
 * the same command on every path and retry.
 */
class AlertActionReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val askId = intent.getStringExtra("ask").orEmpty()
        val gen = intent.getStringExtra("gen") ?: return
        val act = intent.getStringExtra("act") ?: return
        val s = Store.state.value.snapshot?.sessions?.firstOrNull { it.id == id }
        if (s == null || (s.ask?.id ?: "") != askId) {
            Alerts.status(ctx, id, gen, "Too late: the agent moved on")
            return
        }
        val ask = s.ask
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Alerts.KEY_REPLY)?.toString()?.trim().orEmpty()
        val cmd = when (act) {
            "approve" -> Commands.approve(s, true, "watch_keyboard")
            "deny" -> Commands.approve(s, false, "watch_keyboard")
            "snooze" -> Commands.snooze(s, 30)
            "reply" -> when {
                text.isEmpty() -> null
                ask?.kind == "choice" && ask.options.isNotEmpty() -> ChoiceMatch.match(text, ask.options)
                    ?.let { Commands.choice(s, it, "watch_voice") }
                    ?: if (ask.allowOther) Commands.text(s, text, "watch_voice") else null
                else -> Commands.text(s, text, "watch_voice")
            }
            else -> null
        }
        if (cmd == null) {
            if (act == "reply" && text.isNotEmpty()) Alerts.status(ctx, id, gen, "Pick an option: open the session")
            return
        }
        Alerts.status(ctx, id, gen, "Sending…") // also ends the RemoteInput spinner and removes the actions
        AlertWork.reply(ctx, id, gen, cmd)
    }
}
