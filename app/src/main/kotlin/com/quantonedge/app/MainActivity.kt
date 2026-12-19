package com.quantonedge.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.quantonedge.app.ai.AiEngine
import com.quantonedge.app.ai.AmbientBackdropView
import com.quantonedge.app.ai.AppTools
import com.quantonedge.app.ai.ArtifactsActivity
import com.quantonedge.app.ai.ChatDrawer
import com.quantonedge.app.ai.ChatView
import com.quantonedge.app.ai.DownloadText
import com.quantonedge.app.ai.Icons
import com.quantonedge.app.ai.KiteMcpClient
import com.quantonedge.app.ai.MemoryActivity
import com.quantonedge.app.ai.MemoryStore
import com.quantonedge.app.ai.ModelManager
import com.quantonedge.app.ai.ModelSpec
import com.quantonedge.app.ai.Persona
import com.quantonedge.app.ai.TwoBarMenuIcon
import com.quantonedge.app.ai.data.Artifacts
import com.quantonedge.app.ai.data.MarketPack

/**
 * Gemini-inspired Material 3 Expressive chat-first home:
 *  - Pure OLED #000000 canvas with full-bleed ambient bottom glow (Chat cobalt / Task indigo-violet)
 *    and top drifting aurora wave during thinking & generation.
 *  - Minimalist top bar (`=` drawer button, two-tone `Gemma 4 <Persona> ⌄` floating model/persona dropdown,
 *    new-chat + brand status disc that shifts into #000000 pill containers over active threads).
 *  - Full-screen #000000 OLED left drawer with search, monochrome utility items, chats, bottom-left Settings
 *    circle, and bottom-right expressive blue "✎ Chat" pill FAB.
 *  - 100% on-device AI, read-only Kite MCP, zero Accessibility Service.
 */
open class MainActivity : Activity() {

    private lateinit var k: Kit
    private lateinit var prefs: Prefs
    private lateinit var backdrop: AmbientBackdropView
    private lateinit var chat: ChatView
    private lateinit var menuBtn: FrameLayout
    private lateinit var selectorText: TextView
    private lateinit var selectorChevron: ImageView
    private lateinit var rightCapsule: LinearLayout
    private lateinit var newChatBtn: ImageView
    private lateinit var moreBtn: ImageView
    private lateinit var avatarDisc: FrameLayout
    private lateinit var modelOverlay: FrameLayout
    private lateinit var modelCard: LinearLayout
    private var drawer: ChatDrawer? = null

    private var topInsetPx = 0
    private var modelMenuOpen = false
    private var appliedLight = false
    private var backCallback: Any? = null
    private var backRegistered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Insets.edgeToEdge(this)
        appliedLight = Pal.isLight
        k = Kit(this)
        prefs = Prefs(this)

