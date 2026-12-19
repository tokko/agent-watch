package dev.agentwatch

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sync modes. Default (push): FCM + VerifyWorker, plus a live RTDB stream only while one of our
 * screens is visible and interactive. Debug builds only: `sse` brings back the P0 always-on
 * foreground-service stream for the emulator demo when push is unavailable.
 * Toggle: adb shell am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.SSE --ez on true
 */
object Sync {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("sync", Context.MODE_PRIVATE)

    fun debuggable(ctx: Context) = (ctx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

    fun sse(ctx: Context) = debuggable(ctx) && prefs(ctx).getBoolean("sse", false)

    fun setSse(ctx: Context, on: Boolean) {
        if (!debuggable(ctx)) return
        prefs(ctx).edit().putBoolean("sse", on).apply()
        Log.i("AwSync", "debug SSE fallback ${if (on) "on" else "off"}")
        if (on) SyncService.ensure(ctx) else ctx.stopService(Intent(ctx, SyncService::class.java))
    }

    /** From activities and complication requests: the background stream runs only in debug SSE mode. */
    fun onUi(ctx: Context) {
        if (sse(ctx)) SyncService.ensure(ctx)
    }
}

/**
 * "Fetch on open + while a screen is visible": pull when the screen resumes, then hold the RTDB stream
 * until it pauses or enters ambient (always-on Wear apps stay resumed while dimmed).
 */
@Composable
fun LiveWhileVisible(ambient: Boolean) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, ambient) {
        if (ambient) return@LaunchedEffect
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                Store.pull()
                if (Sync.sse(Store.app)) return@repeatOnLifecycle // SyncService already streams
                val closed = CompletableDeferred<Unit>()
                val first = AtomicBoolean(true) // the stream opens with the current value: just pulled it
                val es = Store.rtdb.stream("snapshot", onChange = { if (!first.getAndSet(false)) Store.pullAsync() }) {
                    closed.complete(Unit)
                }
                try { closed.await() } finally { es.cancel() }
                delay(10_000)
            }
        }
    }
}
