package dev.agentwatch.complication

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationText
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.CountUpTimeReference
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.NoDataComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.data.SmallImage
import androidx.wear.watchface.complications.data.SmallImageType
import androidx.wear.watchface.complications.data.TimeDifferenceComplicationText
import androidx.wear.watchface.complications.data.TimeDifferenceStyle
import androidx.wear.watchface.complications.data.WeightedElementsComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationDataTimeline
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingTimelineComplicationDataSourceService
import androidx.wear.watchface.complications.datasource.TimeInterval
import androidx.wear.watchface.complications.datasource.TimelineEntry
import dev.agentwatch.R
import dev.agentwatch.SessionActivity
import dev.agentwatch.SessionListActivity
import dev.agentwatch.Store
import dev.agentwatch.StoreState
import dev.agentwatch.Sync
import dev.agentwatch.cloud.Session
import dev.agentwatch.cloud.State
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.concurrent.TimeUnit

/** Colours (D20). */
object Pal {
    const val CYAN = 0xFF5FD8E6.toInt()
    const val PINK = 0xFFEE76CC.toInt()
    const val PLUM = 0xFF4A2340.toInt()
    const val NONE = 0xFF000000.toInt() // "not drawn": black on black (transparent renders white in the WFF runtime)
}

fun glyph(s: State?): Int = when (s) {
    State.NEEDS_INPUT -> R.drawable.g_needs_input
    State.STALLED -> R.drawable.g_stalled
    State.ERROR -> R.drawable.g_error
    State.DONE -> R.drawable.g_done
    State.WORKING -> R.drawable.g_working
    State.IDLE -> R.drawable.g_idle
    null -> R.drawable.g_no_link
}

/** 2 px outline variants for ambient (visual-spec 2.8). */
fun glyphOutline(s: State?): Int = when (s) {
    State.NEEDS_INPUT -> R.drawable.g_suspected
    State.STALLED -> R.drawable.g_stalled_o
    State.ERROR -> R.drawable.g_error_o
    State.DONE -> R.drawable.g_done
    State.WORKING -> R.drawable.g_idle
    State.IDLE -> R.drawable.g_idle
    null -> R.drawable.g_no_link
}

/** Suspected approval gets its own word and hollow diamond (visual-spec 2.9). */
fun Session.suspected() = state == State.NEEDS_INPUT && ask?.kind == "suspected_approval"
fun Session.word() = if (suspected()) "MAY NEED YOU" else state.word
fun Session.glyphRes() = if (suspected()) R.drawable.g_suspected else glyph(state)

/** One face row (D22, visual-spec 2.5): alert or quiet session row, "+N more", NO LINK, or a caption. */
sealed interface Row {
    data class Sess(val s: Session, val quiet: Boolean) : Row
    /** counts = hidden alerts per class: needs you, silent, error (D17 tally). */
    data class More(val n: Int, val counts: List<Int>) : Row
    data class NoLink(val since: Long) : Row
    data class Caption(val text: String) : Row
}

/** What the face draws, derived from the store. Keys drive the 5.5 update decisions. */
data class FaceModel(val rows: List<Row?>, val summary: String, val ring: List<Int>, val stale: Boolean) {
    private fun key(r: Row?) = when (r) {
        is Row.Sess -> "${r.s.id}|${r.s.state}|${r.quiet}|${r.s.label}|${r.s.harness}|${r.s.ageFrom}"
        is Row.More -> "+${r.n}|${r.counts}"
        is Row.NoLink -> "nolink"
        is Row.Caption -> r.text
        null -> "-"
    }

    /** What the face draws; urgency comes from state transitions (FaceUpdater.urgentKey), not rows. */
    fun visibleKey(): String = rows.joinToString(";") { key(it) } + ";$summary;" + ring.joinToString(",")