        // Root frame: Layer 0 = full-bleed ambient backdrop (behind status & nav bars)
        val root = FrameLayout(this).apply { setBackgroundColor(Pal.BG) }
        backdrop = AmbientBackdropView(this)
        root.addView(backdrop, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        // Layer 1: Inset-padded content (Gemini top bar + ChatView)
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(buildTopBar(), k.lp(MATCH_PARENT))

        chat = ChatView(this, prefs, { null }, ::openTarget)
        chat.onVisualState = { vs -> applyVisualState(vs) }
        chat.onChromeChanged = { refreshTopChrome() }
        content.addView(chat, k.lp(MATCH_PARENT, 0, 1f))

        content.setOnApplyWindowInsetsListener { v, insets ->
            Insets.pad(v, insets)
            topInsetPx = if (Build.VERSION.SDK_INT >= 30) {
                insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout()).top
            } else {
                @Suppress("DEPRECATION") insets.systemWindowInsetTop
            }
            (modelCard.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                lp.topMargin = topInsetPx + k.dp(56)
                modelCard.layoutParams = lp
            }
            insets
        }
        root.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        // Layer 2: Floating Gemini Model/Persona Dropdown Overlay (#18191B rounded card)
        buildModelOverlay()
        root.addView(modelOverlay, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        // Layer 3: Full-screen OLED Black Left Drawer
        chat.library?.let { lib ->
            drawer = ChatDrawer(
                ctx = this,
                k = k,
                library = lib,
                currentId = { chat.currentChat },
                onNew = { chat.newChat() },
                onOpen = { chat.openChat(it) },
                onDelete = { chat.deleteChat(it) },
                onSettings = { startActivity(Intent(this, SettingsActivity::class.java)) },
                placesProvider = ::drawerPlaces,
            ).also { d ->
                d.onClosed = { syncBackHandler() }
                root.addView(d, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                d.setOnApplyWindowInsetsListener { v, insets -> Insets.pad(v, insets); insets }
            }
        }

        setContentView(root)
        refreshTopChrome()
        applyVisualState(chat.currentVisualState(), animate = false)
        handleLaunchIntent(intent)
    }

    // ------------------------------------------------------------ Gemini Top Bar

    private fun buildTopBar(): View {
        val bar = k.row(Gravity.CENTER_VERTICAL).apply {
            setPadding(k.dp(12), k.dp(6), k.dp(12), k.dp(6))
            minimumHeight = k.dp(56)
        }

        // Left: 2-bar `=` sidebar icon inside 44dp touch circle (turns #000000 circle over active aurora)
        menuBtn = FrameLayout(this).apply {
            background = k.press(null, 999f)
            contentDescription = "Open navigation menu"
            addView(TwoBarMenuIcon(this@MainActivity, k, Pal.TEXT), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            setOnClickListener { openDrawer() }
        }
        bar.addView(menuBtn, k.lp(k.dp(44), k.dp(44)))

        // Next to menu: Two-tone Gemini model/persona selector (`Gemma 4 Analyst ⌄`)
        val selector = k.row(Gravity.CENTER_VERTICAL).apply {
            background = k.press(null, 999f)
            setPadding(k.dp(10), k.dp(8), k.dp(10), k.dp(8))
            selectorText = k.text("", 19f, Pal.TEXT, 400).apply { maxLines = 1 }
            selectorChevron = ImageView(this@MainActivity).apply {
                setImageResource(Icons.res("expand"))
                Icons.tint(this, Pal.MUTED)
            }
            addView(selectorText)
            addView(selectorChevron, k.lp(k.dp(18), k.dp(18)).apply { marginStart = k.dp(4) })
            contentDescription = "Choose AI mode and model"
            setOnClickListener { toggleModelMenu(!modelMenuOpen) }
        }
        bar.addView(selector, k.lp(WRAP_CONTENT).apply { marginStart = k.dp(6) })

        bar.addView(View(this), k.lp(0, 1, 1f))

        // Right controls: zero-state shows [ New chat | Brand disc ]; active thread wraps [ New chat | More ] in #000000 capsule
        rightCapsule = k.row(Gravity.CENTER_VERTICAL)
        newChatBtn = Icons.button(this, k, "edit", Pal.TEXT, "New chat", 21, 42) { chat.newChat() }
        moreBtn = Icons.button(this, k, "more", Pal.TEXT, "More options", 21, 42) { overflowMenu() }.apply {
            visibility = View.GONE
        }
        avatarDisc = FrameLayout(this).apply {
            setPadding(k.dp(3), k.dp(3), k.dp(3), k.dp(3))
            addView(ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.bubble_icon)
                scaleType = ImageView.ScaleType.FIT_CENTER
            }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            contentDescription = "Settings and status"
            setOnClickListener { startActivity(Intent(this@MainActivity, SettingsActivity::class.java)) }
        }
        rightCapsule.addView(newChatBtn, k.lp(k.dp(42), k.dp(42)))
        rightCapsule.addView(moreBtn, k.lp(k.dp(42), k.dp(42)))
        rightCapsule.addView(avatarDisc, k.lp(k.dp(36), k.dp(36)).apply { marginStart = k.dp(8) })
        bar.addView(rightCapsule, k.lp(WRAP_CONTENT))

        return bar
    }

    private fun applyVisualState(vs: ChatView.VisualState, animate: Boolean = true) {
        val mode = when {
            vs.loading -> AmbientBackdropView.Mode.THREAD_LOADING
            vs.inThread -> AmbientBackdropView.Mode.THREAD_IDLE
            vs.taskMode -> AmbientBackdropView.Mode.ZERO_TASK
            else -> AmbientBackdropView.Mode.ZERO_CHAT
        }
        backdrop.setMode(mode, animate)

        // Exact Gemini chrome shift: over active threads/aurora, top-left `=` gains a pure #000000 circle
        // and top-right shifts to a #000000 capsule grouping New chat + More.
        val pillChrome = vs.inThread || vs.loading
        val stroke = if (Pal.isLight) Pal.LINE else null
        menuBtn.background = if (pillChrome) k.press(k.rounded(Pal.CHROME_PILL, 999f, stroke, 1f), 999f) else k.press(null, 999f)
        if (pillChrome) {
            rightCapsule.background = k.rounded(Pal.CHROME_PILL, 999f, stroke, 1f)
            rightCapsule.setPadding(k.dp(4), k.dp(1), k.dp(4), k.dp(1))
            moreBtn.visibility = View.VISIBLE
            avatarDisc.visibility = View.GONE
        } else {
            rightCapsule.background = null
            rightCapsule.setPadding(0, 0, 0, 0)
            moreBtn.visibility = View.GONE
            avatarDisc.visibility = View.VISIBLE
        }
    }

    private fun refreshTopChrome() {
        val persona = Persona.of(prefs.personaName)
        val shortTitle = when (persona) {
            Persona.ANALYST -> "Analyst"
            Persona.PLANNER -> "Planner"
            Persona.ADVISOR -> "Research"
        }
        val sb = SpannableStringBuilder("Gemma 4 ")
        sb.setSpan(ForegroundColorSpan(Pal.TEXT), 0, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        val start = sb.length
        sb.append(shortTitle)
        sb.setSpan(ForegroundColorSpan(Pal.MUTED), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        selectorText.text = sb

        val kiteConnected = KiteMcpClient.get(this).connected
        val modelReady = ModelManager.get(this).isReady()
        val ring = when {
            kiteConnected -> Pal.GREEN
            modelReady -> Pal.BLUE
            else -> Pal.LINE
        }
        avatarDisc.background = k.press(k.rounded(Pal.SURFACE, 999f, Pal.alpha(ring, 0.72f), 1.5f), 999f)
    }

    // ------------------------------------------------- Floating Model/Persona Menu

    private fun buildModelOverlay() {
        modelOverlay = FrameLayout(this).apply {
            visibility = View.GONE
            setBackgroundColor(if (Pal.isLight) 0x38000000 else 0x52000000)
            isClickable = true
            setOnClickListener { toggleModelMenu(false) }
        }
        modelCard = k.column().apply {
            background = k.rounded(Pal.MENU_BG, 28f, Pal.LINE, 1f)
            elevation = k.dpf(20)
            isClickable = true
            setPadding(0, k.dp(12), 0, k.dp(12))
        }
        modelOverlay.addView(modelCard, FrameLayout.LayoutParams(k.dp(296), WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
            marginStart = k.dp(56)
            topMargin = k.dp(88)
        })
    }

    private fun populateModelCard() {
        modelCard.removeAllViews()
        val current = Persona.of(prefs.personaName)
        val modelReady = ModelManager.get(this).isReady()
        val backend = (AiEngine.state.value as? AiEngine.State.Ready)?.backend

        // 1. Persona choices (mirrors Gemini's exact check-aligned floating model card)
        for (p in Persona.entries) {
            val active = p == current
            val badge = if (p == Persona.ANALYST && modelReady) "Local" else null
            modelCard.addView(modelMenuRow(
                checked = active,
                title = p.title,
                subtitle = p.tagline,
                pill = badge,
            ) {
                toggleModelMenu(false)
                chat.selectPersona(p)
                refreshTopChrome()
            }, k.lp(MATCH_PARENT))
        }

        // Divider
        modelCard.addView(View(this).apply { setBackgroundColor(Pal.LINE) }, k.lp(MATCH_PARENT, 1).apply {
            marginStart = k.dp(20); marginEnd = k.dp(20); topMargin = k.dp(8); bottomMargin = k.dp(8)
        })

        // 2. Tone selector (exact parallel to Gemini's "Thinking level / High ⌄")
        val toneLabel = when (prefs.tone) {
            Tone.SERIOUS -> "Serious · numbers first"
            Tone.LIGHT -> "Light & clear"
            Tone.MASALA -> "Masala · playful"
        }
        modelCard.addView(k.row(Gravity.CENTER_VERTICAL).apply {
            background = k.press(null, 14f)
            setPadding(k.dp(20), k.dp(13), k.dp(20), k.dp(13))
            addView(View(this@MainActivity), k.lp(k.dp(28), 1))
            val col = k.column()
            col.addView(k.text("Response tone", 16.5f, Pal.TEXT, 400))
            col.addView(k.text(toneLabel, 13.5f, Pal.MUTED).apply { setPadding(0, k.dp(2), 0, 0) })
            addView(col, k.lp(0, WRAP_CONTENT, 1f))
            addView(ImageView(this@MainActivity).apply {
                setImageResource(Icons.res("expand")); Icons.tint(this, Pal.MUTED)
            }, k.lp(k.dp(18), k.dp(18)))
            setOnClickListener {
                val all = Tone.entries
                prefs.tone = all[(all.indexOf(prefs.tone) + 1) % all.size]
                populateModelCard()
            }
        }, k.lp(MATCH_PARENT))

        // 3. On-device model status row (tap → Models & data)
        val modelSub = when {
            modelReady && backend != null -> "On-device · $backend"
            modelReady -> "Ready on this phone"
            else -> "One-time ${DownloadText.bytes(ModelSpec.SIZE_BYTES)} download"
        }
        modelCard.addView(k.row(Gravity.CENTER_VERTICAL).apply {
            background = k.press(null, 14f)
            setPadding(k.dp(20), k.dp(11), k.dp(20), k.dp(13))
            addView(View(this@MainActivity), k.lp(k.dp(28), 1))
            val col = k.column()
            col.addView(k.text(ModelSpec.DISPLAY_NAME, 15.5f, Pal.TEXT, 400))
            col.addView(k.text(modelSub, 13f, Pal.MUTED).apply { setPadding(0, k.dp(2), 0, 0) })
            addView(col, k.lp(0, WRAP_CONTENT, 1f))
            addView(k.text(if (modelReady) "Ready" else "Setup", 12.5f, if (modelReady) Pal.GREEN else Pal.BLUE, 500).apply {
                background = k.rounded(Pal.alpha(if (modelReady) Pal.GREEN else Pal.BLUE, 0.14f), 999f)
                setPadding(k.dp(10), k.dp(4), k.dp(10), k.dp(4))
            })
            setOnClickListener {
                toggleModelMenu(false)
                startActivity(Intent(this@MainActivity, ArtifactsActivity::class.java))
            }
        }, k.lp(MATCH_PARENT))
    }

    private fun modelMenuRow(checked: Boolean, title: String, subtitle: String, pill: String?, onTap: () -> Unit): View =
        k.row(Gravity.TOP).apply {
            background = k.press(null, 14f)
            setPadding(k.dp(20), k.dp(13), k.dp(20), k.dp(13))
            val checkSlot = FrameLayout(this@MainActivity)
            if (checked) {
                checkSlot.addView(ImageView(this@MainActivity).apply {
                    setImageResource(Icons.res("check")); Icons.tint(this, Pal.TEXT)
                }, FrameLayout.LayoutParams(k.dp(18), k.dp(18), Gravity.TOP or Gravity.START).apply { topMargin = k.dp(3) })
            }
            addView(checkSlot, k.lp(k.dp(28), k.dp(24)))

            val col = k.column()
            val titleRow = k.row(Gravity.CENTER_VERTICAL)
            titleRow.addView(k.text(title, 17f, Pal.TEXT, 400))
            if (!pill.isNullOrBlank()) {
                titleRow.addView(k.text(pill, 12.5f, Pal.alpha(Pal.TEXT, 0.9f), 500).apply {
                    background = k.rounded(Pal.ELEV, 999f, Pal.LINE, 1f)
                    setPadding(k.dp(10), k.dp(3), k.dp(10), k.dp(3))
                }, k.lp(WRAP_CONTENT).apply { marginStart = k.dp(10) })
            }
            col.addView(titleRow, k.lp(MATCH_PARENT))
            col.addView(k.text(subtitle, 13.5f, Pal.MUTED).apply { setPadding(0, k.dp(2), 0, 0) })
            addView(col, k.lp(0, WRAP_CONTENT, 1f))
            setOnClickListener { onTap() }
        }

    private fun toggleModelMenu(open: Boolean) {
        if (modelMenuOpen == open) return
        modelMenuOpen = open
        selectorChevron.animate().rotation(if (open) 180f else 0f).setDuration(180).start()
        if (open) {
            chat.hideKeyboard()
            populateModelCard()
            modelOverlay.visibility = View.VISIBLE
            modelOverlay.alpha = 0f
            modelCard.translationY = -k.dpf(10)
            modelCard.scaleX = 0.96f; modelCard.scaleY = 0.96f
            modelOverlay.animate().alpha(1f).setDuration(170).start()
            modelCard.animate().translationY(0f).scaleX(1f).scaleY(1f).setDuration(200).setInterpolator(DecelerateInterpolator(2f)).start()
        } else {
            modelOverlay.animate().alpha(0f).setDuration(140).withEndAction { modelOverlay.visibility = View.GONE }.start()
        }
        syncBackHandler()
    }

    // ------------------------------------------------------------- Drawer & Menus

    private fun drawerPlaces(): List<ChatDrawer.Place> {
        val kite = KiteMcpClient.get(this)
        kite.checkFresh()
        val kiteBadge = when (kite.state.value) {
            is KiteMcpClient.State.Connected -> "Connected" to Pal.GREEN
            KiteMcpClient.State.Expired -> "Reconnect" to Pal.SAFFRON
            else -> "Read-only" to Pal.DIM
        }
        val mp = MarketPack.get(this).state.value
        val marketReady = mp is Artifacts.State.Ready || mp is Artifacts.State.Stale || mp is Artifacts.State.Updating
        val modelReady = ModelManager.get(this).isReady()
        val dataBadge = if (modelReady && marketReady) "Ready" to Pal.GREEN else "Setup" to Pal.BLUE
        val notes = MemoryStore.get(this).playbook.bullets.size
        val memBadge = if (notes > 0) "$notes ${if (notes == 1) "note" else "notes"}" to Pal.MUTED else null

        return listOf(
            ChatDrawer.Place("link", "Kite account", kiteBadge.first, kiteBadge.second) { chat.openKiteDialog() },
            ChatDrawer.Place("sparkle", "Live market tape", "Live", Pal.BLUE) { chat.runCommand("/tape") },
            ChatDrawer.Place("chart", "Market pulse") { chat.runCommand("/pulse") },
            ChatDrawer.Place("refresh", "Sync all data") { chat.runCommand("/sync") },
            ChatDrawer.Place("tune", "What-If calculator") { startActivity(Intent(this, DemoActivity::class.java)) },
            ChatDrawer.Place("layers", "Models & data", dataBadge.first, dataBadge.second) { startActivity(Intent(this, ArtifactsActivity::class.java)) },
            ChatDrawer.Place("bookmark", "Memory", memBadge?.first, memBadge?.second ?: Pal.MUTED) { startActivity(Intent(this, MemoryActivity::class.java)) },
            ChatDrawer.Place("terminal", "Commands & @mentions") { chat.showHelp() },
        )
    }

    private fun openDrawer() {
        toggleModelMenu(false)
        chat.hideKeyboard()
        drawer?.open()
        syncBackHandler()
    }

    private fun overflowMenu() {
        val mm = ModelManager.get(this)
        val memory = MemoryStore.get(this)
        val items = arrayOf(
            "New chat",
            "Clear current chat",
            "Sync all data",
            "Live market tape",
            "Tools (+)",
            "Commands & @mentions",
            "Memory (${memory.playbook.bullets.size} notes)",
            "Models & data",
            "Settings",
            "Delete model (free ${DownloadText.bytes(ModelSpec.SIZE_BYTES)})",
        )
        AlertDialog.Builder(this, Pal.dialogTheme).setItems(items) { _, i ->
            when (i) {
                0 -> chat.newChat()
                1 -> AlertDialog.Builder(this, Pal.dialogTheme)
                    .setTitle("Clear this chat?")
                    .setMessage("Removes all messages and context from the current chat.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Clear") { _, _ -> chat.clearCurrentChat() }.show()
                2 -> chat.runCommand("/sync")
                3 -> chat.runCommand("/tape")
                4 -> chat.openToolsSheet()
                5 -> chat.showHelp()
                6 -> startActivity(Intent(this, MemoryActivity::class.java))
                7 -> startActivity(Intent(this, ArtifactsActivity::class.java))
                8 -> startActivity(Intent(this, SettingsActivity::class.java))
                9 -> AlertDialog.Builder(this, Pal.dialogTheme)
                    .setMessage("Delete the on-device model? You can download it again later.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Delete") { _, _ -> mm.delete(); refreshTopChrome() }.show()
            }
        }.show()
    }

    // ------------------------------------------------------------- Back & Intents

    private fun syncBackHandler() {
        val needIntercept = modelMenuOpen || drawer?.isOpen == true
        if (Build.VERSION.SDK_INT >= 33) {
            if (needIntercept && !backRegistered) {
                val cb = android.window.OnBackInvokedCallback { handleOverlayBack() }
                onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_OVERLAY, cb)
                backCallback = cb; backRegistered = true
            } else if (!needIntercept && backRegistered) {
                (backCallback as? android.window.OnBackInvokedCallback)?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
                backCallback = null; backRegistered = false
            }
        }
    }

    private fun handleOverlayBack(): Boolean {
        if (modelMenuOpen) { toggleModelMenu(false); return true }
        if (drawer?.isOpen == true) { drawer?.close(); return true }
        return false
    }

    @android.annotation.SuppressLint("GestureBackNavigation")
    @Deprecated("Back closes overlays first")
    override fun onBackPressed() {
        if (!handleOverlayBack()) super.onBackPressed()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    private fun handleLaunchIntent(intent: Intent?) {
        intent ?: return
        // this screen is the launcher, so any app can start it: a command, a chat or the microphone is opened only for
        // the app's own requests (debug builds also take them from adb)
        val trusted = BuildConfig.DEBUG || isOwnRequest(intent)
        val chatId = if (trusted) intent.getStringExtra(EXTRA_CHAT_ID) else null
        val prompt = if (trusted) intent.getStringExtra(EXTRA_PROMPT) else null
        val voice = trusted && intent.getBooleanExtra(EXTRA_VOICE, false)
        val eval200 = BuildConfig.DEBUG && intent.getBooleanExtra(EXTRA_EVAL_200, false)
        val evalCount = if (BuildConfig.DEBUG) intent.getIntExtra(EXTRA_EVAL_COUNT, if (eval200) 200 else 0) else 0
        val evalWeb = BuildConfig.DEBUG && intent.getBooleanExtra(EXTRA_EVAL_WEB, false)
        val audit = if (BuildConfig.DEBUG) intent.getStringExtra(EXTRA_AUDIT) else null
        val act: (() -> Unit)? = when {
            !audit.isNullOrBlank() -> { { chat.runArtifactAudit(audit) } }
            evalCount > 0 -> { { chat.runDeviceEval(count = evalCount, enableWebForEval = evalWeb) } }
            !chatId.isNullOrBlank() -> { { chat.openChat(chatId) } }
            !prompt.isNullOrBlank() -> { { chat.runCommand(prompt) } }
            voice -> { { chat.startLive() } }
            else -> null
        }
        // the request is used up only when it runs: if the screen is recreated first (the theme settling on a cold start),
        // the queued run is dropped with the old screen and the new one finds the request still there
        fun consume() = listOf(EXTRA_CHAT_ID, EXTRA_PROMPT, EXTRA_VOICE, EXTRA_EVAL_200, EXTRA_EVAL_COUNT, EXTRA_EVAL_WEB, EXTRA_AUDIT, EXTRA_TOKEN).forEach { intent.removeExtra(it) }
        if (act == null) { consume(); return }
        // it also waits while the chat is still busy starting up (restoring the last chat), for up to three minutes
        fun attempt(tries: Int) {
            if (isFinishing || isDestroyed) return
            if (chat.isBusy && tries < 360) { chat.postDelayed({ attempt(tries + 1) }, 500); return }
            consume(); act()
        }
        chat.post { attempt(0) }
    }

    private fun openTarget(target: String): Boolean {
        runOnUiThread {
            when (target) {
                "demo" -> startActivity(Intent(this, DemoActivity::class.java))
                "settings" -> startActivity(Intent(this, SettingsActivity::class.java))
                "home" -> chat.newChat()
                else -> startActivity(Intent(this, DemoActivity::class.java))
            }
        }
        return target in AppTools.Lists.TARGETS
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == ChatView.MIC_REQUEST) {
            chat.onMicPermission(grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED)
        }
    }

    override fun onPause() { chat.onPause(); super.onPause() }
    override fun onResume() {
        super.onResume()
        Pal.apply(this)
        if (appliedLight != Pal.isLight) {
            recreate()
            return
        }
        refreshTopChrome()
        ModelManager.get(this).refresh()
        chat.onResume()
    }
    override fun onDestroy() {
        if (backRegistered && Build.VERSION.SDK_INT >= 33) {
            (backCallback as? android.window.OnBackInvokedCallback)?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
            backRegistered = false
        }
        chat.release()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_DEMO = "demo"
        const val EXTRA_PROMPT = "prompt"
        const val EXTRA_CHAT_ID = "chat_id"
        const val EXTRA_VOICE = "voice"
        const val EXTRA_EVAL_200 = "eval_200"
        const val EXTRA_EVAL_COUNT = "eval_count"
        const val EXTRA_EVAL_WEB = "eval_web"
        const val EXTRA_AUDIT = "audit"
        private const val EXTRA_TOKEN = "kp_token"
        /** Made fresh in each process and never leaves it, so only the app itself can put it on a request. */
        private val token: String = java.util.UUID.randomUUID().toString()

        /** [intent], marked as the app's own request so its prompt, chat or voice extras are honoured. */
        fun own(intent: Intent): Intent = intent.putExtra(EXTRA_TOKEN, token)
        internal fun isOwnRequest(intent: Intent) = intent.getStringExtra(EXTRA_TOKEN) == token
    }
}
