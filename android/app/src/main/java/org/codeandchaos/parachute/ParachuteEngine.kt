package org.codeandchaos.parachute

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.provider.OpenableColumns
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.math.BigInteger
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Date
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

data class StagedFile(
    val id: String,
    val fileName: String,
    val size: Long,
    val fileType: String,
    val isText: Boolean,
    val preview: String? = null,
    val uri: Uri? = null,
)

class ParachuteEngine(
    private val context: Context,
    private val store: SettingsStore,
    private val appVersion: String,
    private val onStateChanged: () -> Unit,
    private val onClipboardReceived: (String) -> Unit,
) {
    companion object {
        private const val IO_BUFFER_BYTES = 256 * 1024
        private const val FREE_SPACE_RESERVE_BYTES = 64L * 1024 * 1024
        private const val PROGRESS_THROTTLE_MS = 150L
    }

    private class IncomingFileState(
        val partFile: File,
        val lock: Any = Any(),
        var maxWrittenEnd: Long = 0L,
        var published: Boolean = false,
        var textPreview: String? = null,
    )

    private class IncomingSession(
        val sessionId: String,
        val peer: JSONObject,
        val files: LinkedHashMap<String, JSONObject>,
        val tokens: HashMap<String, String>,
        val totalBytes: Long,
        val pin: String?,
    ) {
        val decision = CompletableFuture<Boolean>()
        val completed = HashSet<String>()
        val fileStates = ConcurrentHashMap<String, IncomingFileState>()
        @Volatile var bytesReceived: Long = 0
        @Volatile var lastUiPushMs: Long = 0
        @Volatile var cancelled: Boolean = false
    }

    private val stagingDir: File by lazy {
        File(context.cacheDir, "incoming").apply { mkdirs() }
    }

    private val executor = Executors.newCachedThreadPool()
    private val peers = ConcurrentHashMap<String, JSONObject>()
    private val staged = CopyOnWriteArrayList<StagedFile>()
    private val incomingSessions = ConcurrentHashMap<String, IncomingSession>()
    private val running = AtomicBoolean(false)
    private val scanning = AtomicBoolean(false)

    @Volatile private var serverSocket: ServerSocket? = null
    @Volatile private var multicastSocket: MulticastSocket? = null
    @Volatile private var multicastLock: WifiManager.MulticastLock? = null
    @Volatile private var serverError: String? = null
    @Volatile private var pendingIncoming: IncomingSession? = null
    @Volatile private var activeTransfer: JSONObject? = null
    @Volatile private var sendCancelled = false
    @Volatile private var paused = false
    @Volatile private var qrToken = ""
    @Volatile private var qrExpiresAt = 0L

    private val sslContext: SSLContext?
    val fingerprint: String

    init {
        val pair = createSslContext()
        sslContext = pair.first
        fingerprint = pair.second
        installTrustAll()
        cleanupOrphanedParts()
        rotateQrToken(notify = false)
    }

    private fun cleanupOrphanedParts() {
        try {
            stagingDir.listFiles()?.forEach { f ->
                if (f.isFile && f.name.endsWith(".part")) f.delete()
            }
        } catch (_: Exception) {}
    }

    private fun cleanupSessionParts(session: IncomingSession) {
        session.fileStates.values.forEach { st ->
            try { if (st.partFile.exists()) st.partFile.delete() } catch (_: Exception) {}
        }
        session.fileStates.clear()
    }

    private fun getAvailableStorageBytes(): Long {
        return try {
            val path = Environment.getExternalStorageDirectory()
            val stat = StatFs(path.absolutePath)
            stat.availableBytes
        } catch (_: Exception) {
            Long.MAX_VALUE
        }
    }

    private fun getActiveIpv4Interfaces(): List<Pair<NetworkInterface, Inet4Address>> {
        val result = ArrayList<Pair<NetworkInterface, Inet4Address>>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val ni = ifaces.nextElement()
                if (!ni.isUp || ni.isLoopback || ni.isVirtual) continue
                val addrs = ni.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (a is Inet4Address && !a.isLoopbackAddress && !a.isLinkLocalAddress) {
                        result.add(ni to a)
                    }
                }
            }
        } catch (_: Exception) {}
        return result
    }

    fun rotateQrToken(notify: Boolean = true) {
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val rng = SecureRandom()
        qrToken = buildString { repeat(8) { append(alphabet[rng.nextInt(alphabet.length)]) } }
        qrExpiresAt = System.currentTimeMillis() + 60_000L
        if (notify) onStateChanged()
    }

    private fun isValidQrToken(token: String): Boolean =
        store.webShareEnabled && token.isNotEmpty() && token.equals(qrToken, ignoreCase = true) && System.currentTimeMillis() <= qrExpiresAt

    fun start() {
        stop()
        running.set(true)
        serverError = null

        executor.execute {
            try {
                val ss: ServerSocket = if (store.protocol == "https" && sslContext != null) {
                    sslContext.serverSocketFactory.createServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress(store.port))
                    }
                } else {
                    ServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress(store.port))
                    }
                }
                serverSocket = ss
                onStateChanged()
                while (running.get()) {
                    val client = try { ss.accept() } catch (_: Exception) { break }
                    executor.execute { handleClient(client) }
                }
            } catch (ex: Exception) {
                serverError = "Port ${store.port} unavailable: ${ex.message}"
                onStateChanged()
            }
        }

        executor.execute { startMulticastListener() }
        executor.execute { scanNetwork() }
        executor.execute {
            while (running.get()) {
                try {
                    Thread.sleep(6000)
                    if (running.get()) sendMulticastBurst(1)
                } catch (_: Exception) { break }
            }
        }
    }

    fun stop() {
        running.set(false)
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        try { multicastSocket?.close() } catch (_: Exception) {}
        multicastSocket = null
        try { multicastLock?.release() } catch (_: Exception) {}
        multicastLock = null
    }

    private fun startMulticastListener() {
        try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            multicastLock = wm.createMulticastLock("parachute_mcast").apply {
                setReferenceCounted(false)
                acquire()
            }
            val group = InetAddress.getByName(store.multicastAddress)
            val ms = MulticastSocket(store.port).apply {
                reuseAddress = true
            }
            val groupSock = InetSocketAddress(group, store.port)
            val ifaces = getActiveIpv4Interfaces()
            var joinedAny = false
            for ((ni, _) in ifaces) {
                try {
                    ms.joinGroup(groupSock, ni)
                    joinedAny = true
                } catch (_: Exception) {}
            }
            if (!joinedAny) {
                @Suppress("DEPRECATION")
                ms.joinGroup(group)
            }
            multicastSocket = ms
            val buf = ByteArray(8192)
            while (running.get()) {
                val pkt = DatagramPacket(buf, buf.size)
                ms.receive(pkt)
                val obj = try { JSONObject(String(pkt.data, pkt.offset, pkt.length, Charsets.UTF_8)) } catch (_: Exception) { continue }
                val ip = pkt.address.hostAddress ?: continue
                val peer = upsertPeer(obj, ip)
                if (peer != null && obj.optBoolean("announce", false)) {
                    executor.execute { replyRegister(peer) }
                }
            }
        } catch (_: Exception) {}
    }

    private fun sendMulticastBurst(bursts: Int) {
        try {
            val payload = buildRegisterJson(announce = true).toString().toByteArray(Charsets.UTF_8)
            val group = InetAddress.getByName(store.multicastAddress)
            val ifaces = getActiveIpv4Interfaces()
            repeat(bursts) { idx ->
                if (ifaces.isEmpty()) {
                    try {
                        DatagramSocket().use { sock ->
                            sock.send(DatagramPacket(payload, payload.size, group, store.port))
                        }
                    } catch (_: Exception) {}
                } else {
                    for ((ni, _) in ifaces) {
                        try {
                            MulticastSocket().use { ms ->
                                ms.networkInterface = ni
                                ms.timeToLive = 4
                                ms.send(DatagramPacket(payload, payload.size, group, store.port))
                            }
                        } catch (_: Exception) {}
                    }
                }
                if (idx + 1 < bursts) Thread.sleep(70)
            }
        } catch (_: Exception) {}
    }

    private fun isTcpPortOpen(ip: String, port: Int, timeoutMs: Int): Boolean {
        return try {
            Socket().use { s ->
                s.connect(InetSocketAddress(ip, port), timeoutMs)
                true
            }
        } catch (_: Exception) { false }
    }

    fun scanNetwork() {
        if (!scanning.compareAndSet(false, true)) return
        onStateChanged()
        executor.execute {
            try {
                // Fast 3-burst multicast finds nearby Parachute devices quickly
                sendMulticastBurst(3)

                val favs = store.getFavorites()
                for (i in 0 until favs.length()) {
                    val f = favs.getJSONObject(i)
                    executor.execute {
                        probePeer(f.optString("ip"), f.optInt("port", store.port), f.optString("protocol", store.protocol), 900)
                    }
                }

                // Fast TCP pre-check sweep across /24 (48 threads, 220ms timeout)
                val localIp = getLocalIp()
                val parts = localIp.split(".")
                if (parts.size == 4 && localIp != "127.0.0.1") {
                    val pool = Executors.newFixedThreadPool(48)
                    val prefix = "${parts[0]}.${parts[1]}.${parts[2]}"
                    for (host in 1..254) {
                        val candidate = "$prefix.$host"
                        if (candidate == localIp) continue
                        pool.execute {
                            if (isTcpPortOpen(candidate, store.port, 220)) {
                                probePeer(candidate, store.port, store.protocol, 900)
                            }
                        }
                    }
                    pool.shutdown()
                    while (!pool.isTerminated && running.get()) Thread.sleep(60)
                }
            } catch (_: Exception) {
            } finally {
                scanning.set(false)
                onStateChanged()
            }
        }
    }

    private fun replyRegister(peer: JSONObject) {
        try {
            val url = URL("${peer.optString("protocol", "http")}://${peer.optString("ip")}:${peer.optInt("port", 53317)}/api/parachute/v2/register")
            val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 1500
                readTimeout = 1500
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.use { it.write(buildRegisterJson(false).toString().toByteArray(Charsets.UTF_8)) }
            conn.responseCode
            conn.disconnect()
        } catch (_: Exception) {}
    }

    fun probePeer(ip: String, port: Int, protocol: String, timeoutMs: Int = 1800) {
        val protos = if (protocol == "https") listOf("https", "http") else listOf("http", "https")
        for (p in protos) {
            try {
                val url = URL("$p://$ip:$port/api/parachute/v2/register")
                val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = timeoutMs
                    readTimeout = timeoutMs
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                conn.outputStream.use { it.write(buildRegisterJson(false).toString().toByteArray(Charsets.UTF_8)) }
                if (conn.responseCode in 200..299) {
                    upsertPeer(JSONObject(conn.inputStream.bufferedReader().readText()), ip)
                    conn.disconnect()
                    return
                }
                conn.disconnect()
            } catch (_: Exception) {}
        }
    }

    fun connectByQr(rawUrl: String) {
        executor.execute {
            try {
                val u = URL(rawUrl.trim())
                val port = if (u.port > 0) u.port else store.port
                probePeer(u.host, port, if (u.protocol == "https") "https" else "http")
            } catch (_: Exception) {}
        }
    }

    fun pushClipboard(text: String) {
        if (!store.clipboardAutoSync || text.isBlank()) return
        executor.execute {
            val favs = store.getFavorites()
            for (i in 0 until favs.length()) {
                val f = favs.getJSONObject(i)
                try {
                    val url = URL("${f.optString("protocol", "http")}://${f.optString("ip")}:${f.optInt("port", store.port)}/api/parachute/v2/clipboard")
                    val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 2000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json")
                    }
                    val body = JSONObject().apply { put("alias", store.alias); put("text", text) }
                    conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                    conn.responseCode
                    conn.disconnect()
                } catch (_: Exception) {}
            }
        }
    }

    private fun upsertPeer(obj: JSONObject, ip: String): JSONObject? {
        val fp = obj.optString("fingerprint", "")
        if (fp.isNotEmpty() && fp == fingerprint) return null
        if (ip.isBlank()) return null

        val port = obj.optInt("port", 53317)
        val id = fp.ifEmpty { "$ip:$port" }
        val peer = JSONObject().apply {
            put("id", id)
            put("alias", obj.optString("alias", ip))
            put("avatar", obj.optString("avatar", "boy_01.png"))
            put("version", obj.optString("version", "2.0"))
            put("deviceModel", obj.optString("deviceModel", ""))
            put("deviceType", obj.optString("deviceType", "desktop"))
            put("fingerprint", fp)
            put("ip", ip)
            put("port", port)
            put("protocol", obj.optString("protocol", "http"))
            put("download", obj.optBoolean("download", false))
            put("lastSeen", System.currentTimeMillis())
            put("favorite", isFavorite(fp, ip, port))
            put("directHotspot", isHotspotIp(ip))
        }
        peers[id] = peer
        onStateChanged()
        return peer
    }

    private fun isFavorite(fp: String, ip: String, port: Int): Boolean {
        val favs = store.getFavorites()
        for (i in 0 until favs.length()) {
            val f = favs.getJSONObject(i)
            if (fp.isNotEmpty() && f.optString("fingerprint") == fp) return true
            if (f.optString("ip") == ip && f.optInt("port") == port) return true
        }
        return false
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            s.soTimeout = 60_000
            val input = BufferedInputStream(s.getInputStream())
            val output = BufferedOutputStream(s.getOutputStream())
            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val fullTarget = parts[1]
            val qIdx = fullTarget.indexOf('?')
            val path = if (qIdx >= 0) fullTarget.substring(0, qIdx) else fullTarget
            val query = parseQuery(if (qIdx >= 0) fullTarget.substring(qIdx + 1) else "")

            val headers = HashMap<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
            }
            val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L
            val remoteIp = s.inetAddress.hostAddress ?: ""

            when {
                method == "GET" && path == "/api/parachute/v2/info" -> sendJson(output, 200, buildRegisterJson(false))
                method == "POST" && path == "/api/parachute/v2/register" -> {
                    try { upsertPeer(JSONObject(readBodyBytes(input, contentLength).toString(Charsets.UTF_8)), remoteIp) } catch (_: Exception) {}
                    sendJson(output, 200, buildRegisterJson(false))
                }
                method == "POST" && path == "/api/parachute/v2/clipboard" -> {
                    try {
                        val obj = JSONObject(readBodyBytes(input, contentLength).toString(Charsets.UTF_8))
                        val t = obj.optString("text")
                        if (t.isNotEmpty() && store.clipboardAutoSync) onClipboardReceived(t)
                    } catch (_: Exception) {}
                    sendText(output, 200, "OK", "text/plain")
                }
                method == "POST" && path == "/api/parachute/v2/prepare-upload" -> handlePrepareUpload(input, contentLength, remoteIp, output)
                method == "POST" && path == "/api/parachute/v2/upload" -> handleUpload(input, contentLength, query, output)
                method == "POST" && path == "/api/parachute/v2/cancel" -> {
                    incomingSessions.remove(query["sessionId"] ?: "")?.let {
                        it.cancelled = true
                        it.decision.complete(false)
                        cleanupSessionParts(it)
                    }
                    activeTransfer?.put("status", "cancelled")
                    onStateChanged()
                    sendText(output, 200, "OK", "text/plain")
                }
                method == "POST" && path == "/api/parachute/v2/prepare-download" -> handlePrepareDownload(query, output)
                method == "GET" && path == "/api/parachute/v2/download" -> handleDownload(query, output)
                method == "GET" && path.startsWith("/q/") -> {
                    val tok = path.removePrefix("/q/").substringBefore("/")
                    if (!isValidQrToken(tok)) {
                        sendText(output, 410, "<h3>This QR code has expired. Scan the latest code inside Parachute.</h3>", "text/html; charset=utf-8")
                    } else {
                        sendText(output, 200, buildQrHtml(tok), "text/html; charset=utf-8")
                    }
                }
                else -> sendText(output, 404, "Not Found", "text/plain")
            }
        }
    }

    private fun handlePrepareUpload(input: InputStream, contentLength: Long, remoteIp: String, output: OutputStream) {
        val body = try { JSONObject(readBodyBytes(input, contentLength).toString(Charsets.UTF_8)) } catch (_: Exception) {
            sendText(output, 400, "Invalid JSON", "text/plain"); return
        }
        val info = body.optJSONObject("info") ?: JSONObject()
        val filesObj = body.optJSONObject("files") ?: run { sendText(output, 400, "Missing files", "text/plain"); return }

        val peer = JSONObject().apply {
            val fp = info.optString("fingerprint", "")
            val port = info.optInt("port", 53317)
            put("id", fp.ifEmpty { "$remoteIp:$port" })
            put("alias", info.optString("alias", remoteIp))
            put("avatar", info.optString("avatar", "boy_01.png"))
            put("version", info.optString("version", "2.0"))
            put("deviceModel", info.optString("deviceModel", ""))
            put("deviceType", info.optString("deviceType", "desktop"))
            put("fingerprint", fp)
            put("ip", remoteIp)
            put("port", port)
            put("protocol", info.optString("protocol", "http"))
            put("lastSeen", System.currentTimeMillis())
        }

        val files = LinkedHashMap<String, JSONObject>()
        val tokens = HashMap<String, String>()
        var total = 0L
        val keys = filesObj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val f = filesObj.getJSONObject(key)
            val id = f.optString("id", key)
            files[id] = f
            tokens[id] = UUID.randomUUID().toString()
            total += f.optLong("size", 0)
        }

        val freeBytes = getAvailableStorageBytes()
        if (total > 0 && freeBytes != Long.MAX_VALUE && total + FREE_SPACE_RESERVE_BYTES > freeBytes) {
            sendText(output, 507, "Not enough free storage on this phone", "text/plain")
            return
        }

        val sid = UUID.randomUUID().toString()
        val session = IncomingSession(sid, peer, files, tokens, total, if (store.requirePin) store.pinCode else null)
        incomingSessions[sid] = session

        val auto = store.quickSave == "all" || (store.quickSave == "favorites" && isFavorite(peer.optString("fingerprint"), remoteIp, peer.optInt("port")))
        if (auto && !store.requirePin) {
            beginReceiveUi(session)
            session.decision.complete(true)
        } else {
            pendingIncoming = session
            onStateChanged()
        }

        val accepted = try { session.decision.get() } catch (_: Exception) { false }
        pendingIncoming = null
        if (!accepted) {
            incomingSessions.remove(sid)
            store.addHistory(JSONObject().apply {
                put("id", sid)
                put("direction", "receive")
                put("peerAlias", peer.optString("alias"))
                put("peerAvatar", peer.optString("avatar", "boy_01.png"))
                put("peerIp", remoteIp)
                put("fileNames", JSONArray(files.values.map { it.optString("fileName") }))
                put("totalBytes", total)
                put("status", "declined")
                put("timestamp", System.currentTimeMillis())
            })
            onStateChanged()
            sendText(output, 403, "Declined", "text/plain")
            return
        }
        sendJson(output, 200, JSONObject().apply { put("sessionId", sid); put("files", JSONObject(tokens as Map<*, *>)) })
    }

    private fun beginReceiveUi(session: IncomingSession) {
        val list = JSONArray()
        for (f in session.files.values) {
            list.put(JSONObject().apply {
                put("id", f.optString("id"))
                put("fileName", f.optString("fileName"))
                put("size", f.optLong("size"))
                put("transferred", 0)
                put("status", "pending")
            })
        }
        activeTransfer = JSONObject().apply {
            put("sessionId", session.sessionId)
            put("direction", "receive")
            put("peerAlias", session.peer.optString("alias"))
            put("peerAvatar", session.peer.optString("avatar", "boy_01.png"))
            put("peerIp", session.peer.optString("ip"))
            put("status", "active")
            put("totalBytes", session.totalBytes)
            put("transferredBytes", 0)
            put("speedBytesPerSec", 0)
            put("resumable", true)
            put("files", list)
            put("savedFolder", store.downloadFolder)
        }
        onStateChanged()
    }

    fun respondIncoming(sessionId: String, accept: Boolean, pin: String?) {
        val session = incomingSessions[sessionId] ?: return
        if (accept && !session.pin.isNullOrEmpty() && pin != session.pin) return
        if (accept) beginReceiveUi(session)
        session.decision.complete(accept)
        onStateChanged()
    }

    private fun handleUpload(input: InputStream, contentLength: Long, query: Map<String, String>, output: OutputStream) {
        val sid = query["sessionId"] ?: ""
        val fileId = query["fileId"] ?: ""
        val token = query["token"] ?: ""
        val expectedHash = query["sha256"] ?: ""
        val offset = query["offset"]?.toLongOrNull() ?: 0L
        if (offset < 0) { sendText(output, 400, "Invalid offset", "text/plain"); return }

        val session = incomingSessions[sid] ?: run { sendText(output, 403, "No session", "text/plain"); return }
        if (session.tokens[fileId] != token) { sendText(output, 403, "Bad token", "text/plain"); return }
        if (session.cancelled) { sendText(output, 499, "Cancelled", "text/plain"); return }
        val meta = session.files[fileId] ?: run { sendText(output, 404, "No file", "text/plain"); return }
        val fileName = sanitizeFileName(meta.optString("fileName", "received-file"))
        val mime = meta.optString("fileType", "application/octet-stream")
        val totalSize = meta.optLong("size", contentLength)
        val lastModifiedMs = meta.optLong("lastModifiedMs", 0L)

        // Strict size guard so a transfer can never write more bytes than announced
        if (totalSize > 0 && contentLength > 0 && offset + contentLength > totalSize) {
            sendText(output, 400, "More data than announced", "text/plain")
            return
        }

        val safeSid = sid.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        val safeFid = fileId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        val fileState = session.fileStates.getOrPut(fileId) {
            IncomingFileState(File(stagingDir, "$safeSid-$safeFid.part"))
        }

        try {
            var writtenThisReq = 0L
            var shouldPublish = false
            val md = if (expectedHash.isNotEmpty()) MessageDigest.getInstance("SHA-256") else null

            // Write directly into ONE persistent .part file at the exact offset (never inserts duplicate MediaStore rows).
            // For chunked uploads with sha256, buffer into a bounded temp chunk only to verify before seeking/writing.
            synchronized(fileState.lock) {
                if (fileState.published) {
                    sendText(output, 200, "OK", "text/plain")
                    return
                }
                if (expectedHash.isNotEmpty()) {
                    // Single chunk (typically 2 MB) verified before touching the .part file
                    val chunkBytes = readBodyBytes(input, contentLength)
                    val actual = md!!.digest(chunkBytes).joinToString("") { "%02X".format(it) }
                    if (!actual.equals(expectedHash, ignoreCase = true)) {
                        sendText(output, 422, "Chunk hash mismatch", "text/plain")
                        return
                    }
                    RandomAccessFile(fileState.partFile, "rw").use { raf ->
                        raf.seek(offset)
                        raf.write(chunkBytes)
                    }
                    writtenThisReq = chunkBytes.size.toLong()
                    if (mime.startsWith("text/") && totalSize < 65536 && offset == 0L) {
                        fileState.textPreview = String(chunkBytes, Charsets.UTF_8)
                    }
                } else {
                    // Single-stream upload: stream straight from socket -> disk with 256 KB buffer (zero RAM spikes!)
                    RandomAccessFile(fileState.partFile, "rw").use { raf ->
                        raf.seek(offset)
                        val buf = ByteArray(IO_BUFFER_BYTES)
                        var remaining = if (contentLength > 0) contentLength else Long.MAX_VALUE
                        val textCapture = if (mime.startsWith("text/") && totalSize < 65536 && offset == 0L) ByteArrayOutputStream() else null
                        while (remaining > 0) {
                            if (session.cancelled) throw IllegalStateException("Cancelled")
                            val toRead = minOf(buf.size.toLong(), remaining).toInt()
                            val n = input.read(buf, 0, toRead)
                            if (n <= 0) break
                            raf.write(buf, 0, n)
                            textCapture?.write(buf, 0, n)
                            writtenThisReq += n
                            if (contentLength > 0) remaining -= n
                        }
                        if (textCapture != null && textCapture.size() > 0) {
                            fileState.textPreview = textCapture.toString("UTF-8")
                        }
                    }
                }

                // Update contiguous progress without double-counting retried chunks
                val newEnd = offset + writtenThisReq
                if (newEnd > fileState.maxWrittenEnd) {
                    val delta = newEnd - fileState.maxWrittenEnd
                    fileState.maxWrittenEnd = newEnd
                    session.bytesReceived += delta
                }

                val isComplete = if (expectedHash.isEmpty()) true else (fileState.maxWrittenEnd >= totalSize)
                if (isComplete) {
                    fileState.published = true
                    shouldPublish = true
                }
            }

            if (shouldPublish) {
                val relFolder = resolveReceiveFolder(fileName, mime)
                val category = resolveSortCategory(fileName, mime)
                val savedUri = publishStagedFile(fileState.partFile, fileName, mime, relFolder, lastModifiedMs)
                try { fileState.partFile.delete() } catch (_: Exception) {}

                val preview = meta.optString("preview", "").ifEmpty { fileState.textPreview ?: "" }.takeIf { it.isNotEmpty() }
                synchronized(session.completed) {
                    session.completed.add(fileId)
                    val batchIdx = session.completed.size
                    store.addHistory(JSONObject().apply {
                        put("id", "$sid-$fileId")
                        put("direction", "receive")
                        put("peerAlias", session.peer.optString("alias"))
                        put("peerAvatar", session.peer.optString("avatar", "boy_01.png"))
                        put("peerIp", session.peer.optString("ip"))
                        put("fileNames", JSONArray().put(fileName))
                        put("totalBytes", if (totalSize > 0) totalSize else fileState.maxWrittenEnd)
                        put("status", "done")
                        put("timestamp", System.currentTimeMillis())
                        put("savedPath", "$relFolder/$fileName")
                        put("savedFolder", relFolder)
                        if (savedUri != null) put("savedUri", savedUri)
                        put("category", category)
                        put("fileType", mime)
                        if (session.files.size > 1) put("batchLabel", "$batchIdx of ${session.files.size}")
                        if (store.saveTextToHistory && preview != null) put("textPreview", preview)
                    })
                }
            }

            val now = System.currentTimeMillis()
            val allDone = synchronized(session.completed) { session.completed.size == session.files.size }
            activeTransfer?.put("transferredBytes", session.bytesReceived)
            if (allDone) {
                activeTransfer?.put("status", "done")
                cleanupSessionParts(session)
                incomingSessions.remove(sid)
                onStateChanged()
            } else if (shouldPublish || now - session.lastUiPushMs >= PROGRESS_THROTTLE_MS) {
                session.lastUiPushMs = now
                onStateChanged()
            }
            sendText(output, 200, "OK", "text/plain")
        } catch (ex: Exception) {
            try { if (fileState.partFile.exists()) fileState.partFile.delete() } catch (_: Exception) {}
            activeTransfer?.put("status", if (session.cancelled) "cancelled" else "error")
            if (!session.cancelled) activeTransfer?.put("error", ex.message ?: "Upload failed")
            onStateChanged()
            sendText(output, if (session.cancelled) 499 else 500, ex.message ?: "Error", "text/plain")
        }
    }

    private fun resolveSortCategory(fileName: String, mime: String): String {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "exe", "msi", "msix", "apk", "apks", "xapk", "ipa", "dmg", "pkg", "deb" -> "Programs"
            "zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz", "iso" -> "Compressed"
            "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "rtf", "csv", "tsv", "epub", "url", "webloc", "html", "htm" -> "Documents"
            "mp3", "flac", "wav", "aac", "m4a", "opus", "wma", "ogg", "amr" -> "Music"
            "mp4", "mov", "mkv", "avi", "webm", "m4v", "flv", "wmv", "3gp" -> "Video"
            "jpg", "jpeg", "png", "gif", "bmp", "webp", "heic", "heif", "avif", "tiff", "tif", "svg", "dng" -> "Pictures"
            else -> when {
                mime.startsWith("image/") -> "Pictures"
                mime.startsWith("video/") -> "Video"
                mime.startsWith("audio/") -> "Music"
                mime == "application/pdf" || mime.startsWith("text/") -> "Documents"
                mime == "application/vnd.android.package-archive" -> "Programs"
                else -> "Others"
            }
        }
    }

    private fun resolveReceiveFolder(fileName: String, mime: String): String {
        if (!store.smartAutoSort) return "${Environment.DIRECTORY_DOWNLOADS}/Parachute"
        return when (resolveSortCategory(fileName, mime)) {
            "Pictures" -> "${Environment.DIRECTORY_PICTURES}/Parachute"
            "Video" -> "${Environment.DIRECTORY_MOVIES}/Parachute"
            "Music" -> "${Environment.DIRECTORY_MUSIC}/Parachute"
            "Documents" -> "${Environment.DIRECTORY_DOCUMENTS}/Parachute"
            "Programs" -> "${Environment.DIRECTORY_DOWNLOADS}/Parachute/Programs"
            "Compressed" -> "${Environment.DIRECTORY_DOWNLOADS}/Parachute/Compressed"
            else -> "${Environment.DIRECTORY_DOWNLOADS}/Parachute"
        }
    }

    /**
     * Publishes a completed staged .part file into MediaStore ONCE using IS_PENDING = 1 -> 0
     * so APKs, videos, and large files always arrive as ONE intact, unsplit file.
     */
    private fun publishStagedFile(
        partFile: File,
        fileName: String,
        mime: String,
        targetRel: String,
        lastModifiedMs: Long,
    ): String? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val collection = when {
                targetRel.startsWith(Environment.DIRECTORY_PICTURES) -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                targetRel.startsWith(Environment.DIRECTORY_MOVIES) -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                targetRel.startsWith(Environment.DIRECTORY_MUSIC) -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI
            }
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, targetRel)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
                if (lastModifiedMs > 315_532_800_000L && lastModifiedMs < System.currentTimeMillis() + 172_800_000L) {
                    put(MediaStore.MediaColumns.DATE_MODIFIED, lastModifiedMs / 1000L)
                }
            }
            val uri = resolver.insert(collection, values)
                ?: throw IllegalStateException("Could not create destination file")
            try {
                resolver.openOutputStream(uri)?.use { os ->
                    FileInputStream(partFile).use { fis ->
                        val buf = ByteArray(IO_BUFFER_BYTES)
                        while (true) {
                            val n = fis.read(buf)
                            if (n <= 0) break
                            os.write(buf, 0, n)
                        }
                        os.flush()
                    }
                } ?: throw IllegalStateException("Could not open destination stream")

                val doneValues = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                resolver.update(uri, doneValues, null, null)
                return uri.toString()
            } catch (ex: Exception) {
                try { resolver.delete(uri, null, null) } catch (_: Exception) {}
                throw ex
            }
        } else {
            val baseDir = when {
                targetRel.startsWith(Environment.DIRECTORY_PICTURES) -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
                targetRel.startsWith(Environment.DIRECTORY_MOVIES) -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
                targetRel.startsWith(Environment.DIRECTORY_MUSIC) -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
                targetRel.startsWith(Environment.DIRECTORY_DOCUMENTS) -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
                else -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            }
            val sub = targetRel.substringAfter('/', "Parachute")
            val dir = File(baseDir, sub).apply { mkdirs() }
            val dest = uniqueLegacyFile(dir, fileName)
            FileInputStream(partFile).use { fis ->
                FileOutputStream(dest).use { fos ->
                    val buf = ByteArray(IO_BUFFER_BYTES)
                    while (true) {
                        val n = fis.read(buf)
                        if (n <= 0) break
                        fos.write(buf, 0, n)
                    }
                    fos.flush()
                }
            }
            if (lastModifiedMs > 315_532_800_000L && lastModifiedMs < System.currentTimeMillis() + 172_800_000L) {
                try { dest.setLastModified(lastModifiedMs) } catch (_: Exception) {}
            }
            return Uri.fromFile(dest).toString()
        }
    }

    private fun uniqueLegacyFile(dir: File, fileName: String): File {
        val candidate = File(dir, fileName)
        if (!candidate.exists()) return candidate
        val dot = fileName.lastIndexOf('.')
        val base = if (dot > 0) fileName.substring(0, dot) else fileName
        val ext = if (dot > 0) fileName.substring(dot) else ""
        for (i in 1..9999) {
            val next = File(dir, "$base ($i)$ext")
            if (!next.exists()) return next
        }
        return File(dir, "$base-${UUID.randomUUID().toString().take(8)}$ext")
    }

    private fun handlePrepareDownload(query: Map<String, String>, output: OutputStream) {
        val tok = query["token"] ?: ""
        if (!isValidQrToken(tok)) { sendText(output, 410, "Expired", "text/plain"); return }
        val files = JSONObject()
        for (item in staged) {
            files.put(item.id, JSONObject().apply {
                put("id", item.id); put("fileName", item.fileName); put("size", item.size); put("fileType", item.fileType)
            })
        }
        sendJson(output, 200, JSONObject().apply { put("info", buildRegisterJson(false)); put("sessionId", tok); put("files", files) })
    }

    private fun handleDownload(query: Map<String, String>, output: OutputStream) {
        val tok = query["token"] ?: ""
        if (!isValidQrToken(tok)) { sendText(output, 410, "Expired", "text/plain"); return }
        val item = staged.firstOrNull { it.id == query["fileId"] } ?: run { sendText(output, 404, "Missing", "text/plain"); return }
        if (item.isText) {
            val b = (item.preview ?: "").toByteArray(Charsets.UTF_8)
            output.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${b.size}\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
            output.write(b); output.flush(); return
        }
        val uri = item.uri ?: run { sendText(output, 404, "Missing", "text/plain"); return }
        output.write("HTTP/1.1 200 OK\r\nContent-Type: ${item.fileType}\r\nContent-Length: ${item.size}\r\nContent-Disposition: attachment; filename=\"${item.fileName}\"\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
        context.contentResolver.openInputStream(uri)?.use { it.copyTo(output, 65536) }
        output.flush()
    }

    fun sendToPeer(ip: String, port: Int, protocol: String) {
        val items = staged.toList()
        if (items.isEmpty()) return
        sendCancelled = false; paused = false
        val total = items.sumOf { it.size }
        val peer = peers.values.firstOrNull { it.optString("ip") == ip }
        val peerAlias = peer?.optString("alias") ?: ip
        val peerAvatar = peer?.optString("avatar", "boy_01.png") ?: "boy_01.png"

        val filesArr = JSONArray()
        for (item in items) {
            filesArr.put(JSONObject().apply {
                put("id", item.id); put("fileName", item.fileName); put("size", item.size); put("transferred", 0); put("status", "pending")
            })
        }
        activeTransfer = JSONObject().apply {
            put("sessionId", UUID.randomUUID().toString())
            put("direction", "send")
            put("peerAlias", peerAlias)
            put("peerAvatar", peerAvatar)
            put("peerIp", ip)
            put("status", "waiting")
            put("totalBytes", total)
            put("transferredBytes", 0)
            put("speedBytesPerSec", 0)
            put("resumable", true)
            put("files", filesArr)
        }
        onStateChanged()

        executor.execute {
            try {
                val filesObj = JSONObject()
                for (item in items) {
                    filesObj.put(item.id, JSONObject().apply {
                        put("id", item.id); put("fileName", item.fileName); put("size", item.size); put("fileType", item.fileType)
                        if (item.isText) put("preview", item.preview ?: "")
                    })
                }
                val prepUrl = URL("$protocol://$ip:$port/api/parachute/v2/prepare-upload")
                val conn = (prepUrl.openConnection() as java.net.HttpURLConnection).apply {
                    requestMethod = "POST"; connectTimeout = 10_000; readTimeout = 120_000; doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                conn.outputStream.use {
                    it.write(JSONObject().apply { put("info", buildRegisterJson(false)); put("files", filesObj) }.toString().toByteArray(Charsets.UTF_8))
                }
                if (conn.responseCode in listOf(401, 403)) {
                    activeTransfer?.put("status", "declined"); onStateChanged(); return@execute
                }
                val resp = JSONObject(conn.inputStream.bufferedReader().readText())
                val sid = resp.getString("sessionId")
                val tokenObj = resp.getJSONObject("files")
                activeTransfer?.put("sessionId", sid); activeTransfer?.put("status", "active"); onStateChanged()

                var sentTotal = 0L
                val started = System.currentTimeMillis()
                for (item in items) {
                    if (sendCancelled) throw IllegalStateException("Cancelled")
                    val token = tokenObj.optString(item.id)
                    if (token.isEmpty()) continue
                    val u = URL("$protocol://$ip:$port/api/parachute/v2/upload?sessionId=${URLEncoder.encode(sid, "UTF-8")}&fileId=${URLEncoder.encode(item.id, "UTF-8")}&token=${URLEncoder.encode(token, "UTF-8")}&offset=0")
                    val uc = (u.openConnection() as java.net.HttpURLConnection).apply {
                        requestMethod = "POST"; doOutput = true; setRequestProperty("Content-Type", item.fileType)
                        setFixedLengthStreamingMode(item.size)
                    }
                    uc.outputStream.use { os ->
                        if (item.isText) {
                            val b = (item.preview ?: "").toByteArray(Charsets.UTF_8)
                            os.write(b); sentTotal += b.size
                        } else if (item.uri != null) {
                            context.contentResolver.openInputStream(item.uri)?.use { ins ->
                                val buf = ByteArray(IO_BUFFER_BYTES)
                                var lastPush = 0L
                                while (true) {
                                    while (paused && !sendCancelled) Thread.sleep(200)
                                    if (sendCancelled) throw IllegalStateException("Cancelled")
                                    val n = ins.read(buf); if (n <= 0) break
                                    os.write(buf, 0, n); sentTotal += n
                                    val now = System.currentTimeMillis()
                                    val el = maxOf(0.05, (now - started) / 1000.0)
                                    activeTransfer?.put("transferredBytes", sentTotal)
                                    activeTransfer?.put("speedBytesPerSec", sentTotal / el)
                                    if (now - lastPush >= PROGRESS_THROTTLE_MS) {
                                        lastPush = now
                                        onStateChanged()
                                    }
                                }
                            }
                        }
                    }
                    uc.responseCode; uc.disconnect()
                    onStateChanged()
                }
                activeTransfer?.put("transferredBytes", sentTotal)
                activeTransfer?.put("status", "done")
                items.forEachIndexed { idx, sentItem ->
                    store.addHistory(JSONObject().apply {
                        put("id", "$sid-${sentItem.id}")
                        put("direction", "send")
                        put("peerAlias", peerAlias)
                        put("peerAvatar", peerAvatar)
                        put("peerIp", ip)
                        put("fileNames", JSONArray().put(sentItem.fileName))
                        put("totalBytes", sentItem.size)
                        put("status", "done")
                        put("timestamp", System.currentTimeMillis())
                        put("fileType", sentItem.fileType)
                        if (items.size > 1) put("batchLabel", "${idx + 1} of ${items.size}")
                        if (sentItem.isText && sentItem.preview != null) put("textPreview", sentItem.preview)
                    })
                }
                onStateChanged()
            } catch (ex: Exception) {
                activeTransfer?.put("status", if (sendCancelled) "cancelled" else "error")
                if (!sendCancelled) activeTransfer?.put("error", ex.message ?: "Send failed")
                onStateChanged()
            }
        }
    }

    fun pauseTransfer() { paused = true; activeTransfer?.put("status", "paused"); onStateChanged() }
    fun resumeTransfer() { paused = false; activeTransfer?.put("status", "active"); onStateChanged() }

    fun cancelTransfer(sessionId: String) {
        sendCancelled = true; paused = false
        incomingSessions.remove(sessionId)?.let {
            it.cancelled = true
            it.decision.complete(false)
            cleanupSessionParts(it)
        }
        activeTransfer?.put("status", "cancelled")
        onStateChanged()
    }

    fun dismissTransfer() { activeTransfer = null; onStateChanged() }

    fun queueLatestScreenshot() {
        try {
            val proj = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME)
            context.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                proj,
                "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?",
                arrayOf("%Screenshot%"),
                "${MediaStore.Images.Media.DATE_ADDED} DESC",
            )?.use { c ->
                if (c.moveToFirst()) {
                    val id = c.getLong(0)
                    addUri(Uri.withAppendedPath(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toString()))
                }
            }
        } catch (_: Exception) {}
    }

    fun addUri(uri: Uri) {
        var name = "shared-file"; var size = 0L
        context.contentResolver.query(uri, null, null, null, null)?.use { c ->
            val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val si = c.getColumnIndex(OpenableColumns.SIZE)
            if (c.moveToFirst()) {
                if (ni >= 0) name = c.getString(ni) ?: name
                if (si >= 0) size = c.getLong(si)
            }
        }
        staged.add(StagedFile(UUID.randomUUID().toString().take(12), name, size, context.contentResolver.getType(uri) ?: "application/octet-stream", false, null, uri))
        onStateChanged()
    }

    fun addText(text: String) {
        if (text.isBlank()) return
        staged.add(StagedFile(UUID.randomUUID().toString().take(12), "Message-${staged.size + 1}.txt", text.toByteArray(Charsets.UTF_8).size.toLong(), "text/plain", true, text))
        onStateChanged()
    }

    fun removeStaged(id: String) { staged.removeAll { it.id == id }; onStateChanged() }
    fun clearStaged() { staged.clear(); onStateChanged() }

    fun toggleFavorite(peer: JSONObject) {
        val fp = peer.optString("fingerprint"); val ip = peer.optString("ip"); val port = peer.optInt("port", 53317)
        val favs = store.getFavorites(); val next = JSONArray(); var removed = false
        for (i in 0 until favs.length()) {
            val f = favs.getJSONObject(i)
            val same = (fp.isNotEmpty() && f.optString("fingerprint") == fp) || (f.optString("ip") == ip && f.optInt("port") == port)
            if (same) removed = true else next.put(f)
        }
        if (!removed) {
            next.put(JSONObject().apply {
                put("id", peer.optString("id", "$ip:$port")); put("alias", peer.optString("alias", ip))
                put("avatar", peer.optString("avatar", "boy_01.png")); put("ip", ip); put("port", port)
                put("protocol", peer.optString("protocol", "http")); put("deviceType", peer.optString("deviceType", "desktop"))
                put("deviceModel", peer.optString("deviceModel", "")); put("fingerprint", fp)
            })
        }
        store.saveFavorites(next)
        peers.values.forEach { it.put("favorite", isFavorite(it.optString("fingerprint"), it.optString("ip"), it.optInt("port"))) }
        onStateChanged()
    }

    fun removeFavorite(id: String) {
        val favs = store.getFavorites(); val next = JSONArray()
        for (i in 0 until favs.length()) {
            val f = favs.getJSONObject(i)
            if (f.optString("id") != id) next.put(f)
        }
        store.saveFavorites(next)
        onStateChanged()
    }

    fun buildSnapshot(): JSONObject {
        val ip = getLocalIp(); val now = System.currentTimeMillis(); val hotspot = isHotspotIp(ip)
        val peerArr = JSONArray(); peers.values.forEach { peerArr.put(it) }
        val stagedArr = JSONArray()
        staged.forEach {
            stagedArr.put(JSONObject().apply {
                put("id", it.id); put("fileName", it.fileName); put("size", it.size); put("fileType", it.fileType)
                put("isText", it.isText); if (it.preview != null) put("preview", it.preview)
            })
        }
        val inc = pendingIncoming?.let { s ->
            JSONObject().apply {
                put("sessionId", s.sessionId); put("peer", s.peer); put("totalSize", s.totalBytes)
                put("requiresPin", !s.pin.isNullOrEmpty()); put("receivedAt", now)
                put("files", JSONArray(s.files.values.map { f ->
                    JSONObject().apply {
                        put("id", f.optString("id")); put("fileName", f.optString("fileName"))
                        put("size", f.optLong("size")); put("fileType", f.optString("fileType"))
                        put("isText", f.has("preview"))
                        if (f.has("preview")) put("preview", f.optString("preview"))
                        if (f.has("thumbDataUrl")) put("thumbDataUrl", f.optString("thumbDataUrl"))
                        if (f.has("pageCount")) put("pageCount", f.optInt("pageCount"))
                    }
                }))
            }
        }

        return JSONObject().apply {
            put("version", appVersion); put("platform", "android"); put("portableMode", false)
            put("localIp", ip); put("allIps", JSONArray().put(ip)); put("fingerprint", fingerprint)
            put("serverRunning", serverSocket != null && serverError == null)
            if (serverError != null) put("serverError", serverError)
            put("scanning", scanning.get()); put("settings", store.toJson()); put("peers", peerArr)
            put("favorites", store.getFavorites()); put("staged", stagedArr); put("history", store.getHistory())
            put("incoming", inc ?: JSONObject.NULL)
            put("activeTransfer", activeTransfer ?: JSONObject.NULL)
            put("qrShare", JSONObject().apply {
                put("enabled", store.webShareEnabled); put("token", qrToken)
                put("url", "${store.protocol}://$ip:${store.port}/q/$qrToken")
                put("expiresAt", qrExpiresAt); put("secondsLeft", maxOf(0, ((qrExpiresAt - now) / 1000L).toInt()))
                put("pinRequired", store.requirePin && store.pinCode.isNotEmpty()); put("fileCount", staged.size)
            })
            put("directLink", JSONObject().apply {
                put("hotspotDetected", hotspot)
                put("modeLabel", if (hotspot) "Direct Hotspot" else "Local Wi-Fi")
                put("localIp", ip)
                put("hint", if (hotspot) "Direct hotspot link active." else "No Wi-Fi router? Turn on Mobile Hotspot and connect your PC to it.")
            })
        }
    }

    private fun buildRegisterJson(announce: Boolean): JSONObject = JSONObject().apply {
        put("alias", store.alias); put("avatar", store.avatar); put("version", "2.0")
        put("deviceModel", store.deviceModel); put("deviceType", "mobile")
        put("fingerprint", fingerprint); put("port", store.port); put("protocol", store.protocol)
        put("download", store.webShareEnabled); put("announce", announce)
    }

    private fun buildQrHtml(token: String): String {
        val rows = staged.joinToString("") {
            val u = "/api/parachute/v2/download?token=${URLEncoder.encode(token, "UTF-8")}&fileId=${URLEncoder.encode(it.id, "UTF-8")}"
            "<div class='row'><strong>${it.fileName}</strong><a class='btn' href='$u'>Download</a></div>"
        }
        return """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parachute QR Drop</title><style>body{margin:0;padding:24px;font-family:sans-serif;background:#faf8ff;color:#1f1137}
.row{display:flex;justify-content:space-between;align-items:center;padding:12px;border-radius:12px;background:#f3e8ff;margin-top:10px}
.btn{padding:8px 14px;border-radius:10px;background:#6d28d9;color:#fff;text-decoration:none;font-weight:bold}</style></head>
<body><h2>Parachute QR Drop</h2><p>From ${store.alias}</p>$rows</body></html>"""
    }

    private fun createSslContext(): Pair<SSLContext?, String> {
        return try {
            val kp = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
            val now = System.currentTimeMillis()
            val name = X500Name("CN=Parachute Android, O=CODE & CHAOS")
            val b = JcaX509v3CertificateBuilder(name, BigInteger.valueOf(now), Date(now - 86_400_000L), Date(now + 315_360_000_000L), name, kp.public)
            val cert: X509Certificate = JcaX509CertificateConverter().getCertificate(b.build(JcaContentSignerBuilder("SHA256withRSA").build(kp.private)))
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null); setKeyEntry("p", kp.private, "local".toCharArray(), arrayOf(cert)) }
            val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, "local".toCharArray()) }
            val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, SecureRandom()) }
            ctx to MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02X".format(it) }
        } catch (_: Exception) {
            null to UUID.randomUUID().toString().replace("-", "").uppercase()
        }
    }

    private fun installTrustAll() {
        try {
            val tm = arrayOf<TrustManager>(object : X509TrustManager {
                override fun checkClientTrusted(c: Array<X509Certificate>, a: String) {}
                override fun checkServerTrusted(c: Array<X509Certificate>, a: String) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            })
            val sc = SSLContext.getInstance("TLS").apply { init(null, tm, SecureRandom()) }
            HttpsURLConnection.setDefaultSSLSocketFactory(sc.socketFactory)
            HttpsURLConnection.setDefaultHostnameVerifier { _, _ -> true }
        } catch (_: Exception) {}
    }

    private fun isHotspotIp(ip: String): Boolean =
        ip.startsWith("192.168.137.") || ip.startsWith("192.168.43.") || ip.startsWith("192.168.49.")

    private fun getLocalIp(): String {
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val ni = ifaces.nextElement(); if (!ni.isUp || ni.isLoopback) continue
                val addrs = ni.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (a is Inet4Address && !a.isLoopbackAddress) {
                        val ip = a.hostAddress ?: continue
                        if (isHotspotIp(ip) || ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172.")) return ip
                    }
                }
            }
        } catch (_: Exception) {}
        return "127.0.0.1"
    }

    private fun sanitizeFileName(name: String): String =
        name.substringAfterLast('/').substringAfterLast('\\').replace(Regex("[<>:\"|?*]"), "_").ifBlank { "received-file" }

    private fun readLine(input: InputStream): String? {
        val out = ByteArrayOutputStream(); var prev = -1
        while (true) {
            val b = input.read(); if (b == -1) return if (out.size() == 0) null else out.toString("UTF-8")
            if (b == '\n'.code) { val s = out.toString("UTF-8"); return if (prev == '\r'.code && s.isNotEmpty()) s.dropLast(1) else s }
            out.write(b); prev = b
        }
    }

    private fun readBodyBytes(input: InputStream, length: Long): ByteArray {
        if (length <= 0) return ByteArray(0)
        val out = ByteArrayOutputStream(); val buf = ByteArray(8192); var rem = length
        while (rem > 0) {
            val n = input.read(buf, 0, minOf(buf.size.toLong(), rem).toInt())
            if (n <= 0) break; out.write(buf, 0, n); rem -= n
        }
        return out.toByteArray()
    }

    private fun parseQuery(qs: String): Map<String, String> {
        val map = HashMap<String, String>()
        if (qs.isBlank()) return map
        for (pair in qs.split("&")) {
            val idx = pair.indexOf('=')
            if (idx > 0) map[URLDecoder.decode(pair.substring(0, idx), "UTF-8")] = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
        }
        return map
    }

    private fun sendJson(output: OutputStream, code: Int, json: JSONObject) = sendText(output, code, json.toString(), "application/json; charset=utf-8")
    private fun sendText(output: OutputStream, code: Int, body: String, mime: String) {
        val b = body.toByteArray(Charsets.UTF_8)
        output.write("HTTP/1.1 $code OK\r\nContent-Type: $mime\r\nContent-Length: ${b.size}\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
        output.write(b); output.flush()
    }
}
