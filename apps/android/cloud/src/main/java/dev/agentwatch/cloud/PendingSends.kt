package dev.agentwatch.cloud

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

/**
 * The last command per session whose fate is unknown (not sent, or sent without a result yet).
 * A retry re-sends exactly this command, with its original reply_id, even after the session changed
 * state; a deliberately new send replaces it. Cleared once the relay answered for that reply_id.
 * Used by the watch and the phone app (each keeps its own).
 */
object PendingSends {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("pending_sends", Context.MODE_PRIVATE)

    fun put(ctx: Context, sid: String, cmd: JSONObject) = put(prefs(ctx), sid, cmd)
    fun get(ctx: Context, sid: String): JSONObject? = get(prefs(ctx), sid)
    fun done(ctx: Context, sid: String, replyId: String) = done(prefs(ctx), sid, replyId)

    @Synchronized
    fun put(p: SharedPreferences, sid: String, cmd: JSONObject) {
        p.edit().putString(sid, cmd.toString()).apply()
    }

    @Synchronized
    fun get(p: SharedPreferences, sid: String): JSONObject? =
        p.getString(sid, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** Clears only if [replyId] is still the pending one (a newer send is kept). */
    @Synchronized
    fun done(p: SharedPreferences, sid: String, replyId: String) {
        if (get(p, sid)?.optString("reply_id") == replyId) p.edit().remove(sid).apply()
    }
}
