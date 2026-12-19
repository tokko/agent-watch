package dev.agentwatch

import android.content.ComponentName
import android.content.Context
import android.util.Log
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import dev.agentwatch.complication.AttentionRow0Source
import dev.agentwatch.complication.AttentionRow1Source
import dev.agentwatch.complication.AttentionRow2Source
import dev.agentwatch.complication.FaceModel
import dev.agentwatch.complication.SessionRingSource
import dev.agentwatch.complication.SummarySource
import dev.agentwatch.cloud.State
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Push-update strategy, technical-spec 5.5: refresh only on a visible change; alert/link changes go
 * immediately; the rest is coalesced under a token bucket (burst 6, refill 1 per 5 min).
 */
object FaceUpdater {
    private const val TAG = "AwFace"
    private const val REFILL_MS = 5 * 60_000L
    private const val BURST = 6.0

    private var tokens = BURST
    private var refilledAt = System.currentTimeMillis()
    private var lastFull: String? = null
    private var lastUrgent: String? = null
    private var lastValidUntil = 0L
    private var pending: Job? = null
    private var dayCount = 0
    private var day = 0L

    @Synchronized
    fun onState(ctx: Context, s: StoreState) {
        val now = System.currentTimeMillis()
        val model = FaceModel.of(s, now)
        val full = model.visibleKey()
        val urgent = urgentKey(s, model.stale)
        val validUntil = Store.validUntil(s)
        // A successful pull pushes the NO LINK expiry out "without a visible change" (5.5):
        // only spend a request when less than 15 min of validity is left on the face.
        val expiryDue = validUntil > lastValidUntil && lastValidUntil - now < 15 * 60_000L

        val isUrgent = urgent != lastUrgent
        lastUrgent = urgent
        if (full == lastFull && !expiryDue) return
        lastFull = full
        refill(now)
        if (isUrgent) {
            // Urgent goes now and redraws everything, including any coalesced change still waiting.
            pending?.cancel()
            tokens = (tokens - 1).coerceAtLeast(0.0)
            request(ctx, "urgent", validUntil)
            return
        }
        // Non-urgent (5.5): batched, at most one request per 5 min, and only with a token left.
        if (pending?.isActive == true) return // the batch already scheduled will draw the latest state
        val due = maxOf(lastCoalescedAt + REFILL_MS, if (tokens >= 1) now else refilledAt + REFILL_MS)
        if (due <= now) {
            tokens -= 1
            lastCoalescedAt = now
            request(ctx, "coalesced", validUntil)
        } else {
            pending = Store.scope.launch {
                delay(due - now)
                synchronized(this@FaceUpdater) {
                    val t = System.currentTimeMillis()
                    refill(t)
                    tokens = (tokens - 1).coerceAtLeast(0.0)
                    lastCoalescedAt = t
                }
                request(ctx, "deferred", Store.validUntil(Store.state.value))
            }
        }
    }

    private var lastCoalescedAt = 0L

    private val ATTENTION = setOf(State.NEEDS_INPUT, State.STALLED, State.ERROR, State.DONE)

    /**
     * 5.5 urgent transitions, from session states rather than face rows: entering or leaving
     * needs_input / stalled / error / done, and link changes. idle <-> working and adding or removing
     * quiet sessions leave this key unchanged and go through the token bucket.
     */
    fun urgentKey(s: StoreState, stale: Boolean): String =
        s.snapshot?.sessions.orEmpty().filter { it.state in ATTENTION }
            .map { "${it.id}:${it.state}" }.sorted().joinToString(",") + "|stale=$stale"

    private fun refill(now: Long) {
        val n = (now - refilledAt) / REFILL_MS
        if (n > 0) {
            tokens = (tokens + n).coerceAtMost(BURST)
            refilledAt += n * REFILL_MS
        }
    }

    private fun request(ctx: Context, why: String, validUntil: Long) {
        lastValidUntil = validUntil
        val today = System.currentTimeMillis() / 86_400_000L
        if (today != day) { day = today; dayCount = 0 }
        dayCount++
        if (dayCount > 250) Log.w(TAG, "update budget: $dayCount requests today")
        Log.i(TAG, "requestUpdate ($why) #$dayCount tokens=$tokens")
        listOf(
            AttentionRow0Source::class.java, AttentionRow1Source::class.java,
            AttentionRow2Source::class.java, SummarySource::class.java, SessionRingSource::class.java,
        ).forEach {
            ComplicationDataSourceUpdateRequester.create(ctx, ComponentName(ctx, it)).requestUpdateAll()
        }
    }
}
