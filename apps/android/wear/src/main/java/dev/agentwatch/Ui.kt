package dev.agentwatch

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateFormat
import androidx.activity.ComponentActivity
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.ambient.AmbientLifecycleObserver
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import androidx.wear.remote.interactions.RemoteActivityHelper
import dev.agentwatch.cloud.Session
import dev.agentwatch.complication.glyph
import dev.agentwatch.complication.glyphOutline
import dev.agentwatch.complication.glyphRes
import dev.agentwatch.complication.word
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Calendar
import java.util.concurrent.Executors
import kotlin.coroutines.resume

/** D20 palette (visual-spec 2.7). */
object C {
    val Cyan = Color(0xFF5FD8E6)
    val Pink = Color(0xFFEE76CC)
    val Plum = Color(0xFF1B0F19)
    val Dim = Color(0xFF2B6C74)
    val PinkDim = Color(0xFF4A2340)
}

@Composable
fun AwTheme(content: @Composable () -> Unit) = MaterialTheme(content = content)

/** Ambient state for an always-on activity (visual-spec 6.3 rule 6, decision 16). Call in onCreate. */
fun ComponentActivity.ambientState(): MutableState<Boolean> {
    val st = mutableStateOf(false)
    lifecycle.addObserver(
        AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { st.value = true }
            override fun onExitAmbient() { st.value = false }
        }),
    )
    return st
}

/** Ticks every 30 s so ages stay fresh. */
@Composable
fun rememberNow(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) { delay(30_000); now = System.currentTimeMillis() }
    }
    return now
}

fun fmtAge(ms: Long): String {
    val m = (ms / 60_000).coerceAtLeast(0)
    return when {
        m < 1 -> "now"
        m < 60 -> "${m}m"
        m < 60 * 24 -> "${m / 60}h"
        else -> "${m / 1440}d"
    }
}

/** "14:33" today, "Thu 16:20" earlier; 12/24 h as the system (visual-spec 6.3). */
fun fmtClock(ctx: Context, t: Long): String {
    val time = DateFormat.format(if (DateFormat.is24HourFormat(ctx)) "HH:mm" else "h:mm", t).toString()
    val a = Calendar.getInstance().apply { timeInMillis = t }
    val b = Calendar.getInstance()
    val today = a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)
    return if (today) time else DateFormat.format("EEE", t).toString() + " " + time
}

@Composable
fun GlyphImg(res: Int, tint: Color, size: Dp) {
    Image(painterResource(res), null, Modifier.size(size), colorFilter = ColorFilter.tint(tint))
}

@Composable
fun Glyph(s: Session?, tint: Color, size: Dp, outline: Boolean = false) =
    GlyphImg(if (s == null) glyph(null) else if (outline) glyphOutline(s.state) else s.glyphRes(), tint, size)

/** Harness or YOU tag: filled (dim cyan) or outlined. */
@Composable
fun Tag(text: String, filled: Boolean, color: Color = C.Cyan, height: Dp = 12.dp) {
    val shape = RoundedCornerShape(3.6.dp)
    val m = if (filled) Modifier.background(C.Dim, shape) else Modifier.border(0.75.dp, C.Dim, shape)
    Box(m.height(height).padding(horizontal = 4.dp), contentAlignment = Alignment.Center) {
        Text(text, color = color, fontSize = 8.sp, lineHeight = 9.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.3.sp, maxLines = 1)
    }
}

fun Modifier.dashedBorder(color: Color, radius: Dp) = drawBehind {
    val w = 0.75.dp.toPx()
    drawRoundRect(
        color, topLeft = Offset(w / 2, w / 2), size = Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx()),
        style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.dp.toPx()))),
    )
}

/** Session-list row (W2): alert rows filled, the rest outlined and dim; 45 dp on a 48 dp pitch. */
@Composable
fun SessionRow(s: Session, now: Long, dim: Boolean, ambient: Boolean, onClick: () -> Unit) {
    val alert = s.state.isAlert
    val a = if (dim) 0.6f else 1f
    val shape = RoundedCornerShape(13.dp)
    val box = when {
        alert && !ambient -> Modifier.background(C.Plum, shape)
        alert -> Modifier.border(0.75.dp, C.Pink.copy(alpha = 0.55f), shape)
        else -> Modifier.border(0.75.dp, C.Dim, shape)
    }
    Row(
        box.width(182.dp).height(45.dp).clickable(onClick = onClick).padding(start = 11.dp, end = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(s, (if (alert) C.Pink else C.Cyan).copy(alpha = a), 12.dp, outline = ambient)
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    s.label, color = C.Cyan.copy(alpha = a), fontSize = 14.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                )
                Text(
                    fmtAge(now - s.ageFrom), color = (if (alert) C.Cyan else C.Dim).copy(alpha = a),
                    fontSize = 12.sp, fontWeight = FontWeight.Bold,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Tag(s.harnessName, filled = !ambient, color = C.Cyan.copy(alpha = a))
                Text(
                    s.word(), color = (if (alert) C.Pink else C.Dim).copy(alpha = a), fontSize = 9.sp,
                    fontWeight = FontWeight.Bold, letterSpacing = 0.5.sp, maxLines = 1,
                )
            }
        }
    }
}

/** Open on phone (technical-spec 6.2) via RemoteActivityHelper. Returns the status-line text. */
suspend fun openOnPhone(ctx: Context, s: Session): String {
    val url = s.openUrl ?: "agentwatch://s/${s.id}"
    val f = RemoteActivityHelper(ctx, Executors.newSingleThreadExecutor()).startRemoteActivity(
        Intent(Intent.ACTION_VIEW).addCategory(Intent.CATEGORY_BROWSABLE).setData(Uri.parse(url)), null,
    )
    return withTimeoutOrNull(8_000) {
        suspendCancellableCoroutine { c ->
            f.addListener({
                c.resume(runCatching { f.get() }.fold({ "OPENED ON PHONE" }, { "PHONE NOT CONNECTED" }))
            }, ctx.mainExecutor)
        }
    } ?: "PHONE NOT CONNECTED"
}
