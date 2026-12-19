package dev.agentwatch

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.agentwatch.cloud.Devices
import dev.agentwatch.cloud.Rtdb
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * Phone FCM receiver (technical-spec 5.2 `:phone`). With snapshot.notifier = "watch" (K12, what the
 * relay sends) the watch posts the notifications, so the phone only registers its token and nudges
 * an open session screen to re-fetch. Nothing runs between messages.
 */
class PhonePushService : FirebaseMessagingService() {
    @Suppress("OVERRIDE_DEPRECATION") // see Devices.token()
    override fun onNewToken(token: String) {
        scope.launch { Devices.register(applicationContext, Rtdb(), "phone", token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        pushes.value++
    }

    companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        /** Bumped on every push; PhoneSessionActivity re-fetches when it changes. */
        val pushes = MutableStateFlow(0)
    }
}
