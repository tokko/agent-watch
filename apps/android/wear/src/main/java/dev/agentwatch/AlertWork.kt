package dev.agentwatch

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import dev.agentwatch.cloud.PendingSends
import dev.agentwatch.cloud.PushMsg
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

/**
 * Expedited follow-ups that must not run inside the FCM callback's short window or a receiver:
 *  - `followup` after an alert is shown: if the alert was newer than our snapshot, pull and decide
 *    again ([AlertDecision]): same ask still open -> re-post silently with actions bound to it;
 *    superseded -> remove that alert's notification. Then prefetch the session's messages (4.4).
 *  - `reply` for a notification action: write inbox/<reply_id> (same id on every retry), wait for
 *    results/<reply_id>, and show the outcome on that alert's notification generation only.
 */
class AlertWork(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val ctx = applicationContext
        val sid = inputData.getString("session_id") ?: return Result.success()
        when (inputData.getString("mode")) {
            "followup" -> {
                val m = PushMsg(
                    "alert", inputData.getLong("rev", 0), null, sid, inputData.getString("kind"),
                    inputData.getString("title"), inputData.getString("body"), inputData.getString("ask_id"),
                )
                val gen = AlertDecision.generation(m)
                if ((Store.state.value.snapshot?.rev ?: 0) < m.rev) {
                    Store.pull()
                    val snap = Store.state.value.snapshot
                    if (snap != null && snap.rev >= m.rev && Alerts.isShowing(ctx, sid, gen)) {
                        if (AlertDecision.of(m, snap) is AlertDecision.Drop) Alerts.cancel(ctx, sid, gen)
                        else Alerts.post(ctx, m, snap, silent = true)
                    }
                }
                Store.fetchDetail(sid)
            }
            "reply" -> {
                val gen = inputData.getString("gen") ?: return Result.success()
                val cmd = JSONObject(inputData.getString("cmd") ?: return Result.success())
                val rid = cmd.getString("reply_id")
                PendingSends.put(ctx, sid, cmd) // a retry from the session screen re-sends this, same id
                var sent = false
                for (i in 0 until 3) {
                    try {
                        Store.rtdb.send(cmd) // PUT inbox/<reply_id>: idempotent
                        sent = true
                        break
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        Log.w(TAG, "inbox write $rid failed (${i + 1}/3): $e")
                        delay(2_000L shl i)
                    }
                }
                // Not sent or no answer yet: the session screen offers a retry of this exact command (PendingSends).
                if (!sent) { Alerts.status(ctx, sid, gen, "Not sent: no link. Open the session and tap to retry"); return Result.success() }
                val r = Store.rtdb.awaitResult(rid, 30_000)
                if (!r?.optString("status").isNullOrEmpty()) PendingSends.done(ctx, sid, rid)
                val why = r?.optString("error").orEmpty()
                when (r?.optString("status")) {
                    "delivered" -> Alerts.cancel(ctx, sid, gen)
                    "queued" -> Alerts.status(ctx, sid, gen, "Queued: the agent gets it when it can")
                    null, "" -> Alerts.status(ctx, sid, gen, "Sent · waiting for the agent")
                    "expired" -> Alerts.status(ctx, sid, gen, "Too late: the agent moved on")
                    else -> Alerts.status(ctx, sid, gen, "Not delivered" + if (why.isNotEmpty()) ": $why" else "")
                }
                Log.i(TAG, "reply $rid -> ${r?.optString("status")}")
            }
        }
        return Result.success()
    }

    /** Only used below API 31, where expedited work runs as a foreground service. */
    override suspend fun getForegroundInfo(): ForegroundInfo {
        val nm = applicationContext.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("work", "Background sync", NotificationManager.IMPORTANCE_MIN))
        val n = NotificationCompat.Builder(applicationContext, "work")
            .setSmallIcon(R.drawable.g_working).setContentTitle("Agent Watch").build()
        return ForegroundInfo(2, n)
    }

    companion object {
        private const val TAG = "AwAlertWork"

        private fun enqueue(ctx: Context, name: String, policy: ExistingWorkPolicy, vararg data: Pair<String, Any?>) {
            val req = OneTimeWorkRequestBuilder<AlertWork>()
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setInputData(workDataOf(*data))
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(name, policy, req)
        }

        fun followUp(ctx: Context, m: PushMsg) {
            val sid = m.sessionId ?: return
            enqueue(
                ctx, "alert:$sid", ExistingWorkPolicy.REPLACE,
                "mode" to "followup", "session_id" to sid, "rev" to m.rev,
                "kind" to m.kind, "title" to m.title, "body" to m.body, "ask_id" to m.askId,
            )
        }

        /** KEEP: a second tap on the same action while the first is in flight does nothing. */
        fun reply(ctx: Context, sid: String, gen: String, cmd: JSONObject) = enqueue(
            ctx, "reply:${cmd.getString("reply_id")}", ExistingWorkPolicy.KEEP,
            "mode" to "reply", "session_id" to sid, "gen" to gen, "cmd" to cmd.toString(),
        )
    }
}
