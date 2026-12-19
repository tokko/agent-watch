package dev.agentwatch

import android.app.Application
import android.content.Context
import android.util.Log
import dev.agentwatch.cloud.Devices
import dev.agentwatch.cloud.Parse
import dev.agentwatch.cloud.PushMsg
import dev.agentwatch.cloud.Rtdb
import dev.agentwatch.cloud.Snapshot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

class AwApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this)
        // K12 watch-direct: register this watch's FCM token (no-op when unchanged) and keep the
        // verify pull armed. No socket, no service between pushes.
        Store.scope.launch { Devices.register(this@AwApp, Store.rtdb, "watch") }
        VerifyWorker.ensure(this, Store.state.value)
    }
}

enum class Link { OK, NO_RELAY, NO_NETWORK }

data class StoreState(
    val snapshot: Snapshot?,
    /** Last successful contact with RTDB (pull or stream event). */
    val syncedAt: Long,
    val link: Link,
)

/** Snapshot store (technical-spec 5.2 `:cloud` store): last snapshot + link health, persisted. */
object Store {
    private const val TAG = "AwStore"
    const val ALIVE_MAX_AGE_MS = 12 * 60_000L

    lateinit var app: Context
        private set
    val rtdb = Rtdb()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    /** Serialises pulls (held across network I/O). */
    private val pullLock = Mutex()
    /** Guards state mutations; never held across network I/O, so pushes are never blocked by a pull. */
    private val stateLock = Mutex()

    private val _state = MutableStateFlow(StoreState(null, 0, Link.OK))
    val state: StateFlow<StoreState> = _state

    private val prefs get() = app.getSharedPreferences("store", Context.MODE_PRIVATE)

    fun init(ctx: Context) {
        app = ctx.applicationContext
        val raw = prefs.getString("snapshot", null)
        val snap = raw?.let { runCatching { Parse.snapshot(JSONObject(it)) }.getOrNull() }
        _state.value = StoreState(
            snap,
            prefs.getLong("synced_at", 0),
            runCatching { Link.valueOf(prefs.getString("link", "OK")!!) }.getOrDefault(Link.OK),
        )
    }

    /**
     * Verify pull (spec 1.3): GET snapshot + alive_at. Returns true if the network call worked.
     * Every pull, good or bad, re-arms the verify worker unless the worker itself is the caller.
     */
    suspend fun pull(reschedule: Boolean = true): Boolean = pullLock.withLock {
        val started = System.currentTimeMillis()
        try {
            val snapJson = rtdb.get("snapshot") as? JSONObject
            val alive = (rtdb.get("alive_at") as? Number)?.toLong()
            val now = System.currentTimeMillis()
            // alive_at missing = relay not writing heartbeats yet (prototype); treat as OK.
            val link = if (alive != null && (alive == 0L || now - alive > ALIVE_MAX_AGE_MS)) Link.NO_RELAY else Link.OK
            stateLock.withLock {
                // A push applied while this pull was on the network may be newer than what we fetched.
                val held = _state.value.snapshot?.rev ?: 0
                if (pushAppliedAt >= started && snapJson?.optLong("rev", 0)?.let { it < held } == true) touch(now, link)
                else set(snapJson, now, link)
            }
            true
        } catch (e: CancellationException) {
            throw e // screen paused / ambient / worker stopped: not a network failure
        } catch (e: Exception) {
            Log.w(TAG, "pull failed: $e")
            stateLock.withLock {
                val s = _state.value
                if (s.link != Link.NO_NETWORK) {
                    _state.value = s.copy(link = Link.NO_NETWORK)
                    prefs.edit().putString("link", Link.NO_NETWORK.name).apply()
                    FaceUpdater.onState(app, _state.value)
                }
            }
            false
        }.also { if (reschedule) VerifyWorker.schedule(app, _state.value) }
    }

    /**
     * FCM message (spec 4.4). Returns false, touching nothing (snapshot, link), when the message is
     * older than the snapshot we hold, checked under the state lock: a delayed push must not undo a
     * newer pull or mark the link healthy. Whether an older *alert* is still worth showing is decided
     * per session by [AlertDecision], not here. Otherwise it is contact: a carried snapshot is applied;
     * `pull` pulls; a snapshot-less alert only records contact (AlertWork pulls). Never waits for a
     * pull in flight: only the short state lock is taken.
     */
    suspend fun applyPush(m: PushMsg): Boolean {
        if (m.snap == null && m.t != "alert") {
            if (m.rev < (_state.value.snapshot?.rev ?: 0)) return false
            pull(); return true
        }
        val applied = stateLock.withLock {
            val held = _state.value.snapshot?.rev ?: 0
            if (m.rev < held) { Log.i(TAG, "obsolete push t=${m.t} rev ${m.rev} < $held: no state change"); return@withLock false }
            val now = System.currentTimeMillis()
            pushAppliedAt = now
            if (m.snap != null) set(m.snap, now, Link.OK) else touch(now, Link.OK)
            true
        }
        if (applied) VerifyWorker.schedule(app, _state.value)
        return applied
    }

    @Volatile private var pushAppliedAt = 0L

    /** Contact without a newer snapshot: link health and synced_at only. */
    private fun touch(now: Long, link: Link) {
        _state.value = _state.value.copy(syncedAt = now, link = link)
        prefs.edit().putLong("synced_at", now).putString("link", link.name).apply()
        FaceUpdater.onState(app, _state.value)
    }

    private fun set(snapJson: JSONObject?, now: Long, link: Link) {
        val snap = Parse.snapshot(snapJson)
        prefs.edit().putString("snapshot", snapJson?.toString()).putLong("synced_at", now)
            .putString("link", link.name).apply()
        _state.value = StoreState(snap, now, link)
        FaceUpdater.onState(app, _state.value)
        Alerts.reconcile(app, snap)
    }

    /** Cached copy of detail/<id> and when it was fetched (W4 shows the copy's age when offline). */
    fun cachedDetail(id: String): Pair<dev.agentwatch.cloud.Detail, Long>? {
        val raw = prefs.getString("detail:$id", null) ?: return null
        val d = runCatching { Parse.detail(JSONObject(raw)) }.getOrNull() ?: return null
        return d to prefs.getLong("detail_at:$id", 0)
    }

    /** Fetches detail/<id> into the cache. Returns false when the network call failed. */
    suspend fun fetchDetail(id: String): Boolean = try {
        val o = rtdb.detailRaw(id)
        prefs.edit().putString("detail:$id", o?.toString() ?: "{}")
            .putLong("detail_at:$id", System.currentTimeMillis()).apply()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Log.w(TAG, "detail $id failed: $e")
        false
    }

    fun pullAsync() {
        scope.launch { pull() }
    }

    /** True if the face/UI should show NO LINK (spec 1.3, 5.5: synced_at + 25 min, 40 min all idle). */
    fun isStale(s: StoreState, now: Long = System.currentTimeMillis()): Boolean =
        s.link != Link.OK || now > validUntil(s)

    fun validUntil(s: StoreState): Long {
        val allIdle = s.snapshot?.sessions?.all { it.state == dev.agentwatch.cloud.State.IDLE } ?: true
        return s.syncedAt + (if (allIdle) 40 else 25) * 60_000L
    }
}
