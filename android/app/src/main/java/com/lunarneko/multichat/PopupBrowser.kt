package com.lunarneko.multichat

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Janela interna em tela cheia para login nas plataformas, popouts e links abertos
 * de dentro dos chats. Usa o mesmo armazenamento de cookies do app, então depois de
 * entrar na conta aqui os chats já ficam logados.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class PopupBrowser(
    private val activity: Activity,
    initialTitle: String,
    initialUrl: String?,
    cleanUa: (String) -> String,
    private val onClosed: () -> Unit
) {
    val webView: WebView = WebView(activity)
    private val dialog = Dialog(activity, R.style.Theme_MultiChat_Popup)
    private val titleView: TextView
    private val subtitleView: TextView
    private val progress: ProgressBar
    private var closedNotified = false

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), activity.resources.displayMetrics).toInt()

    init {
        val bg = Color.parseColor("#0B0E1C")
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
        }

        // Barra superior: fechar · título/endereço · abrir no navegador · concluir
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), dp(4), dp(8), dp(4))
            setBackgroundColor(bg)
        }
        val close = iconButton("✕") { dismiss() }
        val texts = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), 0, dp(6), 0)
        }
        titleView = TextView(activity).apply {
            text = initialTitle.ifBlank { "Carregando…" }
            setTextColor(Color.WHITE)
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        subtitleView = TextView(activity).apply {
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.MIDDLE
        }
        texts.addView(titleView)
        texts.addView(subtitleView)
        val openExt = iconButton("↗") {
            val u = webView.url ?: return@iconButton
            runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u))) }
        }
        val done = TextView(activity).apply {
            text = "Concluir"
            setTextColor(Color.WHITE)
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(16), 0, dp(16), 0)
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.parseColor("#FF4ECD"), Color.parseColor("#9D4EDD"))
            ).apply { cornerRadius = dp(12).toFloat() }
            setOnClickListener { dismiss() }
        }
        bar.addView(close, LinearLayout.LayoutParams(dp(44), dp(44)))
        bar.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(openExt, LinearLayout.LayoutParams(dp(44), dp(44)))
        bar.addView(done, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38)).apply { marginStart = dp(4) })

        progress = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            progressTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#FF4ECD"))
        }

        root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(progress, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)))
        val holder = FrameLayout(activity)
        holder.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(holder, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setSupportMultipleWindows(false) // target=_blank abre nesta mesma janela
            javaScriptCanOpenWindowsAutomatically = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            userAgentString = cleanUa(userAgentString)
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme ?: return false
                if (scheme == "http" || scheme == "https") return false
                // intent://, market:// etc: entrega para o Android
                runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                subtitleView.text = url?.let { Uri.parse(it).host } ?: ""
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress >= 100) View.INVISIBLE else View.VISIBLE
            }

            override fun onReceivedTitle(view: WebView, title: String?) {
                if (!title.isNullOrBlank()) titleView.text = title
            }

            override fun onCloseWindow(window: WebView) {
                dismiss()
            }
        }

        dialog.setContentView(root)
        dialog.setOnDismissListener { notifyClosed() }
        dialog.setOnKeyListener { _, keyCode, event ->
            if (keyCode == android.view.KeyEvent.KEYCODE_BACK && event.action == android.view.KeyEvent.ACTION_UP) {
                if (webView.canGoBack()) webView.goBack() else dismiss()
                true
            } else keyCode == android.view.KeyEvent.KEYCODE_BACK
        }

        dialog.window?.let { w ->
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            WindowCompat.setDecorFitsSystemWindows(w, false)
            w.statusBarColor = bg
            w.navigationBarColor = bg
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }

        if (initialUrl != null) {
            subtitleView.text = Uri.parse(initialUrl).host ?: ""
            webView.loadUrl(initialUrl)
        }
    }

    private fun iconButton(label: String, onClick: () -> Unit) = TextView(activity).apply {
        text = label
        setTextColor(Color.WHITE)
        textSize = 20f
        gravity = Gravity.CENTER
        isClickable = true
        val out = TypedValue()
        activity.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, out, true)
        setBackgroundResource(out.resourceId)
        setOnClickListener { onClick() }
    }

    fun show() = dialog.show()

    fun dismiss() {
        if (dialog.isShowing) dialog.dismiss() else notifyClosed()
    }

    /** Fecha sem avisar a página (ex: quando outra janela substitui esta). */
    fun dismissQuietly() {
        closedNotified = true
        if (dialog.isShowing) dialog.dismiss()
        webView.destroy()
    }

    private fun notifyClosed() {
        if (closedNotified) return
        closedNotified = true
        CookieManager.getInstance().flush()
        webView.postDelayed({ webView.destroy() }, 300)
        onClosed()
    }
}
