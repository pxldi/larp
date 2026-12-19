package dev.atlasade.mobile.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import dev.atlasade.mobile.AtlasApp
import dev.atlasade.mobile.MainActivity
import dev.atlasade.mobile.R
import dev.atlasade.mobile.data.AlertKind
import dev.atlasade.mobile.data.SessionAlertEvent
import dev.atlasade.mobile.model.NodeStatus
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.combine

/**
 * Opt-in Foreground Service that holds lightweight Tailscale `/events` WebSockets so
 * permission prompts, questions, gates, and "Your turn" notifications arrive immediately
 * without any cloud push relay or Firebase dependency.
 */
class AtlasMonitorService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        val repo = (application as AtlasApp).mesh
        repo.start()

        val initial = buildStatusNotification(online = 0, total = repo.nodes.value.size, running = 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceCompat.startForeground(
                this,
                STATUS_NOTIFICATION_ID,
                initial,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
            )
        } else {
            startForeground(STATUS_NOTIFICATION_ID, initial)
        }

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        scope.launch {
            combine(repo.nodes, repo.sessions) { nodes, sessions ->
                Triple(
                    nodes.count { it.status == NodeStatus.ONLINE },
                    nodes.size,
                    sessions.count { it.session.running }
                )
            }.collect { (online, total, running) ->
                nm.notify(STATUS_NOTIFICATION_ID, buildStatusNotification(online, total, running))
            }
        }

        scope.launch {
            repo.alerts.collect { alert ->
                val prefs = repo.prefs.value
                val allowed = when (alert.kind) {
                    AlertKind.ATTENTION -> prefs.notifyAttention
                    AlertKind.WAITING -> prefs.notifyWaiting
                }
                if (allowed) postAlertNotification(nm, alert)
            }
        }

        return START_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun buildStatusNotification(online: Int, total: Int, running: Int): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val text = when {
            total == 0 -> "No Tailscale nodes paired yet"
            else -> "$online/$total nodes online · $running running"
        }
        return NotificationCompat.Builder(this, CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_stat_atlas)
            .setContentTitle("Atlas ADE")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openIntent)
            .build()
    }

    private fun postAlertNotification(nm: NotificationManager, alert: SessionAlertEvent) {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_SESSION_ID, alert.session.id)
        }
        val pi = PendingIntent.getActivity(
            this,
            alert.session.id.hashCode(),
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val title = "${alert.session.key ?: alert.session.name} · ${if (alert.kind == AlertKind.ATTENTION) "needs you" else "your turn"}"
        val subText = alert.nodeName
        val notification = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_atlas)
            .setContentTitle(title)
            .setContentText(alert.body)
            .setSubText(subText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pi)
            .build()
        nm.notify(alert.session.id.hashCode(), notification)
    }

    companion object {
        const val CHANNEL_STATUS = "atlas_mesh_status"
        const val CHANNEL_ALERTS = "atlas_session_alerts"
        private const val STATUS_NOTIFICATION_ID = 1001
        const val ACTION_STOP = "dev.atlasade.mobile.STOP_MONITOR"

        fun ensureChannels(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_STATUS, "Tailscale node connection", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Keeps live WebSocket connections to your Tailscale Atlas ADE nodes."
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ALERTS, "Session alerts", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Alerts when an agent needs permission, asks a question, or finishes its turn."
                }
            )
        }

        fun start(context: Context) {
            val intent = Intent(context, AtlasMonitorService::class.java)
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, AtlasMonitorService::class.java))
        }
    }
}
