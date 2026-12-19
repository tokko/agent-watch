package dev.agentwatch.cloud

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/** Six brief states, in urgency order (D1). */
enum class State(val wire: String, val word: String) {
    NEEDS_INPUT("needs_input", "NEEDS YOU"),
    STALLED("stalled", "SILENT"),
    ERROR("error", "ERROR"),
    DONE("done", "DONE"),
    WORKING("working", "WORKING"),
    IDLE("idle", "IDLE");

    /** Face attention rows (D21): needs_input, stalled, error. */
    val isAlert: Boolean get() = ordinal <= ERROR.ordinal

    companion object {
        fun of(s: String?): State = entries.firstOrNull { it.wire == s } ?: IDLE
    }
}

data class Ask(
    val id: String,
    val kind: String,
    val text: String,
    val options: List<String>,
    val allowOther: Boolean,
)

data class Session(
    val id: String,
    val harness: String,
    val state: State,
    val stateSince: Long,
    val lastEventAt: Long,
    val lastProgressAt: Long,
    val title: String,
    val label: String,
    val ask: Ask?,
    val replyCaps: Set<String>,
    val openUrl: String?,
    val lastMessage: String?,
) {
    /** D23: harness spelled out. */
    val harnessName: String get() = harness.uppercase()

    /** Stalled shows silence age (D9); everything else shows time in state. */
    val ageFrom: Long get() = if (state == State.STALLED) lastProgressAt else stateSince
}

data class Snapshot(
    val rev: Long,
    val sentAt: Long,
    val sessions: List<Session>,
    /** Which device posts notifications (spec 1.1 item 7): "watch" (K12) or "phone". */
    val notifier: String = "watch",
) {
    val alerts: List<Session> get() = sessions.filter { it.state.isAlert }
    fun count(s: State) = sessions.count { it.state == s }
}

data class Message(val role: String, val text: String, val at: Long)

data class Detail(
    val cwd: String?,
    val lastMessage: String?,
    val ask: Ask?,
    val lastError: String?,
    val messages: List<Message>,
)

object Parse {
    fun time(s: Any?): Long = when (s) {
        is Number -> s.toLong()
        is String -> runCatching { Instant.parse(s).toEpochMilli() }.getOrDefault(0L)
        else -> 0L
    }

    private fun JSONObject.str(k: String): String? =
        if (has(k) && !isNull(k)) optString(k) else null

    private fun list(a: Any?): List<String> = when (a) {
        is JSONArray -> (0 until a.length()).map { a.optString(it) }
        is JSONObject -> a.keys().asSequence().sorted().map { a.optString(it) }.toList()
        else -> emptyList()
    }

    fun ask(o: JSONObject?): Ask? = o?.let {
        Ask(
            id = it.optString("id"),
            kind = it.optString("kind", "question"),
            text = it.optString("text"),
            options = list(it.opt("options")),
            allowOther = it.optBoolean("allow_other", false),
        )
    }

    /** D23: label = basename(cwd), max 12 chars; fall back to the title's first part. */
    fun label(o: JSONObject): String {
        val raw = o.str("label")
            ?: o.str("cwd")?.trimEnd('\\', '/')?.substringAfterLast('\\')?.substringAfterLast('/')
            ?: o.str("title")?.substringBefore(" · ")?.trim()
            ?: o.optString("id")
        return if (raw.length > 12) raw.take(11) + "…" else raw
    }

    fun session(id: String, o: JSONObject): Session {
        val since = time(o.opt("state_since"))
        return Session(
            id = o.str("id") ?: id,
            harness = o.optString("harness", id.substringBefore(':')),
            state = State.of(o.str("state")),
            stateSince = since,
            lastEventAt = time(o.opt("last_event_at")).takeIf { it > 0 } ?: since,
            lastProgressAt = time(o.opt("last_progress_at")).takeIf { it > 0 } ?: since,
            title = o.optString("title", id),
            label = label(o),
            ask = ask(o.optJSONObject("ask")),
            replyCaps = list(o.opt("reply_caps")).toSet(),
            openUrl = o.str("open_url"),
            lastMessage = o.str("last_message"),
        )
    }

    /** D1 order, then longest in state first, then id (visual-spec 3). */
    val urgency: Comparator<Session> =
        compareBy<Session>({ it.state.ordinal }, { it.stateSince }, { it.id })

    fun snapshot(o: JSONObject?): Snapshot? {
        if (o == null) return null
        val s = o.optJSONObject("sessions")
        val list = s?.keys()?.asSequence()?.mapNotNull { k ->
            s.optJSONObject(k)?.let { session(k, it) }
        }?.toList().orEmpty()
        return Snapshot(
            rev = o.optLong("rev"),
            sentAt = time(o.opt("sent_at")),
            sessions = list.sortedWith(urgency),
            notifier = o.optString("notifier", "watch"),
        )
    }

    fun detail(o: JSONObject?): Detail? {
        if (o == null) return null
        val msgs = when (val m = o.opt("messages")) {
            is JSONArray -> (0 until m.length()).mapNotNull { m.optJSONObject(it) }
            is JSONObject -> m.keys().asSequence().sorted().mapNotNull { m.optJSONObject(it) }.toList()
            else -> emptyList()
        }.map { Message(it.optString("role", "agent"), it.optString("text"), time(it.opt("at"))) }
        return Detail(
            cwd = o.str("cwd"),
            lastMessage = o.str("last_message"),
            ask = ask(o.optJSONObject("ask")),
            lastError = o.str("last_error"),
            messages = msgs,
        )
    }
}
