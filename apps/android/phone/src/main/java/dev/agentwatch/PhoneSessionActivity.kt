package dev.agentwatch

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import dev.agentwatch.cloud.Commands
import dev.agentwatch.cloud.Detail
import dev.agentwatch.cloud.PendingSends
import dev.agentwatch.cloud.Rtdb
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.Snapshot
import dev.agentwatch.cloud.State
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import dev.agentwatch.cloud.Devices
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private val Cyan = Color(0xFF5FD8E6)
private val Pink = Color(0xFFEE76CC)
private val Plum = Color(0xFF1B0F19)
private val PlumHi = Color(0xFF4A2340)
private val Tag = Color(0xFF2B6C74)

/** Phone session screen (technical-spec 6.1) for agentwatch://s/<id>. Minimal by design. */
class PhoneSessionActivity : ComponentActivity() {
    private var sessionId by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        sessionId = idFrom(intent)
        lifecycleScope.launch { Devices.register(this@PhoneSessionActivity, rtdb, "phone") }
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(primary = Cyan, background = Color.Black, surface = Color.Black)) {
                Screen(sessionId) { sessionId = it }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        sessionId = idFrom(intent)
    }

    private fun idFrom(i: Intent?): String? =
        i?.data?.takeIf { it.scheme == "agentwatch" && it.host == "s" }?.path?.trim('/')?.takeIf { it.isNotEmpty() }
}

private val rtdb = Rtdb()

private fun age(ms: Long): String {
    val m = (ms / 60_000).coerceAtLeast(0)
    return if (m < 60) "${m}m" else if (m < 1440) "${m / 60}h ${m % 60}m" else "${m / 1440}d"
}

