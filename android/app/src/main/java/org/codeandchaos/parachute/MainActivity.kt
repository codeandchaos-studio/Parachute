package org.codeandchaos.parachute

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayInputStream

class MainActivity : AppCompatActivity() {
    companion object {
        private const val APP_HOST = "app.parachute.local"
        private const val APP_ORIGIN = "https://$APP_HOST"
    }

    private lateinit var webView: WebView
    private lateinit var store: SettingsStore
    private lateinit var engine: ParachuteEngine
    private lateinit var updater: UpdateManager
    @Volatile private var pageLoaded = false
    private var pendingCameraRequest: PermissionRequest? = null

    private val requestCameraLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val req = pendingCameraRequest
        pendingCameraRequest = null
        if (granted) req?.grant(req.resources) else req?.deny()
    }

    private val pickFilesLauncher = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris?.forEach { uri -> engine.addUri(uri) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val appVersion = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }

        store = SettingsStore(this)
        updater = UpdateManager(this, appVersion) { pushState() }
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
            setBackgroundColor(0xFFFAF8FF.toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.setSupportMultipleWindows(false)
            addJavascriptInterface(JsBridge(), "ParachuteAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(msg: ConsoleMessage): Boolean = true
                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    runOnUiThread {
                        val needsCam = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                        if (needsCam && ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                            pendingCameraRequest = request
                            requestCameraLauncher.launch(Manifest.permission.CAMERA)
                        } else {
                            request.grant(request.resources)
                        }
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (!APP_HOST.equals(uri.host, ignoreCase = true)) {
                        return super.shouldInterceptRequest(view, request)
                    }
                    val rawPath = uri.path ?: "/"
                    val relPath = rawPath.trimStart('/').ifEmpty { "index.html" }
                    if (relPath.contains("..")) {
                        return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    }
                    val assetPath = "www/$relPath"
                    return try {
                        val stream = assets.open(assetPath)
                        val mime = mimeTypeFor(relPath)
                        val headers = mapOf(
                            "Access-Control-Allow-Origin" to APP_ORIGIN,
                            "Cache-Control" to "no-cache",
                        )
                        WebResourceResponse(mime, "UTF-8", 200, "OK", headers, stream)
                    } catch (_: Exception) {
                        // SPA fallback to index.html for extension-less routes
                        if (!relPath.contains('.')) {
                            try {
                                WebResourceResponse(
                                    "text/html",
                                    "UTF-8",
                                    200,
                                    "OK",
                                    mapOf("Cache-Control" to "no-cache"),
                                    assets.open("www/index.html"),
                                )
                            } catch (_: Exception) {
                                WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                            }
                        } else {
                            WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                        }
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    pageLoaded = true
                    pushState()
                    view?.postDelayed({ pushState() }, 250L)
                }
            }
        }

        setContentView(webView)
        // Serve bundled assets over https://app.parachute.local so ES modules load cleanly with zero file:// CORS blocks
        webView.loadUrl("$APP_ORIGIN/index.html")
        engine.start()
        handleShareIntent(intent)
        if (store.autoCheckUpdates) {
            webView.postDelayed({ updater.checkAsync(manual = false) }, 3000L)
        }
    }

    private fun mimeTypeFor(path: String): String {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs", "cjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "svg" -> "image/svg+xml"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            else -> "application/octet-stream"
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
        if (!pageLoaded) return
        val snap = engine.buildSnapshot()
        snap.put("updateState", updater.toJson())
        val stateJson = JSONObject().apply {
            put("type", "state")
            put("payload", snap)
        }.toString()
        runOnUiThread {
            try {
                webView.evaluateJavascript("window.__parachuteReceive && window.__parachuteReceive(${JSONObject.quote(stateJson)});", null)
            } catch (_: Exception) {}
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
                        "getState" -> {
                            pageLoaded = true
                            pushState()
                        }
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
                        "openHistoryItem", "openHistoryFolder" -> {
                            try {
                                val open = Intent(Intent.ACTION_VIEW).apply {
                                    setDataAndType(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, "*/*")
                                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                                }
                                startActivity(open)
                            } catch (_: Exception) {
                                try {
                                    startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).apply {
                                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                                    })
                                } catch (_: Exception) {}
                            }
                        }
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
