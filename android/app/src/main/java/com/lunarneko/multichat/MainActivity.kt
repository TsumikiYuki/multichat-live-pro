package com.lunarneko.multichat

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : ComponentActivity() {

    companion object {
        const val HOST = "appassets.androidplatform.net"
        const val START_URL = "https://$HOST/assets/www/index.html"
    }

    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    private var pageReady = false
    private var pendingShare: String? = null
    private var lastInsets = intArrayOf(0, 0, 0, 0)
    private var immersive = false
    private var lastBackPress = 0L

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSaveContent: String? = null
    private var popup: PopupBrowser? = null

    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
    }

    private val createDoc = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val content = pendingSaveContent
        pendingSaveContent = null
        var ok = false
        if (uri != null && content != null) {
            ok = runCatching {
                contentResolver.openOutputStream(uri)?.use { it.write(content.toByteArray(Charsets.UTF_8)) }
                true
            }.getOrDefault(false)
        }
        js("window.mcOnFileSaved && window.mcOnFileSaved($ok)")
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Tela de ponta a ponta: o conteúdo desenha atrás das barras e o CSS usa as safe areas
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            window.isNavigationBarContrastEnforced = false
        }
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        setLightBars(false)

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#070913")) }
        webView = WebView(this)
        root.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        setupWebView(webView)
        setupInsets()
        setupBack()

        handleShareIntent(intent)

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(START_URL)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView(wv: WebView) {
        wv.setBackgroundColor(Color.parseColor("#070913"))
        wv.isVerticalScrollBarEnabled = false
        wv.isHorizontalScrollBarEnabled = false
        wv.overScrollMode = WebView.OVER_SCROLL_NEVER

        with(wv.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportZoom(false)
            builtInZoomControls = false
            allowFileAccess = false
            allowContentAccess = false
            // Remove o marcador "; wv" para os sites tratarem como Chrome normal
            userAgentString = cleanUserAgent(userAgentString)
        }

        // Os chats ficam em iframes de outros domínios: precisam de cookies de terceiros
        // para o login (Twitch, YouTube, Kick...) valer dentro do chat.
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

        wv.addJavascriptInterface(Bridge(), "MultichatAndroid")

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url
                if (url.host == HOST) return false
                // Link que tentaria sair do app na janela principal: abre na janela interna
                openPopup(url.toString(), "", url.host ?: "")
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                pushInsets()
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                // O motor do WebView caiu (pouca memória): recria a tela em vez de fechar o app
                recreate()
                return true
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                return try {
                    pickFile.launch(fileChooserParams.createIntent())
                    true
                } catch (e: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }

            // window.open vindo de dentro de um chat (ex: link, popout, login): abre na janela interna
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val p = openPopup(null, "", "")
                val transport = resultMsg.obj as WebView.WebViewTransport
                transport.webView = p.webView
                resultMsg.sendToTarget()
                return true
            }
        }
    }

    private fun cleanUserAgent(ua: String): String =
        ua.replace("; wv)", ")").replace(Regex(" Version/\\d+(\\.\\d+)*"), "")

    private fun openPopup(url: String?, loginType: String, title: String): PopupBrowser {
        popup?.dismissQuietly()
        val p = PopupBrowser(this, title, url, ::cleanUserAgent) {
            popup = null
            CookieManager.getInstance().flush()
            if (loginType.isNotEmpty()) {
                js("window.mcOnLoginClosed && window.mcOnLoginClosed(${JSONObject.quote(loginType)})")
            }
        }
        popup = p
        p.show()
        return p
    }

    private fun setupInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            // Teclado aberto: encolhe o WebView para o campo de texto não ficar escondido
            webView.updatePadding(bottom = 0)
            (webView.layoutParams as FrameLayout.LayoutParams).let { lp ->
                val newBottom = if (imeVisible) ime.bottom else 0
                if (lp.bottomMargin != newBottom) {
                    lp.bottomMargin = newBottom
                    webView.layoutParams = lp
                }
            }
            val d = resources.displayMetrics.density
            lastInsets = intArrayOf(
                (bars.top / d).toInt(),
                (bars.right / d).toInt(),
                if (imeVisible) 0 else (bars.bottom / d).toInt(),
                (bars.left / d).toInt()
            )
            pushInsets()
            insets
        }
    }

    private fun pushInsets() {
        val (t, r, b, l) = lastInsets.toList()
        js("window.mcSetInsets && window.mcSetInsets($t,$r,$b,$l)")
    }

    private fun setupBack() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.mcHandleBack && window.mcHandleBack()) ? 'y' : 'n'") { res ->
                    if (res?.contains("y") == true) return@evaluateJavascript
                    val now = System.currentTimeMillis()
                    if (now - lastBackPress < 2000) {
                        finish()
                    } else {
                        lastBackPress = now
                        Toast.makeText(this@MainActivity, "Toque em voltar de novo para sair", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        })
    }

    private fun setLightBars(light: Boolean) {
        val c = WindowInsetsControllerCompat(window, window.decorView)
        c.isAppearanceLightStatusBars = light
        c.isAppearanceLightNavigationBars = light
    }

    private fun applyImmersive(on: Boolean) {
        immersive = on
        val c = WindowInsetsControllerCompat(window, window.decorView)
        if (on) {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            c.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun js(code: String) {
        runOnUiThread { if (::webView.isInitialized) webView.evaluateJavascript(code, null) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        if (pageReady) deliverShare(text) else pendingShare = text
    }

    private fun deliverShare(text: String) {
        js("window.mcAddFromShare && window.mcAddFromShare(${JSONObject.quote(text)})")
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        if (immersive) applyImmersive(true)
    }

    override fun onStop() {
        super.onStop()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        popup?.dismissQuietly()
        webView.destroy()
        super.onDestroy()
    }

    /** Funções que a página (mobile.js) chama via window.MultichatAndroid */
    inner class Bridge {
        @JavascriptInterface
        fun ready() {
            runOnUiThread {
                pageReady = true
                pushInsets()
                pendingShare?.let { deliverShare(it) }
                pendingShare = null
            }
        }

        @JavascriptInterface
        fun openLogin(url: String, type: String, title: String) {
            runOnUiThread { openPopup(url, type, title) }
        }

        @JavascriptInterface
        fun toggleImmersive(): Boolean {
            val next = !immersive
            immersive = next
            runOnUiThread { applyImmersive(next) }
            return next
        }

        @JavascriptInterface
        fun setKeepAwake(on: Boolean) {
            runOnUiThread {
                if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }

        @JavascriptInterface
        fun setLightTheme(light: Boolean) {
            runOnUiThread {
                setLightBars(light)
                root.setBackgroundColor(Color.parseColor(if (light) "#F1F5F9" else "#070913"))
            }
        }

        @JavascriptInterface
        fun haptic() {
            runOnUiThread { webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP) }
        }

        @JavascriptInterface
        fun saveFile(name: String, content: String, mime: String) {
            runOnUiThread {
                pendingSaveContent = content
                try {
                    createDoc.launch(name)
                } catch (e: ActivityNotFoundException) {
                    pendingSaveContent = null
                    Toast.makeText(this@MainActivity, "Nenhum app de arquivos disponível.", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun openExternal(url: String) {
            runOnUiThread {
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
            }
        }
    }
}