@Composable
private fun Screen(id: String?, pick: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var snap by remember { mutableStateOf<Snapshot?>(null) }
    var detail by remember { mutableStateOf<Detail?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf("") }
    var tick by remember { mutableIntStateOf(0) }
    val pushes by PhonePushService.pushes.collectAsStateWithLifecycle()

    LaunchedEffect(id, tick, pushes) {
        try {
            snap = rtdb.snapshot()
            detail = id?.let { rtdb.detail(it) }
            error = null
        } catch (e: Exception) {
            error = "No link: ${e.message}"
        }
    }
    // Live only while the screen is visible (resumed); pushes cover the rest. The stream opens with
    // the current value, so every resume also re-fetches.
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                val closed = CompletableDeferred<Unit>()
                val es = rtdb.stream("snapshot", onChange = { tick++ }) { closed.complete(Unit) }
                try { closed.await() } finally { es.cancel() }
                delay(10_000)
            }
        }
    }

    // A send whose fate is unknown (PUT failed or no result yet) is kept with its reply_id until the
    // relay answers; Retry re-sends that exact command. Only a deliberately new send gets a new id.
    val ctx = LocalContext.current
    var unsent by remember(id) { mutableStateOf(id?.let { PendingSends.get(ctx, it) }) }

    fun send(cmd: JSONObject, what: String) {
        val sid = cmd.getString("session_id")
        val rid = cmd.getString("reply_id")
        PendingSends.put(ctx, sid, cmd)
        unsent = cmd
        status = "Sending $what…"
        scope.launch {
            status = try {
                rtdb.send(cmd)
                val r = rtdb.awaitResult(rid)
                if (r?.optString("status").isNullOrEmpty()) "Not confirmed: no answer from the relay yet"
                else {
                    PendingSends.done(ctx, sid, rid)
                    unsent = PendingSends.get(ctx, sid)
                    r.optString("status") + r.optString("via").takeIf { it.isNotEmpty() }?.let { " via $it" }.orEmpty() +
                        r.optString("reason").takeIf { it.isNotEmpty() }?.let { ": $it" }.orEmpty()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) { "Not confirmed: ${e.message}" }
            tick++
        }
    }

    val now = System.currentTimeMillis()
    Column(
        Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding().imePadding()
            .verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        error?.let { Text(it, color = Pink) }
        val s: Session? = snap?.sessions?.firstOrNull { it.id == id }
        if (s == null) {
            Text(if (id == null) "Sessions" else "Session $id not in snapshot", color = Cyan, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            snap?.sessions?.forEach { x ->
                OutlinedButton(onClick = { pick(x.id) }, modifier = Modifier.fillMaxWidth()) {
                    Text("${x.label} · ${x.harnessName} · ${x.state.word}", color = if (x.state.isAlert) Pink else Cyan)
                }
            }
            return@Column
        }
        val alert = s.state.isAlert
        Text(s.label, color = Cyan, fontSize = 26.sp, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                s.harnessName, color = Cyan, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold,
                modifier = Modifier.background(Tag, RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
            )
            Text("${s.state.word} · ${age(now - s.ageFrom)}", color = if (alert) Pink else Cyan, fontWeight = FontWeight.Bold)
        }
        Text(s.title, color = Color(0xFFC4C7C5), fontSize = 14.sp)
        detail?.cwd?.let { Text(it, color = Color(0xFF8E918F), fontSize = 12.sp) }
        Text("Last progress ${age(now - s.lastProgressAt)} ago", color = Color(0xFF8E918F), fontSize = 12.sp)

        val ask = s.ask
        if (ask != null && s.state == State.NEEDS_INPUT) {
            Column(Modifier.fillMaxWidth().background(PlumHi, RoundedCornerShape(14.dp)).padding(12.dp)) {
                Text(ask.kind.uppercase().replace('_', ' '), color = Pink, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text(detail?.ask?.takeIf { it.id == ask.id }?.text ?: ask.text, color = Cyan)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if ("approve" in s.replyCaps) Button(onClick = { send(Commands.approve(s, true, "phone"), "approve") }) { Text("Approve") }
                if ("deny" in s.replyCaps) OutlinedButton(onClick = { send(Commands.approve(s, false, "phone"), "deny") }) { Text("Deny", color = Cyan) }
            }
            if (ask.kind == "choice") ask.options.forEach { o ->
                OutlinedButton(onClick = { send(Commands.choice(s, o, "phone"), o) }, modifier = Modifier.fillMaxWidth()) { Text(o, color = Cyan) }
            }
        }
        status?.let { Text(it, color = Cyan, modifier = Modifier.background(PlumHi, RoundedCornerShape(8.dp)).padding(8.dp)) }
        unsent?.let { u ->
            if (status?.startsWith("Sending") != true) {
                if (status == null) Text("Not confirmed: an earlier reply has no answer yet", color = Pink)
                OutlinedButton(onClick = { send(u, "retry") }) { Text("Retry (same reply)", color = Cyan) }
            }
        }

        val msgs = detail?.messages.orEmpty()
        if (msgs.isNotEmpty()) {
            Text("MESSAGES", color = Tag, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            msgs.takeLast(10).forEach { m ->
                val mine = m.role == "user"
                Column(Modifier.fillMaxWidth().background(if (mine) PlumHi else Plum, RoundedCornerShape(10.dp)).padding(10.dp)) {
                    Text(if (mine) "YOU" else s.harnessName, color = if (mine) Pink else Tag, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    Text(m.text, color = Cyan, fontSize = 14.sp)
                }
            }
        } else (detail?.lastMessage ?: s.lastMessage)?.let { Text(it, color = Cyan) }
        detail?.lastError?.let { Text("Error: $it", color = Pink) }

        if ("text" in s.replyCaps || s.replyCaps.isEmpty()) {
            OutlinedTextField(draft, { draft = it }, Modifier.fillMaxWidth(), label = { Text("Reply") })
            Button(
                onClick = { send(Commands.text(s, draft, "phone"), "reply"); draft = "" },
                enabled = draft.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = Pink),
            ) { Text("Send", color = Plum) }
        } else if (s.replyCaps.none { it in setOf("approve", "deny", "choice") }) {
            Text("Answer at the desk", color = Color(0xFF8E918F))
        }
    }
}
