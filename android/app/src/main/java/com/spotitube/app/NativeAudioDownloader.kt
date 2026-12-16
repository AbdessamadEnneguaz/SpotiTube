package com.spotitube.app

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Handles Android device file downloads into Downloads/Kiddwave and residential-IP
 * native fallback audio fetching when WebView CORS or cloud servers block streams.
 */
class NativeAudioDownloader(private val context: Context) {

    companion object {
        private const val MAX_FILE_BYTES = 50L * 1024L * 1024L
        private const val READ_CHUNK_BYTES = 262_144 // 256KB binary chunk per bridge read
        private val VIDEO_ID_RE = Regex("^[a-zA-Z0-9_-]{11}$")
        private val ALLOWED_EXTENSIONS = setOf("m4a", "mp3", "mp4", "webm", "ogg", "aac")

        private val PIPED_MIRRORS = listOf(
            "https://api.piped.private.coffee",
            "https://pipedapi.kavin.rocks",
            "https://pipedapi.adminforge.de",
            "https://pipedapi.ducks.party"
        )

        private val INVIDIOUS_MIRRORS = listOf(
            "https://inv.nadeko.net",
            "https://invidious.nerdvpn.de",
            "https://yewtu.be",
            "https://invidious.fdn.fr",
            "https://iv.melmac.space",
            "https://inv.tux.pizza"
        )
    }

    private data class PendingDeviceWrite(
        val tempFile: File,
        val fileName: String,
        val mimeType: String,
        var bytesWritten: Long = 0L
    )

    private data class CachedFetchTransfer(
        val file: File,
        val mimeType: String,
        val totalBytes: Long
    )

    private val pendingWrites = ConcurrentHashMap<String, PendingDeviceWrite>()
    private val activeFetches = ConcurrentHashMap<String, CachedFetchTransfer>()

