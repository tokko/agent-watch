package dev.agentwatch.cloud

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import org.json.JSONObject
import org.json.JSONTokener
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Tiny RTDB REST + SSE client for the paths in technical-spec 4.3 (PROTOTYPE.md URLs). */
class Rtdb(
    private val db: String = BuildConfig.AW_DB,
    private val secret: String = BuildConfig.AW_SECRET,
    private val ns: String = BuildConfig.AW_NS,
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()
    private val streamHttp = http.newBuilder().readTimeout(0, TimeUnit.SECONDS).build()

    fun url(path: String) = "$db/aw/$secret/$path.json" + if (ns.isBlank()) "" else "?ns=$ns"

    /** Returns the parsed JSON value (JSONObject, JSONArray, String, Number, Boolean) or null. */
    suspend fun get(path: String): Any? = withContext(Dispatchers.IO) {
        http.newCall(Request.Builder().url(url(path)).build()).execute().use { r ->
            check(r.isSuccessful) { "GET $path: HTTP ${r.code}" }
            val body = r.body.string()
            if (body.isBlank() || body == "null") null else JSONTokener(body).nextValue()
        }
    }

    suspend fun put(path: String, json: JSONObject) = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url(path))
            .put(json.toString().toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { r -> check(r.isSuccessful) { "PUT $path: HTTP ${r.code}" } }
    }

    suspend fun snapshot(): Snapshot? = Parse.snapshot(get("snapshot") as? JSONObject)
    suspend fun detail(id: String): Detail? = Parse.detail(detailRaw(id))
    suspend fun detailRaw(id: String): JSONObject? = get("detail/${key(id)}") as? JSONObject

    /** RTDB SSE stream (Accept: text/event-stream). [onChange] fires for every put/patch. */
    fun stream(path: String, onChange: () -> Unit, onClosed: (Throwable?) -> Unit): EventSource {
        val req = Request.Builder().url(url(path)).header("Accept", "text/event-stream").build()
        return EventSources.createFactory(streamHttp).newEventSource(req, object : EventSourceListener() {
            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                if (type == "put" || type == "patch") onChange()
            }
            override fun onClosed(eventSource: EventSource) = onClosed(null)
            override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) =
                onClosed(t ?: IllegalStateException("HTTP ${response?.code}"))
        })
    }

    /** Writes a command to inbox/<reply_id> (spec 4.5) and returns the reply_id. */
    suspend fun send(cmd: JSONObject): String {
        val id = cmd.getString("reply_id")
        put("inbox/$id", cmd)
        return id
    }

    /** Polls results/<reply_id> until a final status arrives or [timeoutMs] passes. */
    suspend fun awaitResult(replyId: String, timeoutMs: Long = 30_000): JSONObject? {
        val end = System.currentTimeMillis() + timeoutMs
        var last: JSONObject? = null
        while (System.currentTimeMillis() < end) {
            last = runCatching { get("results/$replyId") as? JSONObject }.getOrNull() ?: last
            val st = last?.optString("status")
            if (st != null && st != "queued") return last
            delay(1000)
        }
        return last
    }

    companion object {
        /** RTDB keys cannot contain . $ # [ ] / */
        fun key(id: String) = id.replace(Regex("[.$#\\[\\]/]"), "_")
    }
}

object Commands {
    /**
     * reply_id for an answer to an ask (4.5): approve / deny / choice are a function of the session,
     * the ask, the kind and the payload, so every retry of that answer, from any path, is one command.
     * Free text is different: saying the same thing twice can be deliberate, so [text] gets a fresh id
     * per send, and a retry re-sends the persisted command (see the wear PendingSends), never a new one.
     */
    fun replyId(sessionId: String, askId: String?, stateSince: Long, kind: String, payload: String = ""): String =
        UUID.nameUUIDFromBytes("$sessionId|${askId?.let { "ask:$it" } ?: "since:$stateSince"}|$kind|$payload".toByteArray()).toString()

    private fun base(s: Session, kind: String, source: String, payload: String = "", fresh: Boolean = false) = JSONObject()
        .put("type", "reply")
        .put("reply_id", if (fresh) UUID.randomUUID().toString() else replyId(s.id, s.ask?.id, s.stateSince, kind, payload))
        .put("session_id", s.id)
        .put("kind", kind)
        .put("source", source)
        .put("sent_at", Instant.now().toString())

    fun approve(s: Session, approve: Boolean, source: String) =
        base(s, if (approve) "approve" else "deny", source).put("ask_id", s.ask?.id)

    fun choice(s: Session, label: String, source: String) =
        base(s, "choice", source, label).put("ask_id", s.ask?.id).put("choice", label)

    fun snooze(s: Session, minutes: Int) = JSONObject()
        .put("type", "control")
        .put("reply_id", replyId(s.id, s.ask?.id, s.stateSince, "snooze", minutes.toString()))
        .put("op", "snooze")
        .put("session_id", s.id)
        .put("minutes", minutes)
        .put("sent_at", Instant.now().toString())

    fun text(s: Session, text: String, source: String) =
        base(s, "text", source, fresh = true).put("text", text).apply { s.ask?.let { put("ask_id", it.id) } }
}

/** Spec 4.5 choice matching, on the device before sending. Returns the canonical label or null. */
object ChoiceMatch {
    private val ordinals = listOf(
        listOf("1", "one", "first"), listOf("2", "two", "second"), listOf("3", "three", "third"),
        listOf("4", "four", "fourth"), listOf("5", "five", "fifth"), listOf("6", "six", "sixth"),
    )

    fun norm(s: String) = s.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ")
        .replace(Regex("\\s+"), " ").trim()

    fun match(spoken: String, options: List<String>): String? {
        val t = norm(spoken)
        if (t.isEmpty()) return null
        options.firstOrNull { norm(it) == t }?.let { return it }
        val words = t.removePrefix("option ").removePrefix("number ").trim()
        ordinals.forEachIndexed { i, names ->
            if (words in names && i < options.size) return options[i]
        }
        val hits = options.filter { norm(it).startsWith(t) || norm(it).contains(t) }
        return hits.singleOrNull()
    }
}
