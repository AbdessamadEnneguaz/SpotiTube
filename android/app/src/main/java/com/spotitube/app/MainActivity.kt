package com.spotitube.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: BackgroundWebView
    private lateinit var themePrefs: SharedPreferences
    private val nativeAudioDsp = NativeAudioDsp()
    private lateinit var nativeAudioDownloader: NativeAudioDownloader
    @Volatile
    private var loadedBundledFallback = false
    @Volatile
    private var isCurrentPageTrusted = false
    @Volatile
    private var canGoBackInSpa = false

    private val mediaCommandReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val command = intent?.getStringExtra(BackgroundAudioService.EXTRA_COMMAND) ?: return
            val escaped = JSONObject.quote(command)
            webView.post {
                webView.evaluateJavascript(
                    "window.__spotitubeMediaControl && window.__spotitubeMediaControl($escaped)",
                    null
                )
            }
        }
    }

    companion object {
        private const val BUNDLED_APP_URL = "https://appassets.androidplatform.net/index.html"
        private val ALLOWED_APP_HOSTS = setOf(
            "kiddwave.vercel.app",
            "appassets.androidplatform.net"
        )
        private val ALLOWED_ARTWORK_HOSTS = setOf(
            "kiddwave.vercel.app",
            "i.ytimg.com",
            "img.youtube.com",
            "images.unsplash.com",
            "upload.wikimedia.org",
            "thumb.wikimedia.org"
        )
    }

    private val configuredAppHost: String? by lazy {
        val raw = BuildConfig.APP_URL.takeIf { it.startsWith("https://") }
            ?: runCatching { getString(R.string.app_url) }.getOrNull()?.takeIf { it.startsWith("https://") }
        raw?.let { runCatching { Uri.parse(it).host?.lowercase() }.getOrNull() }
    }

    private fun isAllowedAppUri(uri: Uri?): Boolean {
        val scheme = uri?.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme != "https") return false
        if (host in ALLOWED_APP_HOSTS) return true
        if (configuredAppHost != null && host == configuredAppHost) return true
        return host.endsWith(".vercel.app") || host.endsWith(".run.app")
    }

    private fun sanitizeBridgeArtworkUrl(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.length > 512) return ""
        return try {
            val uri = Uri.parse(trimmed)
            val scheme = uri.scheme?.lowercase()
            val host = uri.host?.lowercase()
            if (scheme == "https" && host != null && (host in ALLOWED_ARTWORK_HOSTS || host.endsWith(".ytimg.com"))) {
                trimmed
            } else {
                ""
            }
        } catch (_: Exception) {
            ""
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
        themePrefs = getSharedPreferences("kiddwave_prefs", Context.MODE_PRIVATE)
        val initialIsDark = themePrefs.getBoolean("is_dark_theme", true)

        nativeAudioDownloader = NativeAudioDownloader(applicationContext)
        requestNotificationPermissionIfNeeded()

        ContextCompat.registerReceiver(
            this,
            mediaCommandReceiver,
            IntentFilter(BackgroundAudioService.ACTION_MEDIA_COMMAND),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        WebView.setWebContentsDebuggingEnabled(false)

        webView = BackgroundWebView(this).apply {
            setBackgroundColor(if (initialIsDark) 0xFF070607.toInt() else 0xFFF4F5F7.toInt())
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            isNestedScrollingEnabled = true
            isFocusable = true
            isFocusableInTouchMode = true
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            @Suppress("DEPRECATION")
            settings.allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            settings.allowUniversalAccessFromFileURLs = false
            settings.setGeolocationEnabled(false)
            settings.setSupportMultipleWindows(false)
            @Suppress("DEPRECATION")
            settings.saveFormData = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.safeBrowsingEnabled = true
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                settings.offscreenPreRaster = true
            }
            val baseUa = settings.userAgentString.replace("; wv", "").trim()
            settings.userAgentString = "$baseUa KiddwaveAndroid/${BuildConfig.VERSION_NAME}"
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val url = request?.url ?: return null
                    if (url.host == "appassets.androidplatform.net") {
                        val pathStr = url.path.orEmpty()
                        if (pathStr.contains("..")) {
                            return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
                        }
                        val response = assetLoader.shouldInterceptRequest(url)
                        if (response != null) return response
                        // SPA fallback for client-side routes
                        return assetLoader.shouldInterceptRequest(Uri.parse(BUNDLED_APP_URL))
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url ?: return true
                    // Strictly keep top-level WebView locked to Kiddwave origins; block file:/javascript:/untrusted schemes
                    if (request.isForMainFrame) {
                        if (isAllowedAppUri(url)) {
                            if (url.path?.endsWith(".apk", ignoreCase = true) == true) {
                                try {
                                    startActivity(Intent(Intent.ACTION_VIEW, url))
                                } catch (_: Exception) {
                                }
                                return true
                            }
                            return false
                        }
                        val scheme = url.scheme?.lowercase()
                        if (scheme == "https") {
                            try {
                                startActivity(Intent(Intent.ACTION_VIEW, url))
                            } catch (_: Exception) {
                            }
                        }
                        return true
                    }
                    return url.scheme?.lowercase() != "https"
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?
                ) {
                    if (
                        request?.isForMainFrame == true &&
                        !loadedBundledFallback &&
                        (errorResponse?.statusCode ?: 0) >= 400
                    ) {
                        switchToBundledFallback()
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true && !loadedBundledFallback) {
                        switchToBundledFallback()
                    }
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    val parsed = try { Uri.parse(url.orEmpty()) } catch (_: Exception) { null }
                    isCurrentPageTrusted = isAllowedAppUri(parsed)
                }

                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    val parsed = try { Uri.parse(url.orEmpty()) } catch (_: Exception) { null }
                    isCurrentPageTrusted = isAllowedAppUri(parsed)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val parsed = try { Uri.parse(url.orEmpty()) } catch (_: Exception) { null }
                    isCurrentPageTrusted = isAllowedAppUri(parsed)
                    view?.requestFocus()
                    if (!loadedBundledFallback && url != null && url != BUNDLED_APP_URL) {
                        if (
                            url.contains("__cookie_check") ||
                            url.contains("accounts.google.com")
                        ) {
                            switchToBundledFallback()
                            return
                        }
                        view?.evaluateJavascript(
                            "(function(){var t=(document.body&&document.body.innerText)||'';return t.length<600&&(t.indexOf('was not found')!==-1||t.indexOf('404')!==-1);})()"
                        ) { result ->
                            if (result == "true") {
                                switchToBundledFallback()
                            }
                        }
                    }
                }
            }
            setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
                val uri = try { Uri.parse(url) } catch (_: Exception) { null }
                val path = uri?.path.orEmpty()
                if (isAllowedAppUri(uri) && path.endsWith(".apk", ignoreCase = true)) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                } else if (isAllowedAppUri(uri) && ::nativeAudioDownloader.isInitialized) {
                    Thread {
                        nativeAudioDownloader.downloadUrlToDevice(
                            rawUrl = url.orEmpty(),
                            userAgent = userAgent.orEmpty(),
                            contentDisposition = contentDisposition.orEmpty(),
                            mimeType = mimetype.orEmpty()
                        )
                    }.start()
                }
            }
            addJavascriptInterface(SpotiTubeBridge(), "SpotiTubeAndroid")
            addJavascriptInterface(KiddwaveBridge(), "KiddwaveAndroid")
        }

        setContentView(webView)
        applyNativeTheme(initialIsDark)
        webView.requestFocus()
        val configuredUrl = BuildConfig.APP_URL.takeIf { it.startsWith("https://") }
            ?: getString(R.string.app_url).takeIf { it.startsWith("https://") }
            ?: "https://kiddwave.vercel.app/"
        if (configuredUrl == BUNDLED_APP_URL) {
            loadedBundledFallback = true
            webView.loadUrl(BUNDLED_APP_URL)
        } else {
            loadRemoteOrBundled(configuredUrl)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (canGoBackInSpa) {
                    webView.evaluateJavascript("window.__spotitubeBack && window.__spotitubeBack()", null)
                } else if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    moveTaskToBack(true)
                }
            }
        })
    }

    private fun isDeviceOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } else {
            @Suppress("DEPRECATION")
            cm.activeNetworkInfo?.isConnected == true
        }
    }

    private fun loadRemoteOrBundled(remoteUrl: String) {
        val parsed = runCatching { Uri.parse(remoteUrl) }.getOrNull()
        if (!isAllowedAppUri(parsed) || !isDeviceOnline()) {
            loadedBundledFallback = true
            webView.loadUrl(BUNDLED_APP_URL)
            return
        }
        // Start loading immediately (0ms delay) instead of blocking on a 2.5s HEAD probe;
        // onReceivedError / onReceivedHttpError automatically fall back to bundled assets.
        webView.loadUrl(remoteUrl)
    }

    private fun switchToBundledFallback() {
        if (loadedBundledFallback) return
        loadedBundledFallback = true
        webView.post {
            webView.stopLoading()
            webView.loadUrl(BUNDLED_APP_URL)
        }
    }

    override fun onPause() {
        // Keep WebView timers and audio running when user leaves app during active playback
        super.onPause()
        if (webView.keepAliveInBackground) {
            webView.onResume()
            webView.resumeTimers()
        }
    }

    override fun onDestroy() {
        nativeAudioDsp.release()
        if (::nativeAudioDownloader.isInitialized) {
            nativeAudioDownloader.releaseAll()
        }
        try {
            unregisterReceiver(mediaCommandReceiver)
        } catch (_: Exception) {
        }
        stopService(Intent(this, BackgroundAudioService::class.java))
        super.onDestroy()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    101
                )
            }
        }
    }

    private fun handleBridgeAudioSettings(settingsJson: String) {
        if (settingsJson.isBlank() || settingsJson.length > 1024) return
        val presetLabel = try {
            JSONObject(settingsJson).optString("preset", "").trim().take(40)
        } catch (_: Exception) {
            ""
        }
        runOnUiThread {
            val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
            if (!isAllowedAppUri(activeUri)) return@runOnUiThread
            nativeAudioDsp.applySettingsJson(settingsJson)
            val eqIntent = Intent(this@MainActivity, BackgroundAudioService::class.java).apply {
                action = BackgroundAudioService.ACTION_UPDATE_EQ_LABEL
                putExtra(BackgroundAudioService.EXTRA_EQ_LABEL, presetLabel)
            }
            try {
                startService(eqIntent)
            } catch (_: Exception) {
            }
        }
    }

    private fun handleBridgeLocalNotification(title: String, body: String) {
        val safeTitle = title.replace(Regex("[\\u0000-\\u001F\\u007F]"), "").trim().take(100)
        val safeBody = body.replace(Regex("[\\u0000-\\u001F\\u007F]"), "").trim().take(180)
        if (safeTitle.isEmpty()) return
        runOnUiThread {
            val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
            if (!isAllowedAppUri(activeUri)) return@runOnUiThread
            val alertIntent = Intent(this@MainActivity, BackgroundAudioService::class.java).apply {
                action = BackgroundAudioService.ACTION_SHOW_ALERT
                putExtra(BackgroundAudioService.EXTRA_ALERT_TITLE, safeTitle)
                putExtra(BackgroundAudioService.EXTRA_ALERT_BODY, safeBody)
            }
            try {
                startService(alertIntent)
            } catch (_: Exception) {
            }
        }
    }

    private fun applyNativeTheme(isDark: Boolean) {
        val bgColor = if (isDark) 0xFF070607.toInt() else 0xFFF4F5F7.toInt()
        webView.setBackgroundColor(bgColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = bgColor
        WindowCompat.getInsetsController(window, webView).apply {
            isAppearanceLightStatusBars = !isDark
            isAppearanceLightNavigationBars = !isDark
        }
    }

    private fun handleBridgeSetAppTheme(isDark: Boolean) {
        runOnUiThread {
            val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
            if (!isAllowedAppUri(activeUri)) return@runOnUiThread
            if (::themePrefs.isInitialized) {
                themePrefs.edit().putBoolean("is_dark_theme", isDark).apply()
            }
            applyNativeTheme(isDark)
        }
    }

    private fun handleBridgePerformHaptic() {
        runOnUiThread {
            val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
            if (!isAllowedAppUri(activeUri)) return@runOnUiThread
            webView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        }
    }

    inner class KiddwaveBridge {
        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun applyAudioSettings(settingsJson: String) {
            handleBridgeAudioSettings(settingsJson)
        }

        @JavascriptInterface
        fun setAppTheme(isDark: Boolean) {
            handleBridgeSetAppTheme(isDark)
        }

        @JavascriptInterface
        fun performHaptic() {
            handleBridgePerformHaptic()
        }

        @JavascriptInterface
        fun showLocalNotification(title: String, body: String) {
            handleBridgeLocalNotification(title, body)
        }

        @JavascriptInterface
        fun setPlayingState(playing: Boolean, title: String, artist: String) {
            spotiTubeDelegate.setPlayingState(playing, title, artist)
        }

        @JavascriptInterface
        fun updateMediaState(
            hasTrack: Boolean,
            playing: Boolean,
            title: String,
            artist: String,
            artworkUrl: String,
            durationMs: Long,
            positionMs: Long
        ) {
            spotiTubeDelegate.updateMediaState(
                hasTrack,
                playing,
                title,
                artist,
                artworkUrl,
                durationMs,
                positionMs
            )
        }

        @JavascriptInterface
        fun updatePlaybackPosition(durationMs: Long, positionMs: Long, playing: Boolean) {
            spotiTubeDelegate.updatePlaybackPosition(durationMs, positionMs, playing)
        }

        @JavascriptInterface
        fun setCanGoBack(canGoBack: Boolean) {
            spotiTubeDelegate.setCanGoBack(canGoBack)
        }

        @JavascriptInterface
        fun showKeyboard() {
            spotiTubeDelegate.showKeyboard()
        }

        @JavascriptInterface
        fun beginDeviceDownload(transferId: String, fileName: String, mimeType: String): Boolean {
            return spotiTubeDelegate.beginDeviceDownload(transferId, fileName, mimeType)
        }

        @JavascriptInterface
        fun beginDeviceDownload(
            transferId: String,
            fileName: String,
            mimeType: String,
            title: String,
            artist: String
        ): Boolean {
            return spotiTubeDelegate.beginDeviceDownload(transferId, fileName, mimeType, title, artist)
        }

        @JavascriptInterface
        fun appendDeviceDownloadChunk(transferId: String, base64Chunk: String): Boolean {
            return spotiTubeDelegate.appendDeviceDownloadChunk(transferId, base64Chunk)
        }

        @JavascriptInterface
        fun finishDeviceDownload(transferId: String): Boolean {
            return spotiTubeDelegate.finishDeviceDownload(transferId)
        }

        @JavascriptInterface
        fun cancelDeviceDownload(transferId: String) {
            spotiTubeDelegate.cancelDeviceDownload(transferId)
        }

        @JavascriptInterface
        fun fetchAudioBytesStart(videoId: String): String {
            return spotiTubeDelegate.fetchAudioBytesStart(videoId, "audio")
        }

        @JavascriptInterface
        fun fetchAudioBytesStart(videoId: String, format: String): String {
            return spotiTubeDelegate.fetchAudioBytesStart(videoId, format)
        }

        @JavascriptInterface
        fun readAudioBytesChunk(transferId: String, chunkIndex: Int): String {
            return spotiTubeDelegate.readAudioBytesChunk(transferId, chunkIndex)
        }

        @JavascriptInterface
        fun releaseAudioTransfer(transferId: String) {
            spotiTubeDelegate.releaseAudioTransfer(transferId)
        }
    }

    private val spotiTubeDelegate = SpotiTubeBridge()

    inner class SpotiTubeBridge {
        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun applyAudioSettings(settingsJson: String) {
            handleBridgeAudioSettings(settingsJson)
        }

        @JavascriptInterface
        fun setAppTheme(isDark: Boolean) {
            handleBridgeSetAppTheme(isDark)
        }

        @JavascriptInterface
        fun performHaptic() {
            handleBridgePerformHaptic()
        }

        @JavascriptInterface
        fun showLocalNotification(title: String, body: String) {
            handleBridgeLocalNotification(title, body)
        }

        @JavascriptInterface
        fun setPlayingState(playing: Boolean, title: String, artist: String) {
            updateMediaState(playing, playing, title, artist, "", 0L, 0L)
        }

        @JavascriptInterface
        fun updateMediaState(
            hasTrack: Boolean,
            playing: Boolean,
            title: String,
            artist: String,
            artworkUrl: String,
            durationMs: Long,
            positionMs: Long
        ) {
            val safeTitle = title.replace(Regex("[\\u0000-\\u001F\\u007F]"), "").trim().take(140).ifEmpty { "Kiddwave" }
            val safeArtist = artist.replace(Regex("[\\u0000-\\u001F\\u007F]"), "").trim().take(140).ifEmpty { "Global Soundstage" }
            val safeArtwork = sanitizeBridgeArtworkUrl(artworkUrl)
            val safeDuration = durationMs.coerceIn(0L, 12L * 3600L * 1000L)
            val safePosition = positionMs.coerceIn(0L, 12L * 3600L * 1000L)

            runOnUiThread {
                val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
                if (!isAllowedAppUri(activeUri)) return@runOnUiThread

                webView.keepAliveInBackground = hasTrack && playing
                val serviceIntent = Intent(this@MainActivity, BackgroundAudioService::class.java).apply {
                    action = if (hasTrack) {
                        BackgroundAudioService.ACTION_START_OR_UPDATE
                    } else {
                        BackgroundAudioService.ACTION_STOP
                    }
                    putExtra(BackgroundAudioService.EXTRA_HAS_TRACK, hasTrack)
                    putExtra(BackgroundAudioService.EXTRA_IS_PLAYING, playing)
                    putExtra(BackgroundAudioService.EXTRA_TITLE, safeTitle)
                    putExtra(BackgroundAudioService.EXTRA_ARTIST, safeArtist)
                    putExtra(BackgroundAudioService.EXTRA_ARTWORK_URL, safeArtwork)
                    putExtra(BackgroundAudioService.EXTRA_DURATION_MS, safeDuration)
                    putExtra(BackgroundAudioService.EXTRA_POSITION_MS, safePosition)
                }
                if (hasTrack && playing) {
                    ContextCompat.startForegroundService(this@MainActivity, serviceIntent)
                } else {
                    try {
                        startService(serviceIntent)
                    } catch (_: Exception) {
                        // Safe no-op if Android blocks non-foreground service start while backgrounded
                    }
                }
            }
        }

        @JavascriptInterface
        fun updatePlaybackPosition(durationMs: Long, positionMs: Long, playing: Boolean) {
            val safeDuration = durationMs.coerceIn(0L, 12L * 3600L * 1000L)
            val safePosition = positionMs.coerceIn(0L, 12L * 3600L * 1000L)

            runOnUiThread {
                val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
                if (!isAllowedAppUri(activeUri)) return@runOnUiThread

                val serviceIntent = Intent(this@MainActivity, BackgroundAudioService::class.java).apply {
                    action = BackgroundAudioService.ACTION_UPDATE_POSITION
                    putExtra(BackgroundAudioService.EXTRA_DURATION_MS, safeDuration)
                    putExtra(BackgroundAudioService.EXTRA_POSITION_MS, safePosition)
                    putExtra(BackgroundAudioService.EXTRA_IS_PLAYING, playing)
                }
                try {
                    startService(serviceIntent)
                } catch (_: Exception) {
                    // Safe no-op when background service start is restricted
                }
            }
        }

        @JavascriptInterface
        fun setCanGoBack(canGoBack: Boolean) {
            canGoBackInSpa = canGoBack
        }

        @JavascriptInterface
        fun showKeyboard() {
            runOnUiThread {
                if (!webView.hasFocus()) {
                    webView.requestFocus()
                }
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT)
                WindowCompat.getInsetsController(window, webView).show(WindowInsetsCompat.Type.ime())
            }
        }

        @JavascriptInterface
        fun beginDeviceDownload(transferId: String, fileName: String, mimeType: String): Boolean {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return false
            return nativeAudioDownloader.beginDeviceDownload(transferId, fileName, mimeType)
        }

        @JavascriptInterface
        fun beginDeviceDownload(
            transferId: String,
            fileName: String,
            mimeType: String,
            @Suppress("UNUSED_PARAMETER") title: String,
            @Suppress("UNUSED_PARAMETER") artist: String
        ): Boolean {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return false
            return nativeAudioDownloader.beginDeviceDownload(transferId, fileName, mimeType)
        }

        @JavascriptInterface
        fun appendDeviceDownloadChunk(transferId: String, base64Chunk: String): Boolean {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return false
            return nativeAudioDownloader.appendDeviceDownloadChunk(transferId, base64Chunk)
        }

        @JavascriptInterface
        fun finishDeviceDownload(transferId: String): Boolean {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return false
            return nativeAudioDownloader.finishDeviceDownload(transferId)
        }

        @JavascriptInterface
        fun cancelDeviceDownload(transferId: String) {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return
            nativeAudioDownloader.cancelDeviceDownload(transferId)
        }

        @JavascriptInterface
        fun fetchMediaBytesStart(videoId: String, format: String): String {
            return fetchAudioBytesStart(videoId, format)
        }

        @JavascriptInterface
        fun fetchAudioBytesStart(videoId: String): String {
            return fetchAudioBytesStart(videoId, "audio")
        }

        @JavascriptInterface
        fun fetchAudioBytesStart(videoId: String, format: String): String {
            if (!::nativeAudioDownloader.isInitialized) {
                return "{\"ok\":false}"
            }
            var pageAllowed = isCurrentPageTrusted
            if (!pageAllowed) {
                val activeUri = try { Uri.parse(webView.url.orEmpty()) } catch (_: Exception) { null }
                pageAllowed = isAllowedAppUri(activeUri)
            }
            if (!pageAllowed) {
                return "{\"ok\":false}"
            }
            return nativeAudioDownloader.fetchAudioBytesStart(videoId, format)
        }

        @JavascriptInterface
        fun readAudioBytesChunk(transferId: String, chunkIndex: Int): String {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return ""
            return nativeAudioDownloader.readAudioBytesChunk(transferId, chunkIndex)
        }

        @JavascriptInterface
        fun releaseAudioTransfer(transferId: String) {
            if (!isCurrentPageTrusted || !::nativeAudioDownloader.isInitialized) return
            nativeAudioDownloader.releaseAudioTransfer(transferId)
        }
    }
}
