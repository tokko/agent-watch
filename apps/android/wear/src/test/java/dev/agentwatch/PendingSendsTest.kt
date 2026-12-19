package dev.agentwatch

import android.content.SharedPreferences
import dev.agentwatch.cloud.Commands
import dev.agentwatch.cloud.PendingSends
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A retry re-sends the persisted command with its reply_id; only a new send gets a new id. */
class PendingSendsTest {
    /** In-memory SharedPreferences (strings only), enough for PendingSends. */
    private class Prefs : SharedPreferences {
        val m = HashMap<String, String>()
        override fun getString(k: String, d: String?) = m[k] ?: d
        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            val put = HashMap<String, String?>()
            override fun putString(k: String, v: String?) = apply { put[k] = v }
            override fun remove(k: String) = apply { put[k] = null }
            override fun apply() { put.forEach { (k, v) -> if (v == null) m.remove(k) else m[k] = v } }
            override fun commit() = true.also { apply() }
            override fun putStringSet(k: String, v: MutableSet<String>?) = this
            override fun putInt(k: String, v: Int) = this
            override fun putLong(k: String, v: Long) = this
            override fun putFloat(k: String, v: Float) = this
            override fun putBoolean(k: String, v: Boolean) = this
            override fun clear() = this
        }
        override fun getAll(): MutableMap<String, *> = m
        override fun getStringSet(k: String, d: MutableSet<String>?) = d
        override fun getInt(k: String, d: Int) = d
        override fun getLong(k: String, d: Long) = d
        override fun getFloat(k: String, d: Float) = d
        override fun getBoolean(k: String, d: Boolean) = d
        override fun contains(k: String) = k in m
        override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
    }

    private fun session(state: State, since: Long) = Session(
        id = "A", harness = "claude", state = state, stateSince = since, lastEventAt = 0, lastProgressAt = 0,
        title = "A", label = "A", replyCaps = setOf("text"), openUrl = null, lastMessage = null, ask = null,
    )

    @Test fun retryAfterLostConfirmation_reusesReplyId_evenAfterStateChange() {
        val p = Prefs()
        val sent = Commands.text(session(State.IDLE, 1), "continue", "phone")
        PendingSends.put(p, "A", sent) // PUT accepted, response lost: no result seen
        // The session moved on meanwhile; the retry is the persisted command, not a rebuilt one.
        val retry = PendingSends.get(p, "A")!!
        assertEquals(sent.getString("reply_id"), retry.getString("reply_id"))
        assertEquals(sent.toString(), retry.toString())
        // Typing the same text again is a new send with a new id, and it becomes the pending one.
        val fresh = Commands.text(session(State.WORKING, 2), "continue", "phone")
        assertNotEquals(sent.getString("reply_id"), fresh.getString("reply_id"))
        PendingSends.put(p, "A", fresh)
        // A late result for the old send does not clear the newer one; its own result does.
        PendingSends.done(p, "A", sent.getString("reply_id"))
        assertEquals(fresh.getString("reply_id"), PendingSends.get(p, "A")!!.getString("reply_id"))
        PendingSends.done(p, "A", fresh.getString("reply_id"))
        assertNull(PendingSends.get(p, "A"))
    }
}
