package dev.agentwatch

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.util.Log
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.sse.EventSource

/**
 * Debug-only SSE fallback (see [Sync]): the P0 always-on stream for the emulator demo when push is
 * unavailable. Holds the RTDB SSE stream on `snapshot` and re-pulls on every change, plus a pull
 * every 5 min. Runs as a dataSync foreground service. Never started in push mode.
 */
class SyncService : Service() {
    private var loop: Job? = null
    @Volatile private var source: EventSource? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        if (!Sync.sse(this)) { stopSelf(); return START_NOT_STICKY }
        if (loop?.isActive != true) loop = Store.scope.launch { run() }
        return START_STICKY
    }

    private suspend fun run() {
        var backoff = 2_000L
        var lastVerify = 0L
        while (kotlinx.coroutines.currentCoroutineContext().isActive) {
            if (source == null) {
                val ok = Store.pull()
                if (ok) {
                    backoff = 2_000L
                    lastVerify = System.currentTimeMillis()
                    source = Store.rtdb.stream("snapshot", onChange = { Store.pullAsync() }) { t ->
                        Log.w(TAG, "stream closed: $t")
                        source = null
                    }
                } else {
                    delay(backoff)
                    backoff = (backoff * 2).coerceAtMost(60_000L)
                    continue
                }
            }
            delay(5_000)
            if (System.currentTimeMillis() - lastVerify > VERIFY_MS) {
                lastVerify = System.currentTimeMillis()
                Store.pull()
            }
        }
    }

    override fun onDestroy() {
        loop?.cancel()
        source?.cancel()
        super.onDestroy()
    }

    private fun notification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH, "Sync", NotificationManager.IMPORTANCE_MIN))
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, SessionListActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CH)
            .setSmallIcon(R.drawable.g_working)
            .setContentTitle("Agent Watch")
            .setContentText("Watching sessions")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val TAG = "AwSync"
        private const val CH = "sync"
        private const val VERIFY_MS = 5 * 60_000L

        fun ensure(ctx: Context) {
            try {
                ctx.startForegroundService(Intent(ctx, SyncService::class.java))
            } catch (e: Exception) {
                Log.w(TAG, "cannot start sync service from here: $e")
            }
        }
    }
}
