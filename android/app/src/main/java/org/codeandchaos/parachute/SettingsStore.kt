package org.codeandchaos.parachute

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import kotlin.random.Random

class SettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("parachute_store", Context.MODE_PRIVATE)

    var alias: String
        get() = prefs.getString("alias", null) ?: generateAlias().also { alias = it }
        set(value) = prefs.edit().putString("alias", value).apply()

    var avatar: String
        get() = prefs.getString("avatar", "boy_01.png") ?: "boy_01.png"
        set(value) = prefs.edit().putString("avatar", value).apply()

    val deviceModel: String
        get() = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifEmpty { "Android Phone" }

    var port: Int
        get() = prefs.getInt("port", 53317)
        set(value) = prefs.edit().putInt("port", value).apply()

    var multicastAddress: String
        get() = prefs.getString("multicastAddress", "224.0.0.167") ?: "224.0.0.167"
        set(value) = prefs.edit().putString("multicastAddress", value).apply()

    var protocol: String
        get() = prefs.getString("protocol", "http") ?: "http"
        set(value) = prefs.edit().putString("protocol", value).apply()

    var quickSave: String
        get() = prefs.getString("quickSave", "off") ?: "off"
        set(value) = prefs.edit().putString("quickSave", value).apply()

    var smartAutoSort: Boolean
        get() = prefs.getBoolean("smartAutoSort", true)
        set(value) = prefs.edit().putBoolean("smartAutoSort", value).apply()

    var requirePin: Boolean
        get() = prefs.getBoolean("requirePin", false)
        set(value) = prefs.edit().putBoolean("requirePin", value).apply()

    var pinCode: String
        get() = prefs.getString("pinCode", "") ?: ""
        set(value) = prefs.edit().putString("pinCode", value).apply()

    var clipboardAutoSync: Boolean
        get() = prefs.getBoolean("clipboardAutoSync", false)
        set(value) = prefs.edit().putBoolean("clipboardAutoSync", value).apply()

    var autoCheckUpdates: Boolean
        get() = prefs.getBoolean("autoCheckUpdates", true)
        set(value) = prefs.edit().putBoolean("autoCheckUpdates", value).apply()

    var webShareEnabled: Boolean
        get() = prefs.getBoolean("webShareEnabled", true)
        set(value) = prefs.edit().putBoolean("webShareEnabled", value).apply()

    var visibleEnabled: Boolean
        get() = prefs.getBoolean("visibleEnabled", true)
        set(value) = prefs.edit().putBoolean("visibleEnabled", value).apply()

    var saveTextToHistory: Boolean
        get() = prefs.getBoolean("saveTextToHistory", true)
        set(value) = prefs.edit().putBoolean("saveTextToHistory", value).apply()

    var hasSeenWelcome: Boolean
        get() = prefs.getBoolean("hasSeenWelcome", false)
        set(value) = prefs.edit().putBoolean("hasSeenWelcome", value).apply()

    var downloadFolder: String
        get() = "Downloads/Parachute"
        set(_) {}

    fun getFavorites(): JSONArray {
        val raw = prefs.getString("favorites", "[]") ?: "[]"
        return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }

    fun saveFavorites(arr: JSONArray) {
        prefs.edit().putString("favorites", arr.toString()).apply()
    }

    fun getHistory(): JSONArray {
        val raw = prefs.getString("history", "[]") ?: "[]"
        return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }

    fun addHistory(entry: JSONObject) {
        val old = getHistory()
        val next = JSONArray()
        next.put(entry)
        val max = minOf(old.length(), 150)
        for (i in 0 until max) next.put(old.getJSONObject(i))
        prefs.edit().putString("history", next.toString()).apply()
    }

    fun clearHistory() {
        prefs.edit().putString("history", "[]").apply()
    }

    fun toJson(): JSONObject = JSONObject().apply {
        put("alias", alias)
        put("avatar", avatar)
        put("deviceModel", deviceModel)
        put("deviceType", "mobile")
        put("port", port)
        put("multicastAddress", multicastAddress)
        put("protocol", protocol)
        put("downloadFolder", downloadFolder)
        put("quickSave", quickSave)
        put("smartAutoSort", smartAutoSort)
        put("requirePin", requirePin)
        put("pinCode", pinCode)
        put("minimizeToTray", false)
        put("autoStart", false)
        put("contextMenuEnabled", false)
        put("clipboardAutoSync", clipboardAutoSync)
        put("autoCheckUpdates", autoCheckUpdates)
        put("webShareEnabled", webShareEnabled)
        put("saveTextToHistory", saveTextToHistory)
        put("hasSeenWelcome", hasSeenWelcome)
    }

    private fun generateAlias(): String {
        val adj = listOf("Velvet", "Quiet", "Swift", "Bright", "Amber", "Clear", "Silver", "Calm", "Crisp", "Royal")
        val noun = listOf("Violet", "Orchid", "Canopy", "Harbor", "Signal", "Beacon", "Breeze", "Lantern", "Glider", "Comet")
        return "${adj[Random.nextInt(adj.size)]} ${noun[Random.nextInt(noun.size)]}"
    }
}
