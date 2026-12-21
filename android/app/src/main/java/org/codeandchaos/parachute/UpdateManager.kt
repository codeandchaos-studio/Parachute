package org.codeandchaos.parachute

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

class UpdateManager(
    private val context: Context,
    private val currentVersion: String,
    private val onStateChanged: () -> Unit,
) {
    private val apiUrl = "https://api.github.com/repos/codeandchaos-studio/Parachute/releases/latest"
    private val executor = Executors.newSingleThreadExecutor()

    @Volatile private var checking = false
    @Volatile private var downloading = false
    @Volatile private var progress = 0
    @Volatile private var available = false
    @Volatile private var showPopup = false
    @Volatile private var latestVersion = ""
    @Volatile private var releaseNotes = ""
    @Volatile private var downloadSize = 0L
    @Volatile private var lastCheckedAt = 0L
    @Volatile private var statusMessage = "Ready to check for updates"
    @Volatile private var errorMessage: String? = null
    @Volatile private var apkUrl = ""
    @Volatile private var apkName = ""
    @Volatile private var checksumUrl = ""

    fun checkAsync(manual: Boolean) {
        if (checking || downloading) return
        checking = true
        errorMessage = null
        if (manual) statusMessage = "Checking GitHub Releases..."
        onStateChanged()

        executor.execute {
            try {
                val conn = (URL(apiUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "Parachute/$currentVersion (Android)")
                }
                val code = conn.responseCode
                lastCheckedAt = System.currentTimeMillis()
                if (code !in 200..299) {
                    if (manual) {
                        statusMessage = if (code == 404) "You are up to date (v$currentVersion)" else "Could not check (HTTP $code)"
                    }
                    conn.disconnect()
                    return@execute
                }

                val root = JSONObject(conn.inputStream.bufferedReader().readText())
                conn.disconnect()

                val tag = root.optString("tag_name").trimStart('v', 'V')
                val body = root.optString("body", "")
                val assets = root.optJSONArray("assets")

                if (!isNewerVersion(tag, currentVersion) || assets == null) {
                    available = false
                    showPopup = false
                    latestVersion = tag
                    statusMessage = "You are up to date (v$currentVersion)"
                    return@execute
                }

                var foundUrl = ""
                var foundName = ""
                var foundSize = 0L
                var foundSum = ""
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    val name = a.optString("name")
                    val url = a.optString("browser_download_url")
                    if (name.startsWith("Parachute-") && name.endsWith(".apk")) {
                        foundUrl = url
                        foundName = name
                        foundSize = a.optLong("size", 0L)
                    } else if (name.equals("SHA256SUMS.txt", ignoreCase = true)) {
                        foundSum = url
                    }
                }

                if (foundUrl.isEmpty()) {
                    if (manual) statusMessage = "Version $tag found, no APK attached yet."
                    return@execute
                }

                apkUrl = foundUrl
                apkName = foundName
                checksumUrl = foundSum
                latestVersion = tag
                releaseNotes = body.substringBefore("\n---").trim()
                downloadSize = foundSize
                available = true
                showPopup = true
                statusMessage = "Version $tag is ready to install."
            } catch (ex: Exception) {
                if (manual) {
                    errorMessage = ex.message ?: "Update check failed"
                    statusMessage = "Could not reach GitHub."
                }
            } finally {
                checking = false
                onStateChanged()
            }
        }
    }

    fun dismissPopup() {
        showPopup = false
        onStateChanged()
    }

    fun downloadAndInstall() {
        if (downloading || !available || apkUrl.isEmpty()) return
        downloading = true
        progress = 0
        errorMessage = null
        statusMessage = "Downloading Parachute v$latestVersion..."
        onStateChanged()

        executor.execute {
            try {
                val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
                val targetApk = File(updatesDir, apkName.ifEmpty { "Parachute-update.apk" })

                val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15_000
                    readTimeout = 120_000
                }
                val total = conn.contentLengthLong.takeIf { it > 0 } ?: downloadSize
                conn.inputStream.use { ins ->
                    FileOutputStream(targetApk).use { out ->
                        val buf = ByteArray(32768)
                        var readTotal = 0L
                        var lastPct = -1
                        while (true) {
                            val n = ins.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            readTotal += n
                            if (total > 0) {
                                val pct = minOf(100, (readTotal * 100 / total).toInt())
                                if (pct != lastPct) {
                                    lastPct = pct
                                    progress = pct
                                    onStateChanged()
                                }
                            }
                        }
                    }
                }
                conn.disconnect()

                if (checksumUrl.isNotEmpty()) {
                    statusMessage = "Verifying download checksum..."
                    onStateChanged()
                    val sums = URL(checksumUrl).readText()
                    val expected = sums.lines().firstOrNull { it.trim().endsWith(apkName, ignoreCase = true) }
                        ?.trim()?.split(Regex("\\s+"))?.firstOrNull()
                    if (!expected.isNullOrEmpty()) {
                        val digest = MessageDigest.getInstance("SHA-256")
                        targetApk.inputStream().use { ins ->
                            val buf = ByteArray(32768)
                            while (true) {
                                val n = ins.read(buf)
                                if (n <= 0) break
                                digest.update(buf, 0, n)
                            }
                        }
                        val actual = digest.digest().joinToString("") { "%02x".format(it) }
                        if (!actual.equals(expected, ignoreCase = true)) {
                            targetApk.delete()
                            throw IllegalStateException("Downloaded APK checksum mismatch.")
                        }
                    }
                }

                progress = 100
                statusMessage = "Opening installer..."
                onStateChanged()

                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", targetApk)
                val install = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION
                }
                context.startActivity(install)
            } catch (ex: Exception) {
                errorMessage = ex.message ?: "Update failed"
                statusMessage = "Update failed. Your current app and data are untouched."
            } finally {
                downloading = false
                onStateChanged()
            }
        }
    }

    fun toJson(): JSONObject = JSONObject().apply {
        put("checking", checking)
        put("downloading", downloading)
        put("progress", progress)
        put("available", available)
        put("showPopup", showPopup)
        put("latestVersion", latestVersion)
        put("releaseNotes", releaseNotes)
        put("downloadSizeBytes", downloadSize)
        put("lastCheckedAt", lastCheckedAt)
        put("statusMessage", statusMessage)
        if (errorMessage != null) put("error", errorMessage)
    }

    private fun isNewerVersion(candidate: String, current: String): Boolean {
        val c = parseParts(candidate) ?: return false
        val cur = parseParts(current) ?: return false
        for (i in 0 until 3) {
            if (c[i] != cur[i]) return c[i] > cur[i]
        }
        return false
    }

    private fun parseParts(v: String): IntArray? {
        val clean = v.trim().trimStart('v', 'V').substringBefore('-')
        val split = clean.split('.')
        if (split.isEmpty()) return null
        return try {
            IntArray(3) { idx -> split.getOrNull(idx)?.toInt() ?: 0 }
        } catch (_: Exception) { null }
    }
}
