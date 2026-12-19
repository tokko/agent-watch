package dev.agentwatch

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.agentwatch.cloud.State
import java.util.concurrent.TimeUnit

/**
 * Verify pull (technical-spec 1.3, K12 variant on the watch): one-shot work at last_contact + 15 min
 * (30 min while every session is idle). Every contact (push or pull) pushes it out again, so an
 * active relay that keeps pushing costs no extra wakeups. The pull result drives NO LINK: alive_at
 * too old = NO_RELAY, request failed = NO_NETWORK. The face's own timeline expiry (synced_at + 25 min,
 * 40 min all idle) stays behind this, so the face flips only when a pull could not confirm the link.
 * No network constraint on purpose: a pull that fails is how "no network" is detected.
 */
class VerifyWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val ok = Store.pull(reschedule = false)
        Log.i(TAG, "verify pull ok=$ok link=${Store.state.value.link}")
        schedule(applicationContext, Store.state.value, policy = ExistingWorkPolicy.APPEND_OR_REPLACE)
        return Result.success()
    }

    companion object {
        private const val TAG = "AwVerify"
        private const val NAME = "verify"
        const val ACTIVE_MIN = 15L
        const val IDLE_MIN = 30L

        fun delayMin(s: StoreState): Long =
            if (s.snapshot?.sessions?.all { it.state == State.IDLE } != false) IDLE_MIN else ACTIVE_MIN

        /** Re-arm after a contact. From inside the worker, APPEND_OR_REPLACE avoids cancelling itself. */
        fun schedule(ctx: Context, s: StoreState, policy: ExistingWorkPolicy = ExistingWorkPolicy.REPLACE) {
            val req = OneTimeWorkRequestBuilder<VerifyWorker>()
                .setInitialDelay(delayMin(s), TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(NAME, policy, req)
        }

        /** App start: arm it if nothing is pending; never pushes an armed pull further out. */
        fun ensure(ctx: Context, s: StoreState) = schedule(ctx, s, ExistingWorkPolicy.KEEP)
    }
}
