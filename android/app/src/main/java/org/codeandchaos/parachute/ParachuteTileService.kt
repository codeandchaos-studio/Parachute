package org.codeandchaos.parachute

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

class ParachuteTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        val store = SettingsStore(this)
        store.visibleEnabled = !store.visibleEnabled
        refreshTile()
        if (store.visibleEnabled) {
            val open = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pending = PendingIntent.getActivity(
                    this,
                    0,
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                startActivityAndCollapse(pending)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(open)
            }
        }
    }

    private fun refreshTile() {
        val tile = qsTile ?: return
        val store = SettingsStore(this)
        tile.state = if (store.visibleEnabled) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = if (store.visibleEnabled) "Parachute On" else "Parachute Off"
        tile.updateTile()
    }
}