    companion object {
        fun of(st: StoreState, now: Long, forceStale: Boolean = Store.isStale(st, now)): FaceModel {
            val sessions = st.snapshot?.sessions.orEmpty()
            if (forceStale) {
                return FaceModel(listOf(Row.NoLink(st.syncedAt), null, null), "", List(6) { Pal.NONE }, true)
            }
            val alerts = sessions.filter { it.state.isAlert }
            val rows: MutableList<Row?> = if (alerts.size <= 3) {
                alerts.map { Row.Sess(it, false) }.toMutableList()
            } else {
                val hidden = alerts.drop(2)
                val counts = listOf(State.NEEDS_INPUT, State.STALLED, State.ERROR).map { k -> hidden.count { it.state == k } }
                mutableListOf(Row.Sess(alerts[0], false), Row.Sess(alerts[1], false), Row.More(hidden.size, counts))
            }
            // Decision 11: free slots show done, then working sessions as quiet rows.
            val quiet = sessions.filter { it.state == State.DONE } + sessions.filter { it.state == State.WORKING }
            quiet.forEach { if (rows.size < 3) rows += Row.Sess(it, true) }
            if (rows.isEmpty()) {
                rows += null
                rows += Row.Caption(if (sessions.isEmpty()) "NO SESSIONS" else "ALL QUIET")
            }
            while (rows.size < 3) rows += null
            val w = sessions.count { it.state == State.WORKING }
            val d = sessions.count { it.state == State.DONE }
            val idle = sessions.count { it.state == State.IDLE }
            val summary = listOfNotNull(
                w.takeIf { it > 0 }?.let { "$it working" },
                d.takeIf { it > 0 }?.let { "$it done" },
                idle.takeIf { it > 0 && w + d == 0 }?.let { "$it idle" },
            ).joinToString(" · ")
            // Six berths (visual-spec 2.4): B1..B5 most urgent, B6 = most urgent of the rest; none = not drawn.
            val ring = List(6) { i ->
                val s = sessions.getOrNull(i) ?: return@List Pal.NONE
                when {
                    s.state.isAlert -> Pal.PINK
                    s.state == State.WORKING -> Pal.CYAN
                    else -> Pal.PLUM
                }
            }
            return FaceModel(rows, summary, ring, false)
        }
    }
}

private fun pi(ctx: Context, sessionId: String?, req: Int): PendingIntent {
    val i = if (sessionId != null) {
        Intent(ctx, SessionActivity::class.java).putExtra(SessionActivity.EXTRA_ID, sessionId)
    } else {
        Intent(ctx, SessionListActivity::class.java)
    }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
}

private fun plain(s: String) = PlainComplicationText.Builder(s).build()

/**
 * K1 packing (D22): LONG_TEXT has only TITLE and TEXT, so each carries fixed-width fields the face
 * splits with subText():
 *   TITLE = label padded to 12 + harness name                -> label | harness tag
 *   TEXT  = class (1) + word padded to 18 + age (^1, ticks)  -> class | state word | age
 * class: A alert, M "+N more" tally, Q quiet, N no link, C caption, blank = row hidden.
 */
const val LABEL_W = 12
const val WORD_W = 18

private fun ageText(cls: Char, word: String, from: Long): ComplicationText =
    TimeDifferenceComplicationText.Builder(TimeDifferenceStyle.SHORT_SINGLE_UNIT, CountUpTimeReference(Instant.ofEpochMilli(from)))
        .setMinimumTimeUnit(TimeUnit.MINUTES)
        .setText(cls + word.padEnd(WORD_W) + "^1")
        .build()

private fun mono(ctx: Context, res: Int) = MonochromaticImage.Builder(Icon.createWithResource(ctx, res)).build()
private fun small(ctx: Context, res: Int) = SmallImage.Builder(Icon.createWithResource(ctx, res), SmallImageType.ICON).build()

fun rowData(ctx: Context, row: Row?, idx: Int): ComplicationData = when (row) {
    null -> NoDataComplicationData()
    is Row.Sess -> {
        val s = row.s
        LongTextComplicationData.Builder(
            ageText(if (row.quiet) 'Q' else 'A', s.word(), s.ageFrom),
            plain("${s.label}, ${s.harness}, ${s.word().lowercase()}"),
        )
            .setTitle(plain(s.label.padEnd(LABEL_W) + s.harnessName))
            .setMonochromaticImage(mono(ctx, s.glyphRes()))
            // Outline glyph for ambient rides in SMALL_IMAGE (LONG_TEXT exposes both).
            .setSmallImage(small(ctx, if (s.suspected()) R.drawable.g_suspected else glyphOutline(s.state)))
            .setTapAction(pi(ctx, s.id, idx))
            .build()
    }
    // D17 tally: class M + three 2-char count fields (needs you, silent, error; "  " = none). The face draws
    // "count glyph" pairs for the non-empty fields only, so no state class can be hidden.
    is Row.More -> LongTextComplicationData.Builder(
        plain("M" + row.counts.joinToString("") { if (it == 0) "  " else it.coerceAtMost(99).toString().padStart(2) }),
        plain("${row.n} more sessions need attention"),
    )
        .setTitle(plain("+${row.n} more".padEnd(LABEL_W)))
        .setTapAction(pi(ctx, null, idx))
        .build()
    is Row.NoLink -> LongTextComplicationData.Builder(
        ageText('N', "LAST SYNC " + if (row.since > 0) hhmm(row.since) else "--:--", row.since.takeIf { it > 0 } ?: System.currentTimeMillis()),
        plain("No link to the relay"),
    )
        .setTitle(plain("NO LINK".padEnd(LABEL_W)))
        .setMonochromaticImage(mono(ctx, R.drawable.g_no_link))
        .setSmallImage(small(ctx, R.drawable.g_no_link))
        .setTapAction(pi(ctx, null, idx))
        .build()
    is Row.Caption -> LongTextComplicationData.Builder(plain("C" + row.text.padEnd(WORD_W)), plain(row.text.lowercase()))
        .setTitle(plain(" ".padEnd(LABEL_W)))
        .setTapAction(pi(ctx, null, idx))
        .build()
}

