package dev.agentwatch

import android.content.Context
import org.json.JSONObject

/**
 * The last command per session whose fate is unknown (not sent, or sent without a result yet).
 * A retry re-sends exactly this command, with its original reply_id, even after the session changed
 * state; a new send replaces it. Cleared once the relay answered for that reply_id.
 */
object PendingSends {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("pending_sends", Context.MODE_PRIVATE)

    @Synchronized
    fun put(ctx: Context, sid: String, cmd: JSONObject) {
        prefs(ctx).edit().putString(sid, cmd.toString()).apply()
    }

    @Synchronized
    fun get(ctx: Context, sid: String): JSONObject? =
        prefs(ctx).getString(sid, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** Clears only if [replyId] is still the pending one (a newer send is kept). */
    @Synchronized
    fun done(ctx: Context, sid: String, replyId: String) {
        if (get(ctx, sid)?.optString("reply_id") == replyId) prefs(ctx).edit().remove(sid).apply()
    }
}
