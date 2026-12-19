package dev.agentwatch

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeText

/** Session list (visual-spec 6.2, mockup W2): every session, D1 order. */
class SessionListActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val ambient = ambientState()
        Sync.onUi(this)
        // 5.6: watch-local alerts need the runtime permission (API 33+).
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        setContent {
            AwTheme {
                ListScreen(ambient.value) { id ->
                    startActivity(Intent(this, SessionActivity::class.java).putExtra(SessionActivity.EXTRA_ID, id))
                }
            }
        }
    }
}

@Composable
fun ListScreen(ambient: Boolean, open: (String) -> Unit) {
    val st by Store.state.collectAsStateWithLifecycle()
    LiveWhileVisible(ambient)
    val now = rememberNow()
    val stale = Store.isStale(st, now)
    val sessions = st.snapshot?.sessions.orEmpty()
    val need = sessions.count { it.state.isAlert }
    val listState = rememberScalingLazyListState(initialCenterItemIndex = 0)
    AppScaffold(timeText = { TimeText() }) {
        ScreenScaffold(scrollState = listState) { padding ->
            ScalingLazyColumn(
                state = listState,
                contentPadding = PaddingValues(top = 26.dp, bottom = 40.dp),
                autoCentering = null,
                verticalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier.fillMaxWidth(),
                userScrollEnabled = !ambient,
            ) {
                item {
                    val title = buildAnnotatedString {
                        when {
                            sessions.isEmpty() -> withStyle(SpanStyle(color = C.Dim)) { append("NO SESSIONS") }
                            need > 0 -> {
                                withStyle(SpanStyle(color = C.Pink)) { append("$need NEED YOU") }
                                withStyle(SpanStyle(color = C.Dim)) { append(" · ${sessions.size} SESSIONS") }
                            }
                            else -> withStyle(SpanStyle(color = C.Dim)) { append("ALL QUIET · ${sessions.size} SESSIONS") }
                        }
                    }
                    Text(
                        title, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.75.sp,
                        textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(bottom = 2.dp),
                    )
                }
                if (stale) {
                    item {
                        Row(
                            Modifier.width(182.dp).height(36.dp).dashedBorder(C.Pink, 13.dp)
                                .clickable { Store.pullAsync() }.padding(horizontal = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            GlyphImg(R.drawable.g_no_link, C.Pink, 12.dp)
                            Spacer(Modifier.width(7.dp))
                            Text(
                                "NO LINK · last sync " + if (st.syncedAt == 0L) "never" else fmtAge(now - st.syncedAt) + " ago",
                                color = C.Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                            )
                        }
                    }
                }
                items(sessions, key = { it.id }) { s ->
                    SessionRow(s, now, dim = stale, ambient = ambient) { open(s.id) }
                }
            }
        }
    }
}
