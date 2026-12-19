package dev.agentwatch

import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.view.inputmethod.EditorInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.foundation.rotary.rotaryScrollable
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeText
import androidx.wear.input.RemoteInputIntentHelper
import androidx.wear.input.wearableExtender
import dev.agentwatch.cloud.PendingSends
import dev.agentwatch.cloud.ChoiceMatch
import dev.agentwatch.cloud.Commands
import dev.agentwatch.cloud.Message
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.State
import dev.agentwatch.complication.suspected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Session messages (visual-spec 6.3, mockups W3 / W4) plus the reply screen (6.4). */
class SessionActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val ambient = ambientState()
        Sync.onUi(this)
        val id = intent.getStringExtra(EXTRA_ID) ?: return finish()
        setContent { AwTheme { MessagesScreen(id, ambient.value) } }
    }

    companion object {
        const val EXTRA_ID = "session_id"
    }
}

private sealed interface Pending {
    /** Spec 4.5: no match and allow_other = false -> "Pick an option" with the heard text. */
    data class PickOption(val heard: String) : Pending
    /** No match and allow_other = true -> confirm sending as own answer. */
    data class ConfirmOther(val heard: String) : Pending
}

private fun inputIntent(label: String): Intent {
    val ri = RemoteInput.Builder("reply").setLabel(label)
        .wearableExtender {
            setEmojisAllowed(false)
            setInputActionType(EditorInfo.IME_ACTION_SEND)
        }.build()
    return RemoteInputIntentHelper.createActionRemoteInputIntent().also {
        RemoteInputIntentHelper.putRemoteInputsExtra(it, listOf(ri))
    }
}

private data class Status(val text: String, val alert: Boolean = false, val retry: Boolean = false)

private enum class SegStyle { PRIMARY, SECONDARY, NEUTRAL }

/** A pinned-bar segment in 456 px master units (visual-spec 6.3). */
private data class Seg(val x0: Float, val x1: Float, val style: SegStyle, val label: String?, val phone: Boolean, val onClick: () -> Unit)