    private fun getTempDir(): File {
        val dir = File(context.cacheDir, "kiddwave_dl")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun sanitizeFileName(raw: String): String {
        val cleaned = raw
            .replace(Regex("[\\u0000-\\u001F\\u007F]"), "")
            .replace(Regex("[/\\\\:*?\"<>|]"), " ")
            .replace("..", ".")
            .replace(Regex("\\s+"), " ")
            .trim()
            .trim('.')
        val dotIdx = cleaned.lastIndexOf('.')
        val stem = (if (dotIdx > 0) cleaned.substring(0, dotIdx) else cleaned)
            .take(90)
            .trim()
            .ifEmpty { "Kiddwave Track" }
        val extRaw = if (dotIdx > 0) cleaned.substring(dotIdx + 1).lowercase() else "m4a"
        val ext = if (extRaw in ALLOWED_EXTENSIONS) extRaw else "m4a"
        return "$stem.$ext"
    }

    private fun sanitizeMimeType(raw: String): String {
        val base = raw.substringBefore(";").trim().lowercase()
        return when (base) {
            "video/mp4", "video/m4v" -> "video/mp4"
            "audio/mpeg", "audio/mp3" -> "audio/mpeg"
            "audio/webm", "video/webm" -> "audio/webm"
            "audio/ogg", "application/ogg" -> "audio/ogg"
            "audio/aac" -> "audio/aac"
            else -> "audio/mp4"
        }
    }

    fun beginDeviceDownload(transferId: String, fileName: String, mimeType: String): Boolean {
        if (transferId.isBlank() || transferId.length > 64) return false
        return try {
            val safeName = sanitizeFileName(fileName)
            val safeMime = sanitizeMimeType(mimeType)
            val tempFile = File(getTempDir(), "write_${UUID.randomUUID()}.tmp")
            pendingWrites[transferId] = PendingDeviceWrite(tempFile, safeName, safeMime, 0L)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun appendDeviceDownloadChunk(transferId: String, base64Chunk: String): Boolean {
        val entry = pendingWrites[transferId] ?: return false
        if (base64Chunk.isEmpty()) return true
        return try {
            val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
            if (bytes.isEmpty()) return true
            if (entry.bytesWritten + bytes.size > MAX_FILE_BYTES) {
                cancelDeviceDownload(transferId)
                return false
            }
            FileOutputStream(entry.tempFile, true).use { out ->
                out.write(bytes)
            }
            entry.bytesWritten += bytes.size
            true
        } catch (_: Exception) {
            false
        }
    }

    fun finishDeviceDownload(transferId: String): Boolean {
        val entry = pendingWrites.remove(transferId) ?: return false
        return finalizeEntryToDevice(entry)
    }

    private fun finalizeEntryToDevice(entry: PendingDeviceWrite): Boolean {
        return try {
            if (!entry.tempFile.exists() || entry.bytesWritten < 1024L) {
                entry.tempFile.delete()
                return false
            }
            val savedOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveViaMediaStore(entry)
            } else {
                saveLegacyExternal(entry)
            }
            entry.tempFile.delete()
            if (savedOk) {
                val alertIntent = Intent(context, BackgroundAudioService::class.java).apply {
                    action = BackgroundAudioService.ACTION_SHOW_ALERT
                    putExtra(BackgroundAudioService.EXTRA_ALERT_TITLE, "Téléchargé")
                    putExtra(
                        BackgroundAudioService.EXTRA_ALERT_BODY,
                        "${entry.fileName} · Downloads/Kiddwave"
                    )
                }
                try {
                    context.startService(alertIntent)
                } catch (_: Exception) {
                }
            }
            savedOk
        } catch (_: Exception) {
            entry.tempFile.delete()
            false
        }
    }

    fun cancelDeviceDownload(transferId: String) {
        pendingWrites.remove(transferId)?.tempFile?.delete()
    }

    private fun saveViaMediaStore(entry: PendingDeviceWrite): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, entry.fileName)
            put(MediaStore.Downloads.MIME_TYPE, entry.mimeType)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Kiddwave")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
        return try {
            resolver.openOutputStream(uri)?.use { out ->
                entry.tempFile.inputStream().use { input ->
                    input.copyTo(out)
                }
            } ?: return false
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            true
        } catch (_: Exception) {
            try {
                resolver.delete(uri, null, null)
            } catch (_: Exception) {
            }
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun saveLegacyExternal(entry: PendingDeviceWrite): Boolean {
        val publicDir = try {
            val dir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                "Kiddwave"
            )
            if (!dir.exists()) dir.mkdirs()
            if (dir.canWrite()) dir else null
        } catch (_: Exception) {
            null
        }
        val targetDir = publicDir ?: File(
            context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS),
            "Kiddwave"
        ).apply { if (!exists()) mkdirs() }

        val targetFile = File(targetDir, entry.fileName)
        entry.tempFile.inputStream().use { input ->
            FileOutputStream(targetFile).use { out ->
                input.copyTo(out)
            }
        }
        try {
            MediaScannerConnection.scanFile(
                context,
                arrayOf(targetFile.absolutePath),
                arrayOf(entry.mimeType),
                null
            )
        } catch (_: Exception) {
        }
        return targetFile.exists() && targetFile.length() > 1024L
    }

    private fun isSafeHttpsStreamUrl(raw: String): Boolean {
        if (!raw.startsWith("https://") || raw.length > 2048) return false
        return try {
            val parsed = URL(raw)
            val host = parsed.host.lowercase()
            host.endsWith(".googlevideo.com") ||
                host.endsWith(".sndcdn.com") ||
                host.endsWith(".soundcloud.cloud") ||
                host.endsWith(".saavncdn.com") ||
                host.endsWith(".audius.co") ||
                host in setOf(
                "api.piped.private.coffee",
                "pipedapi.kavin.rocks",
                "pipedapi.adminforge.de",
                "pipedapi.ducks.party",
                "inv.nadeko.net",
                "invidious.nerdvpn.de",
                "yewtu.be",
                "invidious.fdn.fr",
                "iv.melmac.space",
                "inv.tux.pizza",
                "api-v2.soundcloud.com",
                "api.audius.co",
                "aac.saavncdn.com"
            ) ||
                Regex("^[a-z0-9-]+proxy[a-z0-9-]*\\.(kavin\\.rocks|adminforge\\.de|private\\.coffee|ducks\\.party|nadeko\\.net|nerdvpn\\.de|yewtu\\.be|fdn\\.fr|melmac\\.space|tux\\.pizza)$")
                    .matches(host)
        } catch (_: Exception) {
            false
        }
    }

