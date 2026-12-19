package dev.agentwatch

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.agentwatch.cloud.PushMsg
import kotlinx.coroutines.launch

/**
 * Debug builds only (src/debug). Not part of the push path.
 *  - SSE fallback:  am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.SSE --ez on true|false
 *  - Fake push:     am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.PUSH
 *                     --es t alert --es session_id <id> --es kind needs_input --es title T --es body B
 *    feeds the same handler as WatchPushService (without `snap`, so it pulls first), to exercise
 *    notifications and complication refresh on an emulator without FCM.
 */
class DebugReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        when (intent.action) {
            "dev.agentwatch.debug.SSE" -> Sync.setSse(ctx, intent.getBooleanExtra("on", false))
            "dev.agentwatch.debug.PUSH" -> {
                val data = listOf("t", "rev", "session_id", "kind", "title", "body", "ask_id")
                    .mapNotNull { k -> intent.getStringExtra(k)?.let { k to it } }.toMap()
                val pending = goAsync()
                Store.scope.launch {
                    try { WatchPushService.handle(ctx.applicationContext, PushMsg.of(data)) } finally { pending.finish() }
                }
            }
        }
    }
}