@Composable
fun MessagesScreen(id: String, ambient: Boolean) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val st by Store.state.collectAsStateWithLifecycle()
    LiveWhileVisible(ambient)
    val now = rememberNow()
    val s: Session? = st.snapshot?.sessions?.firstOrNull { it.id == id }
    var cached by remember { mutableStateOf(Store.cachedDetail(id)) }
    var loading by remember { mutableStateOf(true) }
    var fetchFailed by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<Status?>(null) }
    var replyOpen by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<Pending?>(null) }
    var retry by remember { mutableStateOf(0) }
    val expanded = remember { mutableStateMapOf<String, Boolean>() }

    LaunchedEffect(id, st.snapshot?.rev, retry) {
        loading = true
        fetchFailed = !Store.fetchDetail(id)
        cached = Store.cachedDetail(id) ?: cached
        loading = false
    }
    val offline = Store.isStale(st, now) || fetchFailed
    val detail = cached?.first
    val copyAt = cached?.second?.takeIf { it > 0 } ?: st.syncedAt

    fun phone() {
        if (s == null) return
        scope.launch { status = Status(openOnPhone(ctx, s), alert = true) }
    }

    // A send whose fate is unknown survives here (and across restarts) until the relay answers it;
    // tapping the status line re-sends it unchanged, same reply_id, even if the session moved on.
    var unsent by remember { mutableStateOf(PendingSends.get(ctx, id)) }
    LaunchedEffect(id) { if (unsent != null && status == null) status = Status("UNCONFIRMED REPLY · TAP TO RETRY", true, retry = true) }

    fun send(cmd: JSONObject) {
        pending = null
        replyOpen = false
        status = Status("SENDING…")
        val rid = cmd.getString("reply_id")
        PendingSends.put(ctx, id, cmd)
        unsent = cmd
        scope.launch {
            try {
                Store.rtdb.send(cmd)
                val at = fmtClock(ctx, System.currentTimeMillis())
                status = Status("SENT $at · WAITING FOR AGENT")
                val r = Store.rtdb.awaitResult(rid)
                if (!r?.optString("status").isNullOrEmpty()) { PendingSends.done(ctx, id, rid); unsent = PendingSends.get(ctx, id) }
                val why = r?.optString("reason").orEmpty().ifEmpty { r?.optString("error").orEmpty() }
                status = when (r?.optString("status")) {
                    null, "" -> Status("SENT $at · NO ANSWER · TAP TO RETRY", true, retry = true)
                    "delivered" -> Status("DELIVERED $at")
                    "queued" -> Status("QUEUED $at")
                    "expired" -> Status("TOO LATE: THE AGENT MOVED ON", true)
                    else -> {
                        if (why.contains("no_such_option")) { pending = Pending.PickOption(cmd.optString("choice")); replyOpen = true }
                        Status(("FAILED " + why.ifEmpty { "" }).trim().uppercase(), true)
                    }
                }
                Store.pull()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                status = Status("NOT SENT · TAP TO RETRY", true, retry = true)
            }
        }
    }

    val reply = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val text = res.data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence("reply")?.toString()
        if (text.isNullOrBlank() || s == null) return@rememberLauncherForActivityResult
        val ask = s.ask
        if (ask != null && ask.kind == "choice" && ask.options.isNotEmpty()) {
            val m = ChoiceMatch.match(text, ask.options)
            when {
                m != null -> send(Commands.choice(s, m, "watch_voice"))
                ask.allowOther -> pending = Pending.ConfirmOther(text)
                else -> pending = Pending.PickOption(text)
            }
        } else {
            send(Commands.text(s, text, "watch_voice"))
        }
    }

    // Pinned bar by reply_caps (visual-spec 6.3); offline keeps only Open on phone (W4).
    val caps = s?.replyCaps.orEmpty()
    val segs: List<Seg> = when {
        s == null -> emptyList()
        offline -> listOf(Seg(46f, 411f, SegStyle.SECONDARY, "Open on phone", true) { phone() })
        s.state == State.NEEDS_INPUT && "approve" in caps && "deny" in caps -> listOf(
            Seg(46f, 174f, SegStyle.SECONDARY, "Deny", false) { send(Commands.approve(s, false, "watch_keyboard")) },
            Seg(182f, 266f, SegStyle.NEUTRAL, null, true) { phone() },
            Seg(274f, 411f, SegStyle.PRIMARY, "Approve", false) { send(Commands.approve(s, true, "watch_keyboard")) },
        )
        s.state == State.STALLED -> listOf(
            Seg(46f, 160f, SegStyle.NEUTRAL, null, true) { phone() },
            Seg(168f, 411f, SegStyle.SECONDARY, "Snooze 30m", false) { send(Commands.snooze(s, 30)) },
        )
        "choice" in caps || "text" in caps -> listOf(
            Seg(46f, 160f, SegStyle.NEUTRAL, null, true) { phone() },
            Seg(168f, 411f, SegStyle.PRIMARY, "Reply", false) { replyOpen = true },
        )
        "open" in caps -> listOf(Seg(46f, 411f, SegStyle.SECONDARY, "Open on phone", true) { phone() })
        else -> emptyList()
    }

    val listState = rememberLazyListState()
    val focus = remember { FocusRequester() }
    val msgs: List<Message> = detail?.messages.orEmpty()
    val shown = msgs.takeLast(5)
    val askOpen = s?.state == State.NEEDS_INPUT && s.ask != null
    val itemCount = (if (msgs.size > 5) 1 else 0) + shown.size + (if (askOpen) 1 else 0)
    // Opening position: the end of the thread (ask card, newest message above it), until the user scrolls.
    var userScrolled by remember { mutableStateOf(false) }
    LaunchedEffect(listState.isScrollInProgress) { if (listState.isScrollInProgress) userScrolled = true }
    LaunchedEffect(itemCount, loading) {
        if (!userScrolled && itemCount > 0) {
            listState.scrollToItem(itemCount - 1)
            userScrolled = false
        }
    }
    LaunchedEffect(replyOpen) { if (!replyOpen) runCatching { focus.requestFocus() } }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        LazyColumn(
            state = listState,
            userScrollEnabled = !ambient,
            modifier = Modifier.fillMaxSize()
                .padding(top = 47.dp, bottom = if (segs.isEmpty()) 0.dp else 53.dp)
                .alpha(if (offline) 0.55f else 1f)
                .rotaryScrollable(RotaryScrollableDefaults.behavior(listState), focus),
            contentPadding = PaddingValues(start = 23.dp, end = 22.dp, top = 3.dp, bottom = if (segs.isEmpty()) 34.dp else 4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (s == null) {
                item { Text("Session gone", color = C.Dim, fontSize = 12.sp, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center) }
                return@LazyColumn
            }
            if (detail == null && loading) {
                items(2) { Box(Modifier.fillMaxWidth().height(48.dp).border(0.75.dp, C.Dim, RoundedCornerShape(9.dp))) }
            }
            if (msgs.size > 5) {
                item {
                    Row(
                        Modifier.fillMaxWidth().height(22.dp).border(0.75.dp, C.Dim, RoundedCornerShape(11.dp)).clickable { phone() },
                        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                    ) {
                        GlyphImg(R.drawable.g_phone, C.Cyan, 11.dp)
                        Spacer(Modifier.width(4.dp))
                        Text("Older messages on phone", color = C.Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
            shown.forEachIndexed { i, m ->
                val key = "${m.at}:$i"
                item(key = key) {
                    Bubble(
                        m, s.harnessName, if (i == shown.lastIndex && !askOpen) 6 else 3, expanded[key] == true,
                        ambient, onToggle = { expanded[key] = expanded[key] != true }, onPhone = { phone() },
                    )
                }
            }
            if (askOpen) {
                item(key = "ask") {
                    AskCard(s, detail?.ask?.takeIf { it.id == s.ask!!.id }?.text ?: s.ask!!.text, now, offline, ambient, expanded["ask"] == true) {
                        expanded["ask"] = expanded["ask"] != true
                    }
                }
            }
        }

        TimeText()
        // Title + status line: do not scroll. Tapping retries when offline.
        Column(
            Modifier.align(Alignment.TopCenter).padding(top = 17.dp).fillMaxWidth()
                .clickable { val u = unsent; if (u != null && !offline && status?.retry == true) send(u) else { retry++; Store.pullAsync() } },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (s != null) Glyph(s, if (s.state.isAlert) C.Pink else C.Cyan, 8.dp, outline = ambient)
                Spacer(Modifier.width(5.dp))
                Text(s?.label ?: id, color = C.Cyan, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            }
            val line: Status? = when {
                offline -> Status("OFFLINE · COPY ${copyAge(now - copyAt)} OLD", true)
                status != null -> status
                loading && detail == null -> Status("UPDATING")
                else -> null
            }
            if (line != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (offline) { GlyphImg(R.drawable.g_no_link, C.Pink, 8.dp); Spacer(Modifier.width(3.dp)) }
                    Text(
                        line.text, color = if (line.alert) C.Pink else C.Dim, fontSize = 8.5.sp, fontWeight = FontWeight.Bold,
                        letterSpacing = 0.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        if (segs.isNotEmpty()) PinnedBar(segs, ambient, Modifier.align(Alignment.BottomCenter))

        if (replyOpen && s != null) {
            BackHandler { replyOpen = false; pending = null }
            ReplyScreen(
                s, detail?.ask?.takeIf { it.id == s.ask?.id }?.text ?: s.ask?.text ?: msgs.lastOrNull()?.text ?: s.lastMessage.orEmpty(),
                pending,
                onSend = { send(it) },
                onInput = { reply.launch(inputIntent(if (s.ask?.kind == "choice") "Say an option" else "Reply to ${s.label}")) },
                onPhone = { replyOpen = false; phone() },
                onCancel = { pending = null },
            )
        }
    }
}

private fun copyAge(ms: Long): String {
    val m = (ms / 60_000).coerceAtLeast(0)
    return if (m < 60) "${m}M" else if (m < 1440) "${m / 60}H" else "${m / 1440}D"
}

/** Break opportunities (zero-width space) after path and command separators, so long tokens wrap there, not mid-word. */
private fun breakable(s: String) = s.replace(Regex("([/\\\\:-])(?=\\S)"), "$1​")

/** Collapsed text with an inline "… more" (visual-spec 6.3). */
@Composable
private fun MoreText(raw: String, maxLines: Int, expanded: Boolean) {
    val text = remember(raw) { breakable(raw) }
    var cut by remember(text, maxLines) { mutableStateOf<Int?>(null) }
    val style = SpanStyle(color = C.Dim, fontSize = 10.sp, fontWeight = FontWeight.Bold)
    val shown: AnnotatedString = if (expanded || cut == null) AnnotatedString(text) else buildAnnotatedString {
        append(text.take(cut!!).trimEnd()); append("…")
        withStyle(style) { append(" more") }
    }
    Text(
        shown, color = C.Cyan, fontSize = 12.sp, lineHeight = 15.sp,
        style = TextStyle(hyphens = Hyphens.None, lineBreak = LineBreak.Paragraph),
        maxLines = if (expanded) Int.MAX_VALUE else maxLines, overflow = TextOverflow.Clip,
        onTextLayout = { r ->
            if (!expanded && r.hasVisualOverflow) {
                cut = if (cut == null) (r.getLineEnd(maxLines - 1, visibleEnd = true) - 6).coerceAtLeast(1)
                else (cut!! - 3).coerceAtLeast(1)
            }
        },
    )
}

@Composable
private fun Bubble(m: Message, harness: String, lines: Int, expanded: Boolean, ambient: Boolean, onToggle: () -> Unit, onPhone: () -> Unit) {
    val ctx = LocalContext.current
    val mine = m.role == "user"
    val shape = RoundedCornerShape(9.dp)
    val box = when {
        mine -> Modifier.padding(start = 11.dp).border(0.75.dp, C.Dim, shape)
        ambient -> Modifier.padding(end = 11.dp).border(0.75.dp, C.Dim, shape)
        else -> Modifier.padding(end = 11.dp).background(C.Plum, shape)
    }
    Column(box.fillMaxWidth().clickable(onClick = onToggle).padding(7.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Tag(if (mine) "YOU" else harness, filled = !mine && !ambient)
            Spacer(Modifier.weight(1f))
            if (m.at > 0) Text(fmtClock(ctx, m.at), color = C.Dim, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        }
        if (!ambient) {
            Spacer(Modifier.height(2.dp))
            MoreText(m.text, lines, expanded)
            if (expanded && m.text.contains("[…]")) {
                Text(
                    "cut · full text on phone", color = C.Dim, fontSize = 10.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(top = 2.dp).clickable(onClick = onPhone),
                )
            }
        }
    }
}

@Composable
private fun AskCard(s: Session, text: String, now: Long, offline: Boolean, ambient: Boolean, expanded: Boolean, onToggle: () -> Unit) {
    val ctx = LocalContext.current
    val shape = RoundedCornerShape(9.5.dp)
    val kind = when (s.ask?.kind) {
        "approval" -> "APPROVE?"
        "choice" -> "CHOOSE"
        "suspected_approval" -> "MAY NEED APPROVAL"
        else -> "QUESTION"
    }
    Column(
        Modifier.fillMaxWidth().let { if (ambient) it else it.background(C.Plum, shape) }
            .border(1.dp, C.Pink, shape).clickable(onClick = onToggle).padding(horizontal = 7.dp, vertical = 6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            GlyphImg(if (s.suspected() || ambient) R.drawable.g_suspected else R.drawable.g_needs_input, C.Pink, 8.dp)
            Spacer(Modifier.width(4.dp))
            Text(kind, color = C.Pink, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.5.sp)
            Spacer(Modifier.weight(1f))
            if (offline) Text("asked " + fmtClock(ctx, s.stateSince), color = C.Dim, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            else Text(fmtAge(now - s.stateSince), color = C.Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        }
        if (!ambient) {
            Spacer(Modifier.height(2.dp))
            MoreText(text, 2, expanded)
        }
    }
}

/** Bottom cap bar: segments clipped to a circle of r 220 (456 master), labels centred on the visible part. */
@Composable
private fun PinnedBar(segs: List<Seg>, ambient: Boolean, modifier: Modifier) {
    BoxWithConstraints(modifier.fillMaxWidth().height(53.dp)) {
        val density = LocalDensity.current
        val sc = with(density) { maxWidth.toPx() } / 456f
        Canvas(
            Modifier.fillMaxSize().pointerInput(segs) {
                detectTapGestures { p -> val x = p.x / sc; segs.firstOrNull { x in it.x0..it.x1 }?.onClick?.invoke() }
            },
        ) {
            val circle = Path().apply { addOval(Rect(Offset(228 * sc, (228 - 350) * sc), 220 * sc)) }
            segs.forEach { g ->
                val rr = Path().apply { addRoundRect(RoundRect(Rect(g.x0 * sc, 0f, g.x1 * sc, 130 * sc), CornerRadius(14 * sc))) }
                val p = Path().apply { op(rr, circle, PathOperation.Intersect) }
                when {
                    g.style == SegStyle.PRIMARY && !ambient -> drawPath(p, C.Cyan)
                    g.style == SegStyle.NEUTRAL -> drawPath(p, C.Dim, style = Stroke(2 * sc))
                    else -> drawPath(p, C.Cyan, style = Stroke(2 * sc))
                }
            }
        }
        segs.forEach { g ->
            // visible part of the segment at the label line (y 388): circle half-width 151 around x 228
            val a = maxOf(g.x0, 77f); val b = minOf(g.x1, 379f)
            val cx = (a + b) / 2
            val w = maxOf(84f, b - a - 16f)
            val fg = if (g.style == SegStyle.PRIMARY && !ambient) Color.Black else C.Cyan
            Row(
                Modifier.offset(x = with(density) { ((cx - w / 2) * sc).toDp() }, y = with(density) { (18 * sc).toDp() })
                    .width(with(density) { (w * sc).toDp() }).height(with(density) { (30 * sc).toDp() }),
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
            ) {
                if (g.phone) GlyphImg(R.drawable.g_phone, fg, 15.dp)
                if (g.phone && g.label != null) Spacer(Modifier.width(3.dp))
                if (g.label != null) Text(g.label, color = fg, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            }
        }
    }
}

/** Reply screen (visual-spec 6.4): options, quick texts, voice / keyboard, open on phone. */
@Composable
private fun ReplyScreen(
    s: Session, context: String, pending: Pending?,
    onSend: (JSONObject) -> Unit, onInput: () -> Unit, onPhone: () -> Unit, onCancel: () -> Unit,
) {
    val state = rememberScalingLazyListState(initialCenterItemIndex = 0)
    val ask = s.ask
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        ScalingLazyColumn(
            state = state, modifier = Modifier.fillMaxSize(), autoCentering = null,
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 30.dp, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            item {
                Text(context, color = C.Dim, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
            }
            when (pending) {
                is Pending.PickOption -> item {
                    Text("Heard “${pending.heard}”. Pick an option", color = C.Pink, fontSize = 11.sp, textAlign = TextAlign.Center)
                }
                is Pending.ConfirmOther -> {
                    item { Text("Send as your own answer: “${pending.heard}”?", color = C.Cyan, fontSize = 11.sp, textAlign = TextAlign.Center) }
                    item { Btn("Send", SegStyle.PRIMARY) { onSend(Commands.text(s, pending.heard, "watch_voice")) } }
                    item { Btn("Cancel", SegStyle.NEUTRAL, onCancel) }
                }
                null -> {}
            }
            if (ask != null && ask.kind == "choice") {
                ask.options.take(4).forEach { o -> item { Btn(o, SegStyle.SECONDARY) { onSend(Commands.choice(s, o, "watch_keyboard")) } } }
            } else if ("text" in s.replyCaps) {
                listOf("Yes", "No", "Continue").forEach { q -> item { Btn(q, SegStyle.SECONDARY) { onSend(Commands.text(s, q, "watch_keyboard")) } } }
            }
            item { Btn("Voice or keyboard", SegStyle.NEUTRAL, onInput) }
            item { Btn("Open on phone", SegStyle.NEUTRAL, onPhone) }
        }
        TimeText()
    }
}

@Composable
private fun Btn(text: String, style: SegStyle, onClick: () -> Unit) {
    val shape = RoundedCornerShape(26.dp)
    val m = when (style) {
        SegStyle.PRIMARY -> Modifier.background(C.Cyan, shape)
        SegStyle.SECONDARY -> Modifier.border(1.dp, C.Cyan, shape)
        SegStyle.NEUTRAL -> Modifier.border(0.75.dp, C.Dim, shape)
    }
    Box(m.fillMaxWidth().height(48.dp).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Text(text, color = if (style == SegStyle.PRIMARY) Color.Black else C.Cyan, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}
