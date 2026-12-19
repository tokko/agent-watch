package dev.agentwatch.cloud

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject
import java.time.Instant
import kotlin.coroutines.resume

/** One FCM data message (technical-spec 4.4). Values are strings; `snap` is the compact snapshot as JSON. */
data class PushMsg(
    val t: String,
    val rev: Long,
    val snap: JSONObject?,
    val sessionId: String?,
    val kind: String?,
    val title: String?,
    val body: String?,
    /** The ask an `alert` is about (needs_input); actions are bound to it, never to a later ask. */
    val askId: String? = null,
) {
    companion object {
        fun of(d: Map<String, String>) = PushMsg(
            t = d["t"].orEmpty(),
            rev = d["rev"]?.toLongOrNull() ?: 0,
            snap = d["snap"]?.let { runCatching { JSONObject(it) }.getOrNull() },
            sessionId = d["session_id"],
            kind = d["kind"],
            title = d["title"],
            body = d["body"],
            askId = d["ask_id"]?.takeIf { it.isNotEmpty() },
        )
    }
}

/** FCM token registration under RTDB devices/<name> (spec 4.3). */
object Devices {
    private const val TAG = "AwPush"

    /** False when the build had no google-services.json: the app runs push-less. */
    fun available(ctx: Context) = BuildConfig.AW_FCM && FirebaseApp.getApps(ctx).isNotEmpty()

    fun name(ctx: Context, kind: String): String {
        val id = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID).orEmpty().take(6)
        return "$kind-${Build.MODEL}-$id".lowercase().replace(Regex("[^a-z0-9-]"), "-")
    }

    // getToken/onNewToken are deprecated since firebase-messaging 25.1 in favour of opt-in FID
    // registration (register()/onRegistered). Registration tokens still work with HTTP v1 `token`.
    @Suppress("DEPRECATION")
    suspend fun token(): String? = suspendCancellableCoroutine { c ->
        FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
            if (!t.isSuccessful) Log.w(TAG, "FCM token failed: ${t.exception}")
            c.resume(if (t.isSuccessful) t.result else null)
        }
    }

    /**
     * Writes devices/<name> = { kind, fcm_token, updated_at } when the token or the database changed
     * since the last successful write, so an app start normally costs no network request.
     */
    suspend fun register(ctx: Context, rtdb: Rtdb, kind: String, token: String? = null) {
        if (!available(ctx)) { Log.i(TAG, "push unavailable in this build (no google-services.json)"); return }
        val t = token ?: token() ?: return
        val name = name(ctx, kind)
        val sig = "$t|${rtdb.url("devices/$name")}"
        val prefs = ctx.getSharedPreferences("push", Context.MODE_PRIVATE)
        if (prefs.getString("registered", null) == sig) return
        try {
            rtdb.put(
                "devices/$name",
                JSONObject().put("kind", kind).put("fcm_token", t).put("updated_at", Instant.now().toString()),
            )
            prefs.edit().putString("registered", sig).apply()
            Log.i(TAG, "registered devices/$name")
        } catch (e: Exception) {
            Log.w(TAG, "register devices/$name failed: $e")
        }
    }
}
