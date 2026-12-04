package br.com.kpturi.recorder

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat

/**
 * After a reboot (or an app update) Android doesn't let an app reopen the
 * microphone on its own: if the user was logged in with the app active, a
 * notification asks for one tap to bring it back.
 */
class BootReceiver : BroadcastReceiver() {
    companion object {
        private const val PREFS = "kpturi_recorder"
        private const val KEY_KEEP_ALIVE = "keep_alive"
        private const val CHANNEL_ID = "kpturi_reactivate"
        private const val NOTIFICATION_ID = 4712

        fun setWanted(context: Context, wanted: Boolean) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_KEEP_ALIVE, wanted).apply()
        }

        fun clearReminder(context: Context) {
            context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val wanted = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_KEEP_ALIVE, false)
        if (!wanted) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Reativar KPTURI", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        val pending = PendingIntent.getActivity(context, 1, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("KPTURI parado")
            .setContentText("O celular reiniciou. Toque para o KPTURI voltar a ficar ativo.")
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        nm.notify(NOTIFICATION_ID, n)
    }
}
