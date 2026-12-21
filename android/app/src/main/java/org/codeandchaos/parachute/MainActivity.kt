package org.codeandchaos.parachute

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var store: SettingsStore
    private lateinit var engine: ParachuteEngine
    private lateinit var updater: UpdateManager

    private val pickFilesLauncher = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris?.forEach { uri -> engine.addUri(uri) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        store = SettingsStore(this)
        updater = UpdateManager(this, "1.0.0") { pushState() }
        engine = ParachuteEngine(
            this,
            store,
            onStateChanged = { pushState() },
            onClipboardReceived = { text ->
                runOnUiThread {
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("Parachute", text))
                }
            },
        )

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            addJavascriptInterface(JsBridge(), "ParachuteAndroid")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) { pushState() }
            }
        }
        setContentView(webView)
        webView.loadUrl("file:///android_asset/www/index.html")
        engine.start()
        handleShareIntent(intent)
        if (store.autoCheckUpdates) {
            webView.postDelayed({ updater.checkAsync(manual = false) }, 3000L)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent == null) return
        when (intent.action) {
            Intent.ACTION_SEND -> {
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                val uri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                if (uri != null) engine.addUri(uri) else if (!text.isNullOrBlank()) engine.addText(text)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val uris: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                uris?.forEach { engine.addUri(it) }
            }
        }
    }

    private fun pushState() {
        val snap = engine.buildSnapshot()
        snap.put("updateState", updater.toJson())
        val stateJson = JSONObject().apply {
            put("type", "state")
            put("payload", snap)
        }.toString()
        runOnUiThread {
            webView.evaluateJavascript("window.__parachuteReceive && window.__parachuteReceive(${JSONObject.quote(stateJson)});", null)
        }
    }

    override fun onDestroy() {
        engine.stop()
        super.onDestroy()
    }

    inner class JsBridge {
        @JavascriptInterface
        fun postMessage(raw: String) {
            runOnUiThread {
                try {
                    val obj = JSONObject(raw)
                    val action = obj.optString("action")
                    val payload = obj.optJSONObject("payload") ?: JSONObject()
                    when (action) {
                        "getState" -> pushState()
                        "scan" -> engine.scanNetwork()
                        "pickFiles", "pickFolder" -> pickFilesLauncher.launch(arrayOf("*/*"))
                        "sendLatestScreenshot" -> engine.queueLatestScreenshot()
                        "pasteClipboard" -> {
                            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            val text = cm.primaryClip?.getItemAt(0)?.coerceToText(this@MainActivity)?.toString()
                            if (!text.isNullOrBlank()) {
                                engine.addText(text)
                                engine.pushClipboard(text)
                            }
                        }
                        "addText" -> engine.addText(payload.optString("text"))
                        "removeStaged" -> engine.removeStaged(payload.optString("id"))
                        "clearStaged" -> engine.clearStaged()
                        "sendToPeer" -> engine.sendToPeer(
                            payload.optString("ip"),
                            payload.optInt("port", store.port),
                            payload.optString("protocol", store.protocol),
                        )
                        "addManualPeer" -> Thread {
                            engine.probePeer(
                                payload.optString("ip"),
                                payload.optInt("port", store.port),
                                payload.optString("protocol", store.protocol),
                            )
                        }.start()
                        "connectQrCode" -> engine.connectByQr(payload.optString("codeOrUrl"))
                        "rotateQr" -> engine.rotateQrToken()
                        "setQrShare" -> { store.webShareEnabled = payload.optBoolean("enabled"); engine.rotateQrToken() }
                        "respondIncoming" -> engine.respondIncoming(
                            payload.optString("sessionId"),
                            payload.optBoolean("accept", false),
                            payload.optString("pin", ""),
                        )
                        "pauseTransfer" -> engine.pauseTransfer()
                        "resumeTransfer" -> engine.resumeTransfer()
                        "cancelTransfer" -> engine.cancelTransfer(payload.optString("sessionId"))
                        "dismissTransfer" -> engine.dismissTransfer()
                        "toggleFavorite" -> payload.optJSONObject("peer")?.let { engine.toggleFavorite(it) }
                        "removeFavorite" -> engine.removeFavorite(payload.optString("id"))
                        "clearHistory" -> { store.clearHistory(); pushState() }
                        "checkUpdates" -> updater.checkAsync(payload.optBoolean("manual", true))
                        "installUpdate" -> updater.downloadAndInstall()
                        "dismissUpdate" -> updater.dismissPopup()
                        "copyText" -> {
                            val text = payload.optString("text")
                            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            cm.setPrimaryClip(ClipData.newPlainText("Parachute", text))
                            engine.pushClipboard(text)
                        }
                        "updateSettings" -> applySettings(payload)
                    }
                } catch (_: Exception) {}
            }
        }

        private fun applySettings(p: JSONObject) {
            var restart = false
            if (p.has("alias")) store.alias = p.optString("alias")
            if (p.has("avatar")) store.avatar = p.optString("avatar")
            if (p.has("quickSave")) store.quickSave = p.optString("quickSave")
            if (p.has("smartAutoSort")) store.smartAutoSort = p.optBoolean("smartAutoSort")
            if (p.has("requirePin")) store.requirePin = p.optBoolean("requirePin")
            if (p.has("pinCode")) store.pinCode = p.optString("pinCode")
            if (p.has("clipboardAutoSync")) store.clipboardAutoSync = p.optBoolean("clipboardAutoSync")
            if (p.has("autoCheckUpdates")) store.autoCheckUpdates = p.optBoolean("autoCheckUpdates")
            if (p.has("saveTextToHistory")) store.saveTextToHistory = p.optBoolean("saveTextToHistory")
            if (p.has("port")) {
                val next = p.optInt("port", store.port)
                if (next != store.port) { store.port = next; restart = true }
            }
            if (p.has("multicastAddress")) {
                val next = p.optString("multicastAddress", store.multicastAddress)
                if (next != store.multicastAddress) { store.multicastAddress = next; restart = true }
            }
            if (p.has("protocol")) {
                val next = p.optString("protocol", store.protocol)
                if (next != store.protocol) { store.protocol = next; restart = true }
            }
            if (restart) engine.start() else pushState()
        }
    }
}