    private fun openValidatedHttpsConnection(
        initialUrl: String,
        ua: String = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
        allowAppHost: String? = null
    ): HttpURLConnection? {
        var current = initialUrl
        for (hop in 0..3) {
            val parsed = try { URL(current) } catch (_: Exception) { return null }
            val host = parsed.host.lowercase()
            val urlAllowed = isSafeHttpsStreamUrl(current) ||
                (allowAppHost != null && parsed.protocol == "https" && host == allowAppHost.lowercase())
            if (!urlAllowed) return null

            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                connectTimeout = 9000
                readTimeout = 22000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", ua)
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location").orEmpty()
                conn.disconnect()
                if (loc.isEmpty() || hop >= 3) return null
                current = try { URL(parsed, loc).toString() } catch (_: Exception) { return null }
                continue
            }
            return conn
        }
        return null
    }

    private fun resolveViaInnerTube(videoId: String, format: String = "audio"): Pair<String, String>? {
        val clients = listOf(
            Triple("ANDROID_VR", "1.62.27", "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user) gzip"),
            Triple("IOS", "20.10.4", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"),
            Triple("TVHTML5", "7.20250101.19.00", "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36"),
            Triple("ANDROID_MUSIC", "8.12.53", "com.google.android.apps.youtube.music/8.12.53 (Linux; U; Android 14; Pixel 8) gzip")
        )
        for ((name, ver, ua) in clients) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 6000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("User-Agent", ua)
                }
                val ctx = JSONObject().put(
                    "client",
                    JSONObject()
                        .put("clientName", name)
                        .put("clientVersion", ver)
                        .put("hl", "en")
                        .put("gl", "US")
                )
                if (name == "TVHTML5_SIMPLY_EMBEDDED_PLAYER") {
                    ctx.put("thirdParty", JSONObject().put("embedUrl", "https://www.youtube.com/"))
                }
                val body = JSONObject().apply {
                    put("videoId", videoId)
                    put("context", ctx)
                }.toString().toByteArray(Charsets.UTF_8)
                conn.outputStream.use { it.write(body) }
                if (conn.responseCode != 200) continue
                val jsonText = conn.inputStream.bufferedReader().use { it.readText() }
                val root = JSONObject(jsonText)
                val status = root.optJSONObject("playabilityStatus")?.optString("status")
                if (status != "OK") continue
                val streaming = root.optJSONObject("streamingData") ?: continue

                if (format == "mp4") {
                    val prog = streaming.optJSONArray("formats") ?: continue
                    var bestUrl = ""
                    var bestMime = "video/mp4"
                    var bestBitrate = -1
                    for (i in 0 until prog.length()) {
                        val f = prog.optJSONObject(i) ?: continue
                        val mime = f.optString("mimeType", "video/mp4")
                        if (!mime.contains("video/mp4")) continue
                        val url = f.optString("url", "")
                        if (!isSafeHttpsStreamUrl(url)) continue
                        val bitrate = f.optInt("bitrate", 0)
                        if (bitrate > bestBitrate) {
                            bestBitrate = bitrate
                            bestUrl = url
                            bestMime = mime.substringBefore(";")
                        }
                    }
                    if (bestUrl.isNotEmpty()) return bestUrl to bestMime
                    continue
                }

                val adaptive = streaming.optJSONArray("adaptiveFormats")
                var bestUrl = ""
                var bestMime = "audio/mp4"
                var bestBitrate = -1
                if (adaptive != null) {
                    for (i in 0 until adaptive.length()) {
                        val f = adaptive.optJSONObject(i) ?: continue
                        val mime = f.optString("mimeType", "")
                        if (!mime.startsWith("audio/")) continue
                        val url = f.optString("url", "")
                        if (!isSafeHttpsStreamUrl(url)) continue
                        val bitrate = f.optInt("bitrate", 0)
                        val score = if (mime.contains("audio/mp4")) bitrate + 1_000_000 else bitrate
                        if (score > bestBitrate) {
                            bestBitrate = score
                            bestUrl = url
                            bestMime = mime.substringBefore(";")
                        }
                    }
                }
                if (bestUrl.isEmpty()) {
                    val prog = streaming.optJSONArray("formats")
                    if (prog != null) {
                        for (i in 0 until prog.length()) {
                            val f = prog.optJSONObject(i) ?: continue
                            val mime = f.optString("mimeType", "")
                            if (!mime.contains("video/mp4")) continue
                            val url = f.optString("url", "")
                            if (!isSafeHttpsStreamUrl(url)) continue
                            return url to mime.substringBefore(";")
                        }
                    }
                }
                if (bestUrl.isNotEmpty()) return bestUrl to bestMime
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    private fun resolveViaMirrors(videoId: String, format: String = "audio"): Pair<String, String>? {
        for (base in PIPED_MIRRORS) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base/streams/$videoId").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 4500
                    readTimeout = 4500
                    setRequestProperty("Accept", "application/json")
                }
                if (conn.responseCode != 200) continue
                val root = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })

                if (format == "mp4") {
                    val vStreams = root.optJSONArray("videoStreams") ?: continue
                    var bestUrl = ""
                    var bestMime = "video/mp4"
                    var bestScore = -1
                    for (i in 0 until vStreams.length()) {
                        val s = vStreams.optJSONObject(i) ?: continue
                        if (s.optBoolean("videoOnly", false)) continue
                        val url = s.optString("url", "")
                        val mime = s.optString("mimeType", "video/mp4").substringBefore(";")
                        if (!isSafeHttpsStreamUrl(url) || !mime.contains("video/mp4")) continue
                        val bitrate = s.optInt("bitrate", 0)
                        if (bitrate > bestScore) {
                            bestScore = bitrate
                            bestUrl = url
                            bestMime = mime
                        }
                    }
                    if (bestUrl.isNotEmpty()) return bestUrl to bestMime
                    continue
                }

                val streams = root.optJSONArray("audioStreams")
                var bestUrl = ""
                var bestMime = "audio/mp4"
                var bestScore = -1
                if (streams != null) {
                    for (i in 0 until streams.length()) {
                        val s = streams.optJSONObject(i) ?: continue
                        val url = s.optString("url", "")
                        val mime = s.optString("mimeType", "audio/mp4").substringBefore(";")
                        if (!isSafeHttpsStreamUrl(url) || !mime.startsWith("audio/")) continue
                        val bitrate = s.optInt("bitrate", 0)
                        val score = if (mime.contains("audio/mp4")) bitrate + 1_000_000 else bitrate
                        if (score > bestScore) {
                            bestScore = score
                            bestUrl = url
                            bestMime = mime
                        }
                    }
                }
                if (bestUrl.isNotEmpty()) return bestUrl to bestMime
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
        for (base in INVIDIOUS_MIRRORS) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base/api/v1/videos/$videoId").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 4500
                    readTimeout = 4500
                    setRequestProperty("Accept", "application/json")
                }
                if (conn.responseCode != 200) continue
                val root = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                if (format == "mp4") {
                    val fStreams = root.optJSONArray("formatStreams") ?: continue
                    for (i in 0 until fStreams.length()) {
                        val f = fStreams.optJSONObject(i) ?: continue
                        val url = f.optString("url", "")
                        val mime = f.optString("type", "video/mp4").substringBefore(";")
                        if (mime.contains("video/mp4") && isSafeHttpsStreamUrl(url)) {
                            return url to mime
                        }
                    }
                    continue
                }
                val formats = root.optJSONArray("adaptiveFormats") ?: continue
                for (i in 0 until formats.length()) {
                    val f = formats.optJSONObject(i) ?: continue
                    val url = f.optString("url", "")
                    val mime = f.optString("type", "").substringBefore(";")
                    if (mime.startsWith("audio/") && isSafeHttpsStreamUrl(url)) {
                        return url to mime
                    }
                }
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    fun downloadUrlToDevice(
        rawUrl: String,
        userAgent: String,
        contentDisposition: String,
        mimeType: String
    ): Boolean {
        if (!rawUrl.startsWith("https://")) return false
        val parsedHost = try { URL(rawUrl).host } catch (_: Exception) { return false }
        val conn = openValidatedHttpsConnection(
            initialUrl = rawUrl,
            ua = userAgent.ifBlank { "KiddwaveAndroid/2.0" },
            allowAppHost = parsedHost
        ) ?: return false

        val tempFile = File(getTempDir(), "dl_${UUID.randomUUID()}.tmp")
        return try {
            val code = conn.responseCode
            if (code !in 200..299) return false
            val resolvedMime = sanitizeMimeType(conn.contentType ?: mimeType)
            val matchName = Regex("""filename="?([^"]+)"?""").find(contentDisposition)?.groupValues?.getOrNull(1)
            val ext = when {
                resolvedMime == "video/mp4" -> "mp4"
                resolvedMime == "audio/mpeg" -> "mp3"
                resolvedMime == "audio/webm" -> "webm"
                resolvedMime == "audio/ogg" -> "ogg"
                else -> "m4a"
            }
            val safeName = sanitizeFileName(matchName ?: "Kiddwave Track.$ext")
            var total = 0L
            BufferedInputStream(conn.inputStream).use { input ->
                FileOutputStream(tempFile).use { out ->
                    val buf = ByteArray(16384)
                    while (true) {
                        val read = input.read(buf)
                        if (read == -1) break
                        if (total + read > MAX_FILE_BYTES) {
                            tempFile.delete()
                            return false
                        }
                        out.write(buf, 0, read)
                        total += read
                    }
                }
            }
            finalizeEntryToDevice(PendingDeviceWrite(tempFile, safeName, resolvedMime, total))
        } catch (_: Exception) {
            tempFile.delete()
            false
        } finally {
            conn.disconnect()
        }
    }

    fun fetchAudioBytesStart(videoId: String, format: String = "audio"): String {
        if (!VIDEO_ID_RE.matches(videoId.trim())) {
            return JSONObject().put("ok", false).toString()
        }
        val cleanId = videoId.trim()
        val targetFormat = if (format.equals("mp4", ignoreCase = true)) "mp4" else "audio"
        val resolved = resolveViaInnerTube(cleanId, targetFormat) ?: resolveViaMirrors(cleanId, targetFormat)
            ?: return JSONObject().put("ok", false).toString()

        val (streamUrl, mimeType) = resolved
        val tempFile = File(getTempDir(), "fetch_${UUID.randomUUID()}.tmp")
        var conn: HttpURLConnection? = null
        return try {
            conn = openValidatedHttpsConnection(streamUrl)
                ?: return JSONObject().put("ok", false).toString()
            val code = conn.responseCode
            if (code !in 200..299) {
                return JSONObject().put("ok", false).toString()
            }
            var total = 0L
            BufferedInputStream(conn.inputStream).use { input ->
                FileOutputStream(tempFile).use { out ->
                    val buf = ByteArray(16384)
                    while (true) {
                        val read = input.read(buf)
                        if (read == -1) break
                        if (total + read > MAX_FILE_BYTES) {
                            tempFile.delete()
                            return JSONObject().put("ok", false).toString()
                        }
                        out.write(buf, 0, read)
                        total += read
                    }
                }
            }
            if (total < 1024L) {
                tempFile.delete()
                return JSONObject().put("ok", false).toString()
            }
            val transferId = UUID.randomUUID().toString()
            activeFetches[transferId] = CachedFetchTransfer(tempFile, mimeType, total)
            val chunkCount = ((total + READ_CHUNK_BYTES - 1) / READ_CHUNK_BYTES).toInt()
            JSONObject()
                .put("ok", true)
                .put("transferId", transferId)
                .put("mimeType", mimeType)
                .put("totalBytes", total)
                .put("chunkCount", chunkCount)
                .toString()
        } catch (_: Exception) {
            tempFile.delete()
            JSONObject().put("ok", false).toString()
        } finally {
            conn?.disconnect()
        }
    }

    fun readAudioBytesChunk(transferId: String, chunkIndex: Int): String {
        val transfer = activeFetches[transferId] ?: return ""
        if (chunkIndex < 0) return ""
        val offset = chunkIndex.toLong() * READ_CHUNK_BYTES
        if (offset >= transfer.totalBytes) return ""
        return try {
            val len = minOf(READ_CHUNK_BYTES.toLong(), transfer.totalBytes - offset).toInt()
            val buf = ByteArray(len)
            RandomAccessFile(transfer.file, "r").use { raf ->
                raf.seek(offset)
                raf.readFully(buf)
            }
            Base64.encodeToString(buf, Base64.NO_WRAP)
        } catch (_: Exception) {
            ""
        }
    }

    fun releaseAudioTransfer(transferId: String) {
        activeFetches.remove(transferId)?.file?.delete()
    }

    fun releaseAll() {
        pendingWrites.values.forEach { it.tempFile.delete() }
        pendingWrites.clear()
        activeFetches.values.forEach { it.file.delete() }
        activeFetches.clear()
    }
}
