package ru.bytegate.chatcom.calldecline

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/**
 * «Отклонить» на системном экране, когда приложение убито: JS не запущен, и expo-callkit-telecom
 * отдаёт событие onCallEnded сюда (плагин, androidEventReceiver в app.json). Сервер кладёт в пуш
 * подписанную одноразовую ссылку отказа (metadata.decline_url) — она работает без сессии, поэтому
 * отказ уходит, не открывая приложение. Нет ссылки (старый сервер) — сервер сам отметит звонок
 * пропущенным по таймауту.
 */
class CallDeclineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.getStringExtra("eventName") != "onCallEnded") return
        val url = try {
            val session = JSONObject(intent.getStringExtra("payload") ?: return).getJSONObject("session")
            // только входящий, на который не ответили: положить трубку убитое приложение не может
            if (session.optString("origin") != "incoming" || session.has("connectedAt")) return
            session.optJSONObject("incomingCallEvent")?.optJSONObject("metadata")?.optString("decline_url").orEmpty()
        } catch (e: Exception) {
            Log.w(TAG, "Bad call event payload: ${e.message}")
            return
        }
        if (!url.startsWith("https://")) return
        val pending = goAsync()
        Thread {
            try {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                conn.doOutput = true
                conn.outputStream.close()
                Log.d(TAG, "Decline sent: ${conn.responseCode}")
                conn.disconnect()
            } catch (e: Exception) {
                Log.w(TAG, "Decline failed: ${e.message}")
            } finally {
                pending.finish()
            }
        }.start()
    }

    private companion object {
        const val TAG = "ChatComCallDecline"
    }
}
