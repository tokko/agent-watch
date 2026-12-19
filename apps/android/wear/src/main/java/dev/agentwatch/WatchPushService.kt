package dev.agentwatch

import android.content.Context
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.agentwatch.cloud.Devices
import dev.agentwatch.cloud.PushMsg
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/**
 * K12 watch-direct push receiver (technical-spec 5.2 `WatchPushService`, 4.4). Nothing of ours runs
 * between messages: FCM wakes the app, this applies the snapshot (complications refresh under the
 * 5.5 budget via FaceUpdater), posts the 5.6 notification for alerts, and returns.
 */
class WatchPushService : FirebaseMessagingService() {
    @Suppress("OVERRIDE_DEPRECATION") // see Devices.token()
    override fun onNewToken(token: String) {
        Store.scope.launch { Devices.register(applicationContext, Store.rtdb, "watch", token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Background thread, short budget: alerts never touch the network here; only `pull` messages
        // (normal priority, no notification owed) do one pull inside it.
        runBlocking { withTimeoutOrNull(15_000) { handle(applicationContext, PushMsg.of(message.data)) } }
    }

    companion object {
        suspend fun handle(ctx: Context, m: PushMsg) {
            Log.i("AwPush", "push t=${m.t} rev=${m.rev} snap=${m.snap != null} session=${m.sessionId}")
            when (m.t) {
                "state", "pull" -> Store.applyPush(m)
                "alert" -> {
                    // Older than our snapshot: no state or link change, but the alert may still be
                    // current for its session (another session made the snapshot newer).
                    Store.applyPush(m)
                    // Notify now, network-free, judged per session; the pull (if the alert is newer
                    // than what we hold) and the 4.4 message prefetch run as expedited work.
                    if (Alerts.post(ctx, m, Store.state.value.snapshot) !is AlertDecision.Drop) AlertWork.followUp(ctx, m)
                }
                else -> Store.applyPush(m.copy(t = "pull", snap = null)) // unknown or `result`: contact, then pull
            }
        }
    }
}