private fun hhmm(t: Long) = java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(t))

fun summaryData(ctx: Context, m: FaceModel): ComplicationData =
    ShortTextComplicationData.Builder(plain(m.summary.ifEmpty { " " }), plain(m.summary.ifEmpty { "no sessions" }))
        .setTapAction(pi(ctx, null, 10))
        .build()

fun ringData(ctx: Context, m: FaceModel): ComplicationData =
    WeightedElementsComplicationData.Builder(
        m.ring.map { WeightedElementsComplicationData.Element(1f, it) },
        plain(if (m.stale) "No link" else "${m.ring.count { it == Pal.PINK }} sessions need attention"),
    )
        .setElementBackgroundColor(Pal.NONE)
        .setText(plain(if (m.stale) "NO LINK" else "${m.ring.count { it == Pal.PINK }}"))
        .setTapAction(pi(ctx, null, 11))
        .build()

/** Common base: pull if the store is old, then serve a timeline that falls back to NO LINK at expiry (5.5). */
abstract class FaceSource : SuspendingTimelineComplicationDataSourceService() {
    abstract fun build(ctx: Context, m: FaceModel): ComplicationData
    open fun blank(): ComplicationData = NoDataComplicationData()

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationDataTimeline? {
        Sync.onUi(this)
        var st = Store.state.value
        // Push keeps the store fresh; pull here only when nothing has confirmed the link (first bind,
        // or past the NO LINK expiry), so face redraws never turn into network wakeups.
        if (Store.isStale(st) && System.currentTimeMillis() - st.syncedAt > 2 * 60_000L) {
            withTimeoutOrNull(4_000) { Store.pull() }
            st = Store.state.value
        }
        val now = System.currentTimeMillis()
        var noLink = build(this, FaceModel.of(st, now, forceStale = true))
        val until = Store.validUntil(st)
        if (Store.isStale(st, now)) return ComplicationDataTimeline(noLink, emptyList())
        val live = build(this, FaceModel.of(st, now, forceStale = false))
        // Timeline entries must share the default's type (or be NO_DATA): blank row instead of NO_DATA.
        if (noLink is NoDataComplicationData && live !is NoDataComplicationData) noLink = blank()
        return ComplicationDataTimeline(
            noLink,
            listOf(
                TimelineEntry(
                    TimeInterval(Instant.ofEpochMilli(minOf(now, st.syncedAt)), Instant.ofEpochMilli(until)),
                    live,
                ),
            ),
        )
    }
}

abstract class RowSource(private val idx: Int) : FaceSource() {
    override fun build(ctx: Context, m: FaceModel) = rowData(ctx, m.rows[idx], idx)
    /** Empty title: the face hides the whole row. */
    override fun blank(): ComplicationData =
        LongTextComplicationData.Builder(plain(" "), plain("empty")).setTitle(plain(" ")).build()
    override fun getPreviewData(type: ComplicationType): ComplicationData? =
        if (type != ComplicationType.LONG_TEXT) null else LongTextComplicationData.Builder(
            ageText('A', listOf("NEEDS YOU", "SILENT", "ERROR")[idx], System.currentTimeMillis() - 4 * 60_000L),
            plain("preview"),
        ).setTitle(plain(listOf("agent-watch", "seed", "arcane-duel")[idx].padEnd(LABEL_W) + listOf("CLAUDE", "CODEX", "ANTIGRAVITY")[idx]))
            .setMonochromaticImage(MonochromaticImage.Builder(Icon.createWithResource(this, glyph(State.entries[idx]))).build())
            .build()
}

class AttentionRow0Source : RowSource(0)
class AttentionRow1Source : RowSource(1)
class AttentionRow2Source : RowSource(2)

class SummarySource : FaceSource() {
    override fun build(ctx: Context, m: FaceModel) = summaryData(ctx, m)
    override fun getPreviewData(type: ComplicationType): ComplicationData? =
        ShortTextComplicationData.Builder(plain("2 working · 1 done"), plain("preview")).build()
}

class SessionRingSource : FaceSource() {
    override fun build(ctx: Context, m: FaceModel) = ringData(ctx, m)
    override fun getPreviewData(type: ComplicationType): ComplicationData? =
        ringData(this, FaceModel(emptyList(), "", listOf(Pal.PINK, Pal.PINK, Pal.PINK, Pal.CYAN, Pal.CYAN, Pal.PLUM), false))
}
