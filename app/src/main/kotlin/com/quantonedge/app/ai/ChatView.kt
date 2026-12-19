package com.quantonedge.app.ai

import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.view.animation.OvershootInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import com.quantonedge.app.Dreams
import com.quantonedge.app.Fmt
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal
import com.quantonedge.app.Prefs
import com.quantonedge.app.R
import com.quantonedge.app.Stock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import com.quantonedge.app.ai.data.Setup as SU
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.quantonedge.app.ai.ChatFlow.busy
import com.quantonedge.app.ai.ChatFlow.canStop

/**
 * Gemini-style on-device chat. Used full-screen (ChatActivity) and inside the Kite
 * overlay sheet (where it already knows the tapped stock).
 *
 * The view renders one [ChatFlow.Phase] and executes [ChatFlow.Action]s: every way in — typing,
 * pills, /commands, @mentions, retries, the Kite and Web switches — goes through [submit] and the
 * same state machine. Commands need no model; free-form questions use the on-device model.
 */
class ChatView(
    ctx: Context,
    private val prefs: Prefs,
    private val stockProvider: () -> Stock?,
    opener: (String) -> Boolean,
    private val compact: Boolean = false,
) : FrameLayout(ctx) {

    private val k = Kit(ctx)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val mm = ModelManager.get(ctx)
    private val host = PrefsToolHost(prefs, { stockProvider() ?: turnStock ?: kitePortfolio }, opener, { kiteHoldings() })
    /** Real portfolio totals + rows from the last Kite holdings read (memory only). */
    private var kitePortfolio: Stock.Portfolio? = null
    private var kiteRows: List<com.google.gson.JsonObject> = emptyList()
    /** A holding @mentioned in the current message. */
    private var turnStock: Stock? = null
    private var lastPills: List<String> = emptyList()
    /** The tap handler the remembered pills were shown with, so restoring them keeps ↻ re-runs, Resume and Try again working. */
    private var lastPillTap: ((String) -> Unit)? = null
    /** Every question in this chat as a page, so the pill strip can go Back and Forward like a browser. */
    private val pages = PageStack<View>()
    /** What the chat was looking at on a page, put back when the page is revisited. */
    private class PageCtx(val entities: List<StockOntology.Entity>, val shown: ToolEvent?, val call: ToolEvent?, val question: String?)
    private var lastCall: ToolEvent? = null
    private val directTools by lazy { AppTools(host) }
    private val memoryStore = MemoryStore.get(ctx)
    private val web by lazy { WebClient.get(context) }
    private val convo = ConversationContext()
    private val session = ChatSession(ctx.applicationContext, { prefs.personaName }, host, { prefs.tone }, scope,
        webOn = { prefs.webOn }, memory = { q -> memoryStore.select(q) }, commands = { c -> runForModel(c) },
        workingMemory = { convo.promptNote() })
    private val persona get() = Persona.of(prefs.personaName)

    /** Where the chat is right now; the only source of truth for "busy". */
    private var phase = ChatFlow.Phase.IDLE
    private var turnJob: Job? = null
    /** A command waiting for Kite to connect or Web to be switched on; re-run automatically afterwards. */
    private var pending: String? = null
    private var lastKiteLink: ChatFlow.Kite? = null
    /** The saved thread (full-screen chat only); survives the app being closed or killed. */
    /** Every saved chat (full-screen chat only); the one on screen is [store]. */
    val library = if (compact) null else ChatLibrary.get(ctx)
    private var store = library?.store()
    private val transcript = mutableListOf<ChatStore.Entry>()
    /** Memory bullets behind the previous answer, waiting to hear whether the user accepted it. */
    private var awaitingFeedback: Set<Int> = emptySet()

    data class VisualState(val inThread: Boolean, val loading: Boolean, val taskMode: Boolean)

    /** Notifies the host activity when visual chrome changes (ambient aurora, top-bar pills, chat/task mode). */
    var onVisualState: ((VisualState) -> Unit)? = null
    /** Notifies the host activity when Kite/Web/Persona/Model status changes. */
    var onChromeChanged: (() -> Unit)? = null

    val kiteConnected get() = kite.connected
    val kiteUserName get() = (kite.state.value as? KiteMcpClient.State.Connected)?.name
    val isWebOn get() = prefs.webOn
    val currentPersona get() = persona
    val isTaskMode get() = taskMode

    fun openKiteDialog() = onKitePill(kite.state.value)
    fun toggleWebAccess() = onWebPill()
    fun selectPersona(p: Persona) = choosePersona(p)
    fun openToolsSheet() = tools()

    private var taskMode = false
    private var moreIdeasOpen = false
    private var composerExpanded = false

    private val list = k.column().apply { setPadding(k.dp(if (compact) 16 else 24), k.dp(if (compact) 10 else 16), k.dp(if (compact) 16 else 24), k.dp(28)) }
    private val scroll = ScrollView(ctx).apply { isVerticalScrollBarEnabled = false; isFillViewport = true; addView(list) }
    /** The list above the input while a /command is being typed: each match with its description, or the matched command's usage. */
    private val suggestBox = k.column().apply { visibility = GONE; setPadding(k.dp(14), 0, k.dp(14), k.dp(6)) }
    /** A scroll view that never grows taller than ~40% of the screen, so the chat stays visible above the list. */
    private val suggestScroll = object : ScrollView(ctx) {
        override fun onMeasure(w: Int, h: Int) = super.onMeasure(w, MeasureSpec.makeMeasureSpec((resources.displayMetrics.heightPixels * 0.4).toInt(), MeasureSpec.AT_MOST))
    }.apply { isVerticalScrollBarEnabled = true; isScrollbarFadingEnabled = false; isFillViewport = false }
    private val pillRow = k.row().apply { setPadding(k.dp(18), k.dp(4), k.dp(18), k.dp(10)) }
    private val pills = HorizontalScrollView(ctx).apply {
        isHorizontalScrollBarEnabled = false
        addView(pillRow)
    }
    private val modeRow = k.row(Gravity.CENTER).apply {
        setPadding(k.dp(16), k.dp(2), k.dp(16), k.dp(14))
    }
    private val chatModeBtn = k.text("Chat", 14.5f, Pal.TEXT, 500)
    private val taskModeBtn = k.text("Task", 14.5f, Pal.alpha(Pal.TEXT, 0.78f), 500)
    private val composerCard by lazy { ComposerLayout(context, k) }
    private val plusDot = View(ctx)
    private val input = EditText(ctx)
    private val send = ImageView(ctx)
    private val micBtn by lazy { Icons.button(context, k, "mic", Pal.alpha(Pal.TEXT, 0.9f), "Dictate", 21, 44) { dictate() } }
    private val liveBtn by lazy {
        Icons.button(context, k, "live", 0xFFFFFFFF.toInt(), "Talk (hands-free voice)", 21, 44) { startLive() }.apply {
            background = k.press(k.rounded(Pal.LIVE_CHAT_BG, 999f), 999f)
        }
    }
    /** The input bar's wrapper and the chat column, so voice can swap its dock in for the bar. */
    private var inputWrap: View? = null
    private var chatCol: LinearLayout? = null
    private var messageCount = 0
    private var shownState: String? = null

    private val kite by lazy { KiteMcpClient.get(context) }
    // declared before init: init -> refreshTickers() reads it (a lazy declared later is still null there)
    private val watch by lazy { WatchStore.get(context) }
    private val refresher by lazy { com.quantonedge.app.ai.data.Refresher(context) }
    private fun topPill() = k.text("", 12f, Pal.MUTED, 500).apply { setPadding(k.dp(12), k.dp(6), k.dp(12), k.dp(6)); maxLines = 1 }
    private val kitePill by lazy { topPill() }
    private val webPill by lazy { topPill() }
    private val kitePillRow by lazy {
        k.row(Gravity.CENTER).apply {
            setPadding(k.dp(12), k.dp(6), k.dp(12), 0)
            addView(kitePill); addView(webPill, k.lp(WRAP_CONTENT).apply { marginStart = k.dp(8) })
        }
    }
    /** Floating circular scroll-to-bottom ↓ button (exact Gemini 4 Neon in-thread scroll affordance). */
    private val scrollDownBtn by lazy {
        ImageView(context).apply {
            setImageResource(Icons.res("send"))
            rotation = 180f
            Icons.tint(this, Pal.TEXT)
            val pad = k.dp(10); setPadding(pad, pad, pad, pad)
            scaleType = ImageView.ScaleType.FIT_CENTER
            background = k.press(k.rounded(Pal.MENU_BG, 999f, Pal.LINE, 1f), 999f)
            elevation = k.dpf(6)
            contentDescription = "Scroll to bottom"
            visibility = GONE
            alpha = 0f
            setOnClickListener { scrollToEnd() }
        }
    }

    init {
        if (compact) setBackgroundColor(Pal.BG)
        val col = k.column().also { chatCol = it }
        if (compact) {
            col.addView(HorizontalScrollView(ctx).apply { isHorizontalScrollBarEnabled = false; isFillViewport = true; addView(kitePillRow) }, k.lp(MATCH_PARENT))
        }
        val scrollWrap = FrameLayout(ctx).apply {
            addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(scrollDownBtn, FrameLayout.LayoutParams(k.dp(40), k.dp(40), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                bottomMargin = k.dp(10)
            })
        }
        scroll.viewTreeObserver.addOnScrollChangedListener { updateScrollDownButton() }
        col.addView(scrollWrap, k.lp(MATCH_PARENT, 0, 1f))
        col.addView(suggestBox, k.lp(MATCH_PARENT))
        col.addView(pills, k.lp(MATCH_PARENT))
        if (!compact) col.addView(buildModeToggle(), k.lp(MATCH_PARENT))
        col.addView(buildInputBar().also { inputWrap = it }, k.lp(MATCH_PARENT))
        addView(col, LayoutParams(MATCH_PARENT, MATCH_PARENT))

        refreshTickers()
        StockOntology.init(ctx)
        scope.launch(Dispatchers.IO) {
            val pack = com.quantonedge.app.ai.data.MarketPack.get(ctx)
            val names = runCatching { pack.names() }.getOrDefault(emptyMap())
            val sectors = runCatching { pack.sectors()?.members }.getOrNull().orEmpty()
            StockOntology.syncMarket(names, sectors, kite.knownSymbols, watch.symbols)
        }
        restore()
        // the refresh schedule: due work runs now and every 15 minutes while the chat is open (evening data arrives by itself)
        scope.launch { while (true) { autoRefresh(); kotlinx.coroutines.delay(15 * 60_000L) } }
        renderWebPill()
        scope.launch {
            mm.state.combine(AiEngine.state) { m, e -> m to e }.collect { (m, e) -> onState(m, e) }
        }
        scope.launch { kite.state.collect { onKiteState(it) } }
        mm.refresh()
        emitVisualState()
    }

    val isBusy get() = phase.busy
    fun currentVisualState() = VisualState(inThread = messageCount > 0, loading = phase.busy, taskMode = taskMode)

    private fun emitVisualState() {
        val inThread = messageCount > 0
        if (!compact) modeRow.visibility = if (!inThread && live == null && suggestBox.visibility != VISIBLE) VISIBLE else GONE
        updateInputButtons()
        updateScrollDownButton()
        onVisualState?.invoke(currentVisualState())
    }

    private fun updateScrollDownButton() {
        val show = messageCount > 0 && !phase.busy && list.height > scroll.height + k.dp(200) &&
            (list.height - (scroll.scrollY + scroll.height)) > k.dp(140)
        if (show && scrollDownBtn.visibility != VISIBLE) {
            scrollDownBtn.visibility = VISIBLE
            scrollDownBtn.animate().alpha(1f).setDuration(180).start()
        } else if (!show && scrollDownBtn.visibility == VISIBLE) {
            scrollDownBtn.animate().alpha(0f).setDuration(150).withEndAction { scrollDownBtn.visibility = GONE }.start()
        }
    }

    private fun buildModeToggle(): View {
        fun style(btn: TextView, active: Boolean) {
            btn.setPadding(k.dp(18), k.dp(7), k.dp(18), k.dp(7))
            btn.setTextColor(if (active) Pal.TEXT else Pal.alpha(Pal.TEXT, 0.72f))
            btn.background = if (active) k.press(k.rounded(Pal.ELEV, 999f, Pal.LINE, 1f), 999f) else k.press(null, 999f)
        }
        fun apply(task: Boolean) {
            if (taskMode == task) return
            taskMode = task; moreIdeasOpen = false
            style(chatModeBtn, !task); style(taskModeBtn, task)
            input.hint = hint()
            liveBtn.background = k.press(k.rounded(if (task) Pal.LIVE_TASK_BG else Pal.LIVE_CHAT_BG, 999f), 999f)
            if (messageCount == 0) { shownState = null; onState(mm.state.value, AiEngine.state.value) }
            emitVisualState()
        }
        style(chatModeBtn, true); style(taskModeBtn, false)
        chatModeBtn.setOnClickListener { apply(false) }
        taskModeBtn.setOnClickListener { apply(true) }
        modeRow.addView(chatModeBtn)
        modeRow.addView(taskModeBtn, k.lp(WRAP_CONTENT).apply { marginStart = k.dp(8) })
        return modeRow
    }

    // ------------------------------------------------------------ state machine

    private fun dispatch(e: ChatFlow.Ev) {
        val before = phase
        phase = ChatFlow.next(phase, e)
        if (phase == before) return
        if (phase.busy != before.busy) setWorking(phase.busy)
        input.hint = hint()
    }

    private fun hint() = when {
        phase == ChatFlow.Phase.NEEDS_MODEL -> "Type / for commands"
        taskMode -> "Describe a task…"
        else -> "Ask QuantOnEdge"
    }

    private fun env() = ChatFlow.Env(mm.isReady(), kite.link, prefs.webOn, readyArtifacts())

    /** Artifacts installed on the phone, for the dependency check before a command runs. */
    private fun readyArtifacts(): Set<String> = buildSet {
        if (com.quantonedge.app.ai.data.MarketPack.get(context).state.value.let { it is com.quantonedge.app.ai.data.Artifacts.State.Ready || it is com.quantonedge.app.ai.data.Artifacts.State.Stale || it is com.quantonedge.app.ai.data.Artifacts.State.Updating }) add("market")
        if (com.quantonedge.app.ai.data.KnowledgePack.get(context).ready()) add("knowledge")
    }

    /** A turn ended (answer, error or stop): settle the phase and bring the pills back. */
    private fun finishTurn(ev: ChatFlow.Ev = ChatFlow.Ev.Finished) {
        if (voiceAwaiting) { voiceAwaiting = false; val t = lastDoneText; post { live?.answer(t.ifBlank { "Done — it's in the chat." }) } }
        dispatch(ev)
        if (!mm.isReady()) dispatch(ChatFlow.Ev.ModelMissing)
    }

    /** Called by the host when the screen comes back: a Kite login may have lapsed while away. */
    fun onResume() {
        live?.resume()
        refreshTickers()
        if (refreshedAt > 0 && System.currentTimeMillis() - refreshedAt > 60_000) autoRefresh()
        kite.checkFresh()
        renderWebPill()
    }

    // ---------------------------------------------------- Kite (MCP) pill

    private fun onKiteState(s: KiteMcpClient.State) {
        renderKitePill(s)
        updatePlusDot()
        onChromeChanged?.invoke()
        val link = kite.link
        val changed = lastKiteLink != null && lastKiteLink != link
        lastKiteLink = link
        if (changed) session.invalidate()                    // tools and prompt differ; the thread itself is kept
        if (s is KiteMcpClient.State.Connected) {
            preloadKite()
            val p = pending
            if (p != null && ChatFlow.route(p, env()) !is ChatFlow.Action.EnableWeb) { pending = null; post { submit(p) } }
            else if (messageCount == 0) { shownState = null; onState(mm.state.value, AiEngine.state.value) }
        } else if (changed && messageCount == 0) { shownState = null; onState(mm.state.value, AiEngine.state.value) }
    }

    private fun stylePill(pill: TextView, label: String, color: Int, onTap: () -> Unit) {
        pill.text = label; pill.setTextColor(color)
        pill.background = k.press(k.rounded(Pal.alpha(color, 0.12f), 999f, Pal.alpha(color, 0.5f)), 999f)
        pill.setOnClickListener { onTap() }
    }

    private fun renderKitePill(s: KiteMcpClient.State) {
        val (label, color) = when (s) {
            is KiteMcpClient.State.Connected -> "●  Kite connected" + (s.name?.let { " · $it" } ?: "") to Pal.GREEN
            KiteMcpClient.State.Connecting -> "Connecting to Kite…" to Pal.MUTED
            is KiteMcpClient.State.WaitingForBrowser -> "Finish login on Zerodha's page · tap to reopen" to Pal.SAFFRON
            is KiteMcpClient.State.Failed -> "Kite: ${s.message.take(48)} · tap to retry" to Pal.RED
            KiteMcpClient.State.Expired -> "↻  Kite login expired · reconnect" to Pal.SAFFRON
            KiteMcpClient.State.Off -> "＋  Connect Kite (read-only)" to Pal.BLUE
        }
        stylePill(kitePill, label, color) { onKitePill(kite.state.value) }
        kitePill.alpha = 0f; kitePill.animate().alpha(1f).setDuration(250).start()
    }

    private fun renderWebPill() {
        if (prefs.webOn) stylePill(webPill, "🌐  Web on", Pal.GREEN) { onWebPill() }
        else stylePill(webPill, "🌐  Web off", Pal.MUTED) { onWebPill() }
        updatePlusDot()
        onChromeChanged?.invoke()
    }

    private fun updatePlusDot() {
        plusDot.visibility = if (prefs.webOn || kite.connected) VISIBLE else GONE
    }

    private fun dialog() = android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)

    /**
     * Web access is asked for once, in the chat itself — like any permission. After "Allow" it is
     * never asked again; the switch lives in Settings.
     */
    private fun onWebPill() {
        if (prefs.webOn) openSettings() else askWeb(null)
    }

    private fun openSettings() {
        runCatching { context.startActivity(android.content.Intent(context, com.quantonedge.app.SettingsActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    private fun askWeb(question: String?) {
        if (phase.busy) return
        startThread(); setPills(emptyList())
        if (question != null) addUser(question)
        newBot().done((if (question != null) "**$question** needs web access.\n\n" else "") + WEB_EXPLAINER, null, null, chips = listOf(
            "Allow web access" to { setWeb(true) },
            "Not now" to { pending = null; restorePills() }))
        scrollToEnd()
    }

    private fun setWeb(on: Boolean) {
        prefs.webOn = on
        session.invalidate()
        renderWebPill()
        val p = pending
        if (on && p != null) { pending = null; submit(p) }
        else if (on) say("", "Web access is on. You can switch it off any time in **Settings → AI chat**.", listOf("Open Settings" to { openSettings() }))
        if (messageCount == 0) { shownState = null; onState(mm.state.value, AiEngine.state.value) }
    }

    private fun onKitePill(s: KiteMcpClient.State) {
        when (s) {
            is KiteMcpClient.State.Connected -> dialog()
                .setTitle("Kite connected (read-only)")
                .setMessage("The chat can read your holdings, positions, margins and orders to daydream on real numbers. It can never place, modify or cancel orders.")
                .setNegativeButton("Keep", null)
                .setPositiveButton("Disconnect") { _, _ -> kite.disconnect(); kitePortfolio = null; kiteRows = emptyList() }.show()
            is KiteMcpClient.State.WaitingForBrowser -> openUrl(s.url)
            KiteMcpClient.State.Connecting -> Unit
            KiteMcpClient.State.Expired -> scope.launch { kite.connect(::openUrl) }      // already agreed once: straight to Zerodha's page
            else -> dialog()
                .setTitle("Connect Zerodha Kite?")
                .setMessage("Uses Zerodha's official Kite MCP (mcp.kite.trade). You sign in on Zerodha's own page in your browser — if you're already logged in to Kite there, it's one tap. The app never sees your password.\n\n• Read-only: holdings, positions, margins, orders\n• Every order/GTT tool is blocked in code\n• Data comes from Zerodha to this phone and is used only by the on-device AI\n• Expires daily; reconnect is one tap")
                .setNegativeButton("Not now") { _, _ -> pending = null }
                .setPositiveButton("Connect") { _, _ -> scope.launch { kite.connect(::openUrl) } }.show()
        }
    }

    private fun openUrl(url: String) {
        runCatching {
            context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    /** The tapped stock changed (overlay): a fresh, unsaved thread. */
    fun onStockChanged() { resetThread(); store?.clear() }

    private fun resetThread() {
        turnJob?.cancel(); pillJobCancel()
        session.reset(); messageCount = 0; shownState = null; pending = null; moreIdeasOpen = false
        lastCall = null; lastShown = null; lastQuestion = null; awaitingFeedback = emptySet()
        transcript.clear(); pages.clear()
        dispatch(ChatFlow.Ev.Reset)
        onState(mm.state.value, AiEngine.state.value)
        emitVisualState()
    }

    private fun ctxFile() = java.io.File(context.filesDir, "ctx_${library?.current ?: "default"}.json")

    /** A new chat; the one before stays in the drawer. */
    fun newChat() {
        val had = transcript.isNotEmpty()
        activeEntities = emptyList()
        convo.reset()
        synchronized(toolCache) { toolCache.clear() }
        resetThread()
        library?.let { l -> if (had || l.meta(l.current) != null) l.startNew(); store = l.store() }
        setPills(emptyList(), remember = false)
    }

    /** Clears the current chat's messages, saved transcript and working context cleanly. */
    fun clearCurrentChat() {
        val curId = library?.current
        activeEntities = emptyList()
        convo.reset()
        synchronized(toolCache) { toolCache.clear() }
        store?.clear()
        runCatching { ctxFile().delete() }
        if (curId != null && library != null) {
            library.delete(curId)
            library.startNew()
            store = library.store()
        }
        resetThread()
        setPills(emptyList(), remember = false)
    }

    /** Opens a saved chat from the drawer, exactly as it was. */
    fun openChat(id: String) {
        val l = library ?: return
        if (id == l.current && transcript.isNotEmpty()) return
        resetThread()
        l.current = id; store = l.store(id)
        convo.loadFrom(ctxFile())
        restore(); scrollToEnd()
    }

    /** Deletes a saved chat (the drawer asks first); deleting the open one starts a new chat. */
    fun deleteChat(id: String) {
        val l = library ?: return
        val open = id == l.current
        l.delete(id)
        runCatching { java.io.File(context.filesDir, "ctx_$id.json").delete() }
        if (open) { activeEntities = emptyList(); convo.reset(); resetThread(); l.startNew(); store = l.store() }
    }

    /** Runs a command or question triggered externally (e.g. from a Home quick-launch chip). */
    /** A prompt from outside the chat (a launcher shortcut, a notification, adb). While the app is still starting up or
     *  answering, submit() would drop it, so it waits for the chat to be idle (up to 30 s) instead of being lost. */
    fun runCommand(text: String, waited: Int = 0) {
        if (text.isBlank()) return
        // a cold start can be busy loading the model and market data for a while; wait up to 3 minutes,
        // and if it is still busy, leave the text in the box to send rather than dropping it
        if (phase.busy && waited < 360) { postDelayed({ runCommand(text, waited + 1) }, 500); return }
        if (phase.busy) { input.setText(text); input.setSelection(text.length); return }
        submit(text)
    }

    /** Debug-only: runs the 200- or 1000-query live on-device evaluation harness via ADB intent and posts the scorecard. */
    fun runDeviceEval(count: Int = 200, enableWebForEval: Boolean = false) {
        if (!com.quantonedge.app.BuildConfig.DEBUG || phase.busy) return
        val target = count.coerceIn(50, 1200)
        val prevWeb = prefs.webOn
        if (enableWebForEval && !prevWeb) { prefs.webOn = true; renderWebPill() }
        synchronized(toolCache) { toolCache.clear() }
        startThread(); setPills(emptyList()); addUser("🧪 $target-query live Bloomberg on-device evaluation")
        val bot = newBot(); bot.status("Running $target live queries on this phone…"); scrollToEnd()
        dispatch(ChatFlow.Ev.StartApp)
        turnJob = scope.launch {
            try {
                // Ensure NSE market names are synced into StockOntology before query #1
                withContext(Dispatchers.IO) {
                    val pack = com.quantonedge.app.ai.data.MarketPack.get(context)
                    val names = runCatching { pack.names() }.getOrDefault(emptyMap())
                    val sectors = runCatching { pack.sectors()?.members }.getOrNull().orEmpty()
                    StockOntology.syncMarket(names, sectors, kite.knownSymbols, watch.symbols)
                }
                val report = DeviceEvalRunner.run(context, ::env, { cmd -> runForModel(cmd) }, targetCount = target) { msg ->
                    post { bot.status(msg) }
                }
                bot.done(report, null, null, question = "$target-query live evaluation")
                finishTurn(); scrollToEnd()
            } catch (c: CancellationException) {
                withContext(NonCancellable) { bot.done("(evaluation stopped)", null, null); finishTurn(ChatFlow.Ev.Stopped) }
            } finally {
                if (enableWebForEval && prefs.webOn != prevWeb) { prefs.webOn = prevWeb; renderWebPill() }
            }
        }
    }

    /** Debug-only: runs every catalogued visual's command live and checks each one really draws (see [ArtifactAudit]). */
    fun runArtifactAudit(filter: String) {
        if (!com.quantonedge.app.BuildConfig.DEBUG || phase.busy) return
        val prevWeb = prefs.webOn
        if (!prevWeb) { prefs.webOn = true; renderWebPill() }
        synchronized(toolCache) { toolCache.clear() }
        startThread(); setPills(emptyList()); addUser("Visual audit · $filter")
        val bot = newBot(); bot.status("Running every catalogued visual live on this phone…"); scrollToEnd()
        dispatch(ChatFlow.Ev.StartApp)
        turnJob = scope.launch {
            try {
                val report = ArtifactAudit.run(context, filter, { cmd -> runForModel(cmd, bypassCache = true) }, { ev -> ResultCards.drawn(context, k, ev.name, ev.resultJson) }) { msg -> post { bot.status(msg) } }
                bot.done(report, null, null, question = "Visual audit · $filter")
                finishTurn(); scrollToEnd()
            } catch (c: CancellationException) {
                withContext(NonCancellable) { bot.done("(audit stopped)", null, null); finishTurn(ChatFlow.Ev.Stopped) }
            } finally {
                if (prefs.webOn != prevWeb) { prefs.webOn = prevWeb; renderWebPill() }
            }
        }
    }

    /** The open chat's id, for the drawer's highlight. */
    val currentChat get() = library?.current

    fun release() {
        if (Tickers.onTap === onTickerTap) Tickers.onTap = null
        if (Tickers.onEntityTap === onEntityTap) Tickers.onEntityTap = null
        if (Actions.onRun === onActionRun) Actions.onRun = null
        dictation?.cancel(); dictation = null
        live?.end(); live = null
        Speaker.stop()
        backOff()
        turnJob?.cancel(); pillJobCancel(); session.close()
        VizView.destroyIn(list)
        scope.cancel()
    }

    // ================================================================ states

    private fun onState(m: ModelManager.State, e: AiEngine.State) {
        onChromeChanged?.invoke()
        if (m !is ModelManager.State.Ready) {
            dispatch(ChatFlow.Ev.ModelMissing)
            // Keep the calm neutral Gemini empty state when no model is downloaded yet unless actively downloading;
            // tapping setup or downloading shows the live progress card.
            if (messageCount == 0) {
                if (m is ModelManager.State.Downloading || m is ModelManager.State.Verifying || m is ModelManager.State.Failed || m is ModelManager.State.NotEnoughSpace) showModelCard(m)
                else showOnce("greeting:$taskMode:$moreIdeasOpen:nomodel") { greeting(null, modelMissing = true) }
            } else updateModelCard(m)
            return
        }
        dispatch(ChatFlow.Ev.ModelReady)
        if (messageCount > 0) return
        if (e is AiEngine.State.Failed) showOnce("failed:$taskMode") { greeting(error = e.message) }
        else showOnce("greeting:$taskMode:$moreIdeasOpen") { greeting(null) }
    }

    private fun showOnce(key: String, build: () -> Unit) {
        if (shownState == key) return
        shownState = key
        VizView.destroyIn(list); list.removeAllViews(); build()
    }

    /** First message of a thread: clear the greeting / model card. */
    private fun startThread() {
        if (messageCount == 0) { VizView.destroyIn(list); list.removeAllViews(); list.gravity = Gravity.NO_GRAVITY; shownState = "chat" }
        messageCount++
        emitVisualState()
    }

    private fun newBot() = BotMessage().also { it.why = turnWhy; list.addView(it.root, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }); it.appear() }

    /** How the next request arrived when it wasn't typed ("pill:…", "action", "ticker:…", "starter"); see [Methods.why]. */
    private var via: String? = null
    /** Why the current turn's replies exist, shown in each reply's "How this was made" panel. */
    private var turnWhy: String? = null

    /** Bring back the saved thread, with its cards, exactly as it was. */
    private fun restore() {
        convo.loadFrom(ctxFile())
        activeEntities = convo.recentEntities.take(6)
        val saved = store?.load().orEmpty()
        if (saved.isEmpty()) return
        VizView.destroyIn(list); list.removeAllViews()
        list.gravity = Gravity.NO_GRAVITY; shownState = "chat"
        for ((i, e) in saved.withIndex()) {
            messageCount++
            // a plan's steps and its wrap-up are one page, under the question that started the plan
            val before = saved.getOrNull(i - 1)
            if (e.plan != null) { if (before?.plan != e.plan) addUser(e.plan, animate = false) }
            else if (before?.plan != e.question) addUser(e.question, animate = false)
            val bot = BotMessage().also { list.addView(it.root, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }) }
            val ev = if (e.tool != null && e.json != null) ToolEvent(e.tool, "", true, e.json) else null
            ev?.let { bot.card(it) }
            bot.done(e.answer, null, null, question = e.question, restored = true, step = e.plan != null)
            session.record(e.question, e.answer, seenByModel = true)
            if (ev != null) { lastShown = ev; if (ev.name == "kite_account") rememberKite(if (e.json!!.contains("\"holdings\"")) "holdings" else "", e.json) }
            lastQuestion = e.question
            if (e.plan == null) pages.latest?.let { p ->
                val ents = (StockOntology.findInText(e.question, Tickers.known).map { it.entity } + (ev?.let { StockOntology.realizeFromTool(it.name, it.resultJson, e.question) } ?: emptyList())).distinctBy { it.id }.take(6)
                p.context = PageCtx(ents, ev, null, e.question); p.about = ents.take(3).map { it.shortName }
            }
        }
        transcript += saved
        emitVisualState()
        post { showFollowUps(useModel = false); scroll.post { scroll.scrollTo(0, list.bottom) } }
    }

    /** One finished exchange: tell the session (so the model knows) and save it. */
    private fun remember(question: String, answer: String, event: ToolEvent?, seenByModel: Boolean, plan: String? = null) {
        session.record(question, answer, seenByModel)
        transcript += ChatStore.Entry(question, answer, event?.takeIf { it.ok }?.name, event?.takeIf { it.ok }?.resultJson, plan)
        while (transcript.size > ChatStore.MAX) transcript.removeAt(0)
        store?.save(transcript)
        library?.let { l -> transcript.firstOrNull()?.let { l.touch(l.current, it.question, transcript.size) } }
    }

    // --------------------------------------------------------------- greeting

    private fun greeting(error: String?, modelMissing: Boolean = false) {
        val s = stockProvider()
        list.gravity = Gravity.CENTER_HORIZONTAL
        if (!compact) list.addView(View(context), k.lp(MATCH_PARENT, 0, 1.1f))

        // Centered 4-point expressive sparkle (exact Gemini neutral zero-state)
        val spark = GeminiSparkleView(context)
        val sparkSize = k.dp(if (compact) 36 else 44)
        list.addView(spark, k.lp(sparkSize, sparkSize).apply { gravity = Gravity.CENTER_HORIZONTAL })
        spark.alpha = 0f; spark.scaleX = 0.72f; spark.scaleY = 0.72f
        spark.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(460).setInterpolator(DecelerateInterpolator(2f)).start()

        val firstName = kiteUserName?.trim()?.substringBefore(' ')?.takeIf { it.length in 2..18 }
        val headline = when {
            s is Stock.Portfolio -> "Explore your portfolio"
            s != null -> "Explore ${s.name}"
            taskMode -> "Let's clear your plate"
            firstName != null -> "Let's jump in, $firstName"
            else -> "Let's jump in"
        }
        val hi = k.text(headline, if (compact) 23f else 28f, Pal.TEXT, 400).apply {
            gravity = Gravity.CENTER; setLineSpacing(0f, 1.18f)
        }
        list.addView(hi, k.lp(MATCH_PARENT).apply { topMargin = k.dp(18) })

        if (error != null) {
            list.addView(k.text("⚠️ $error", 13f, Pal.RED).apply {
                gravity = Gravity.CENTER; setPadding(k.dp(8), k.dp(10), k.dp(8), 0)
            }, k.lp(MATCH_PARENT))
        }

        if (!compact) list.addView(View(context), k.lp(MATCH_PARENT, 0, 0.9f))

        // Clean vertical 3-item monochrome-icon starter list (exact Gemini rhythm: 48dp rows, thin icons, "More ideas")
        if (s == null) {
            val allIdeas: List<Triple<String, String, String>> = if (taskMode) {
                listOf(
                    Triple("sparkle", "Open live anomaly & signal tape (NSE + BSE)", "/tape"),
                    Triple("search", "Scan high-delivery institutional accumulation", "/delivery"),
                    Triple("check", "Audit my portfolio health score & red flags", "/healthscore"),
                    Triple("refresh", "Sync all market history, ontology & data packs", "/sync"),
                    Triple("pin", "Run 1,000-path Monte Carlo wealth simulation", "/montecarlo 10 25000"),
                    Triple("edit", "Read live NSE & BSE corporate filings wire", "/bse"),
                )
            } else {
                val base = Asks.starters(kite.knownSymbols.map { it.uppercase() }, watch.symbols.map { it.uppercase() }, kite.connected)
                val icons = listOf("sparkle", "search", "edit", "refresh", "pin", "check")
                base.take(6).mapIndexed { i, st -> Triple(icons[i % icons.size], st.text, st.run) }
            }
            val shown = if (moreIdeasOpen) allIdeas else allIdeas.take(3)
            val rows = k.column().apply { setPadding(k.dp(12), k.dp(16), k.dp(12), k.dp(8)) }
            val iconTint = Pal.alpha(Pal.TEXT, 0.82f)
            for ((iconName, label, cmd) in shown) {
                rows.addView(k.row().apply {
                    background = k.press(null, 14f)
                    setPadding(k.dp(8), k.dp(12), k.dp(8), k.dp(12))
                    addView(ImageView(context).apply {
                        setImageResource(Icons.res(iconName)); Icons.tint(this, iconTint)
                    }, k.lp(k.dp(20), k.dp(20)).apply { marginEnd = k.dp(16) })
                    addView(k.text(label, 16f, Pal.TEXT, 400).apply {
                        maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END; setLineSpacing(0f, 1.25f)
                    }, k.lp(0, WRAP_CONTENT, 1f))
                    setOnClickListener { via = "starter"; runAction(cmd) }
                }, k.lp(MATCH_PARENT))
            }
            if (allIdeas.size > 3) {
                rows.addView(k.row().apply {
                    background = k.press(null, 14f)
                    setPadding(k.dp(8), k.dp(11), k.dp(8), k.dp(11))
                    addView(ImageView(context).apply {
                        setImageResource(Icons.res("expand")); Icons.tint(this, Pal.MUTED)
                        rotation = if (moreIdeasOpen) 180f else 0f
                    }, k.lp(k.dp(20), k.dp(20)).apply { marginEnd = k.dp(16) })
                    addView(k.text(if (moreIdeasOpen) "Fewer ideas" else "More ideas", 15.5f, Pal.MUTED, 400))
                    setOnClickListener {
                        moreIdeasOpen = !moreIdeasOpen
                        shownState = null; onState(mm.state.value, AiEngine.state.value)
                    }
                }, k.lp(MATCH_PARENT))
            }
            if (modelMissing || !setupDone()) {
                rows.addView(k.row().apply {
                    background = k.press(k.rounded(Pal.SURFACE, 999f, Pal.LINE), 999f)
                    setPadding(k.dp(14), k.dp(9), k.dp(14), k.dp(9))
                    addView(k.text(if (modelMissing) "Download on-device AI (${DownloadText.bytes(ModelSpec.SIZE_BYTES)})" else "Complete 1-tap setup · market data & AI", 13f, Pal.BLUE, 500))
                    setOnClickListener { via = "starter"; runAction("/setup") }
                }, k.lp(WRAP_CONTENT).apply { topMargin = k.dp(12); marginStart = k.dp(8) })
            }
            list.addView(rows, k.lp(MATCH_PARENT))
        }
        hi.alpha = 0f; hi.translationY = k.dpf(10)
        hi.animate().alpha(1f).translationY(0f).setStartDelay(100L).setDuration(380).setInterpolator(DecelerateInterpolator(2f)).start()
        setPills(if (s == null) emptyList() else suggestions(s).map { (icon, label) -> "$icon  $label" })
    }

    private fun choosePersona(p: Persona) {
        val apply = {
            prefs.personaName = p.name; prefs.disclaimerSeen = true; session.invalidate()
            onChromeChanged?.invoke()
            if (messageCount == 0) { shownState = null; onState(mm.state.value, AiEngine.state.value) }
        }
        if (p != Persona.ANALYST && !prefs.disclaimerSeen) android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle("${p.icon}  ${p.title}").setMessage(p.tagline + "\n\n" + Persona.DISCLAIMER + "\n\nIt will never tell you to buy, sell or hold a security.")
            .setNegativeButton("Cancel", null).setPositiveButton("I understand") { _, _ -> apply() }.show()
        else apply()
    }

    private fun suggestions(s: Stock?): List<Pair<String, String>> = if (s == null && persona != Persona.ANALYST)
        persona.starters.map { persona.icon to it }
    else if (s == null && kite.connected) listOf(
        "📊" to "/holdings",
        "📉" to "/chart " + (kite.knownSymbols.firstOrNull() ?: "INFY"),
        "📈" to "How is my portfolio doing?",
        "🧾" to "/fd 3",
        "🎯" to "/goal 1 crore",
        "💰" to "/tax",
    ) else when (s) {
        is Stock.Holding -> listOf(
            "📈" to "What if ${s.name} goes up 20%?",
            "🧾" to "Did I beat an FD? I've held it 2 years",
            "💰" to "How much would I get in hand if I sell today?",
            "🎯" to "When could this become ₹${Fmt.money(Dreams.niceCeil(s.current * 2), true)}?",
        )
        is Stock.Quote -> listOf(
            "📈" to "If I put ₹50,000 in ${s.name} and it goes up 15%?",
            "⏳" to "₹1 lakh in ${s.name} at 15% a year for 10 years?",
            "🤔" to "What if I had bought it 30% cheaper?",
            "🌾" to "Explain the gains in desi maths",
        )
        is Stock.Portfolio -> listOf(
            "📉" to "What happens to my portfolio if the market falls 20%?",
            "🧾" to "Did my portfolio beat an FD over 3 years?",
            "🎯" to "How long to reach ₹1 crore at 12% a year?",
            "💰" to "Tax if I booked all my profit today?",
        )
        null -> listOf(
            "🔗" to "Connect Kite to chat about your real portfolio",
            "⏳" to "What does ₹1 lakh become at 12% a year for 10 years?",
            "📈" to "A stock at ₹1,450 — I own 250 at ₹1,200. What if it goes up 15%?",
            "🎯" to "How long to turn ₹10 lakh into ₹1 crore?",
            "⚙️" to "Set my FD rate to 7%",
        )
    }

    // ------------------------------------------------------------ model card

    private fun showModelCard(m: ModelManager.State) {
        val key = "model:" + m::class.simpleName
        if (shownState != key) {
            shownState = key
            list.removeAllViews(); list.gravity = Gravity.NO_GRAVITY
            list.addView(k.space(if (compact) 8 else 32))
            list.addView(FlowingGradientText(context).apply { k.style(this, "Meet your QuantOnEdge AI", if (compact) 24f else 30f, Pal.TEXT, 600) })
            list.addView(k.text("A small Google model that runs entirely on your phone. It uses the app's own calculators, so the numbers are exact — and your questions are answered on the phone, not by a cloud AI.",
                14f, Pal.MUTED).apply { setLineSpacing(0f, 1.35f); setPadding(0, k.dp(8), 0, k.dp(18)) })
            (modelCard.parent as? android.view.ViewGroup)?.removeView(modelCard)
            list.addView(modelCard, k.lp(MATCH_PARENT))
            list.addView(k.text("No model yet? Commands still work: type / for holdings, charts, FD comparison, goals and tax.", 12f, Pal.DIM).apply {
                setPadding(k.dp(4), k.dp(14), k.dp(4), 0); setLineSpacing(0f, 1.3f) })
            setPills(startersNow().filter { it.startsWith("/") || it.startsWith("Connect") })
        }
        updateModelCard(m)
    }

    private val mcTitle = k.text("", 16f, Pal.TEXT, 500)
    private val mcSub = k.text("", 13f, Pal.MUTED).apply { setLineSpacing(0f, 1.3f) }
    private val mcBar = ProgressBar(ctx, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = 1000; progressTintList = android.content.res.ColorStateList.valueOf(Pal.BLUE)
        progressBackgroundTintList = android.content.res.ColorStateList.valueOf(Pal.LINE)
    }
    private val mcStats = k.text("", 12f, Pal.MUTED)
    private val mcPrimary = k.button("", primary = true) {}
    private val mcSecondary = k.button("", primary = false) {}
    private val modelCard: LinearLayout = k.card {
        val r = k.row()
        r.addView(ImageView(context).apply { setImageResource(R.drawable.bubble_icon) }, k.lp(k.dp(40), k.dp(40)))
        r.addView(k.space(1, 12))
        val c = k.column(); c.addView(mcTitle); c.addView(k.text("${ModelSpec.DISPLAY_NAME} · ${DownloadText.bytes(ModelSpec.SIZE_BYTES)} · ${ModelSpec.LICENSE} · from Hugging Face", 12f, Pal.DIM).apply { setPadding(0, k.dp(3), 0, 0) })
        r.addView(c, k.lp(0, WRAP_CONTENT, 1f))
        addView(r, k.lp(MATCH_PARENT))
        addView(k.space(12)); addView(mcSub)
        addView(k.space(12)); addView(mcBar, k.lp(MATCH_PARENT, k.dp(6))); addView(k.space(6)); addView(mcStats)
        addView(k.space(14)); addView(mcPrimary, k.lp(MATCH_PARENT)); addView(k.space(8)); addView(mcSecondary, k.lp(MATCH_PARENT))
    }

    private fun updateModelCard(m: ModelManager.State) {
        mcBar.visibility = GONE; mcStats.visibility = GONE; mcSecondary.visibility = GONE; mcPrimary.visibility = VISIBLE
        when (m) {
            is ModelManager.State.Absent -> {
                mcTitle.text = "Download the model once"
                mcSub.text = "One-time download from huggingface.co (about ${DownloadText.bytes(ModelSpec.SIZE_BYTES)}). After that, chat works offline."
                mcPrimary.text = "Download on Wi-Fi"; mcPrimary.setOnClickListener { mm.start(wifiOnly = true) }
                mcSecondary.visibility = VISIBLE; mcSecondary.text = "Download now (mobile data OK)"
                mcSecondary.setOnClickListener { mm.start(wifiOnly = false) }
            }
            is ModelManager.State.NotEnoughSpace -> {
                mcTitle.text = "Not enough space"
                mcSub.text = "Needs ${DownloadText.bytes(m.needBytes)} free; you have ${DownloadText.bytes(m.freeBytes)}. Free up some space and try again."
                mcPrimary.text = "Try again"; mcPrimary.setOnClickListener { mm.start(wifiOnly = true) }
            }
            is ModelManager.State.Downloading -> {
                val pct = DownloadText.percent(m.done, m.total)
                mcTitle.text = if (m.paused) "Paused — ${m.reason}" else "Downloading… $pct%"
                mcSub.text = "You can leave this screen — the download continues in the background and resumes if the connection drops."
                mcBar.visibility = VISIBLE; mcBar.isIndeterminate = m.done == 0L
                mcBar.setProgress(((m.done * 1000) / m.total.coerceAtLeast(1)).toInt(), true)
                mcStats.visibility = VISIBLE
                mcStats.text = "${DownloadText.bytes(m.done)} of ${DownloadText.bytes(m.total)}  ·  ${DownloadText.speed(m.bytesPerSec)}  ·  ${if (m.paused) "paused" else DownloadText.eta(m.etaSec)}"
                mcPrimary.text = "Cancel download"; mcPrimary.setOnClickListener { mm.cancel() }
            }
            is ModelManager.State.Verifying -> {
                mcTitle.text = "Checking the download…"
                mcSub.text = "Making sure the file is exactly the official one (SHA-256)."
                mcBar.visibility = VISIBLE; mcBar.isIndeterminate = false
                mcBar.setProgress(((m.done * 1000) / m.total.coerceAtLeast(1)).toInt(), true)
                mcPrimary.visibility = GONE
            }
            is ModelManager.State.Failed -> {
                mcTitle.text = "Download didn't finish"
                mcSub.text = m.message
                mcPrimary.text = "Retry"; mcPrimary.setOnClickListener { mm.start(wifiOnly = false) }
            }
            ModelManager.State.Ready -> Unit
        }
    }

    // ------------------------------------------------------------- input bar

    private fun buildInputBar(): View {
        composerCard.background = k.rounded(Pal.COMPOSER_BG, 36f, if (Pal.isLight) Pal.LINE else null, 1f)
        input.apply {
            k.style(this, "", 17f, Pal.TEXT, 400)
            hint = hint(); setHintTextColor(Pal.MUTED)
            background = null; maxLines = 5
            setPadding(k.dp(6), k.dp(6), k.dp(6), k.dp(6))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_SEND
            setOnEditorActionListener { _, id, ev ->
                if (id == EditorInfo.IME_ACTION_SEND || (ev?.keyCode == KeyEvent.KEYCODE_ENTER && ev.action == KeyEvent.ACTION_DOWN)) { submit(text.toString()); true } else false
            }
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun afterTextChanged(e: android.text.Editable?) { onTyping(e?.toString().orEmpty()); updateInputButtons() }
            })
        }
        send.apply {
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            val pad = k.dp(11); setPadding(pad, pad, pad, pad)
            setOnClickListener { if (phase.canStop) stopGenerating() else submit(input.text.toString()) }
        }
        setSendIcon(false)

        // + tools button with Gemini-style tiny cobalt dot when Web or Kite is active
        val plusWrap = FrameLayout(context).apply {
            addView(Icons.button(context, k, "add", Pal.TEXT, "Tools", 22, 44) { tools() }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            plusDot.background = k.rounded(Pal.BLUE, 999f)
            addView(plusDot, FrameLayout.LayoutParams(k.dp(7), k.dp(7), Gravity.TOP or Gravity.END).apply {
                topMargin = k.dp(9); marginEnd = k.dp(8)
            })
        }

        // Single-parent morphing layout: never detaches EditText (IME stays 100% glitch-free)
        composerCard.bind(plusWrap, input, micBtn, liveBtn, send)
        updatePlusDot()
        updateInputButtons()

        val wrap = FrameLayout(context).apply { setPadding(k.dp(18), k.dp(2), k.dp(18), k.dp(14)) }
        wrap.addView(composerCard, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        return wrap
    }

    /**
     * Morphs cleanly between Gemini's 1-row floating capsule (idle/generating) and 2-row rounded card
     * (typing: full-width input on top, + / mic / cobalt ↑ Send on bottom) without ever detaching EditText.
     */
    private fun updateInputButtons() {
        val typed = input.text.isNotBlank()
        val busy = phase.busy
        val inThread = messageCount > 0
        val wantExpand = typed && !busy
        if (wantExpand != composerExpanded) {
            composerExpanded = wantExpand
            android.transition.TransitionManager.beginDelayedTransition(composerCard, android.transition.ChangeBounds().apply { duration = 160 })
            composerCard.background = k.rounded(Pal.COMPOSER_BG, if (wantExpand) 28f else 36f, if (Pal.isLight) Pal.LINE else null, 1f)
            composerCard.expanded = wantExpand
            input.setPadding(
                k.dp(if (wantExpand) 10 else 6),
                k.dp(if (wantExpand) 4 else 6),
                k.dp(if (wantExpand) 10 else 6),
                k.dp(if (wantExpand) 10 else 6),
            )
        }
        // Exact Gemini 4 Neon composer right-slot behavior:
        //  - Home zero-state & empty: blue/violet Live Voice circle
        //  - Inside thread & empty: muted grey circular ↑ arrow (turns vibrant cobalt ↑ as soon as you type)
        //  - Generating: dark ringed circular stop button (□)
        val showSend = typed || busy || inThread
        send.visibility = if (showSend) VISIBLE else GONE
        liveBtn.visibility = if (showSend) GONE else VISIBLE
        micBtn.visibility = if (busy) GONE else VISIBLE
        if (!busy) applySendVisual(enabled = typed)
        composerCard.requestLayout()
    }

    private fun applySendVisual(enabled: Boolean) {
        send.setImageResource(Icons.res("send"))
        send.contentDescription = "Send"
        if (enabled) {
            Icons.tint(send, Pal.ON_ACCENT)
            send.background = k.press(k.rounded(Pal.BLUE, 999f), 999f)
        } else {
            Icons.tint(send, Pal.SEND_IDLE_FG)
            send.background = k.rounded(Pal.SEND_IDLE_BG, 999f)
        }
    }

    /**
     * Custom single-parent ViewGroup for the Gemini composer: keeps EditText attached to the same parent
     * across 1-row capsule <-> 2-row card morphs so Gboard/Samsung Keyboard composing never resets.
     */
    private class ComposerLayout(ctx: Context, private val k: Kit) : android.view.ViewGroup(ctx) {
        private lateinit var plus: View
        private lateinit var inputView: View
        private lateinit var mic: View
        private lateinit var live: View
        private lateinit var send: View
        var expanded = false
            set(v) { if (field != v) { field = v; requestLayout() } }

        fun bind(plusV: View, fieldV: View, micV: View, liveV: View, sendV: View) {
            plus = plusV; inputView = fieldV; mic = micV; live = liveV; send = sendV
            val btn = k.dp(44)
            addView(plus, LayoutParams(btn, btn))
            addView(inputView, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(mic, LayoutParams(btn, btn))
            addView(live, LayoutParams(btn, btn))
            addView(send, LayoutParams(btn, btn))
        }

        override fun onMeasure(wSpec: Int, hSpec: Int) {
            val w = MeasureSpec.getSize(wSpec)
            val btn = k.dp(44)
            val btnSpec = MeasureSpec.makeMeasureSpec(btn, MeasureSpec.EXACTLY)
            plus.measure(btnSpec, btnSpec)
            if (mic.visibility != GONE) mic.measure(btnSpec, btnSpec)
            if (live.visibility != GONE) live.measure(btnSpec, btnSpec)
            if (send.visibility != GONE) send.measure(btnSpec, btnSpec)

            val gap = k.dp(4)
            val padH = k.dp(if (expanded) 12 else 10)
            val padTop = k.dp(if (expanded) 12 else 8)
            val padBot = k.dp(if (expanded) 10 else 8)

            if (expanded) {
                val fieldW = (w - padH * 2).coerceAtLeast(0)
                inputView.measure(MeasureSpec.makeMeasureSpec(fieldW, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
                val totalH = padTop + inputView.measuredHeight + k.dp(4) + btn + padBot
                setMeasuredDimension(w, totalH)
            } else {
                var rightW = 0
                if (mic.visibility != GONE) rightW += btn
                if (live.visibility != GONE) rightW += (if (rightW > 0) gap else 0) + btn
                if (send.visibility != GONE) rightW += (if (rightW > 0) gap else 0) + btn
                val fieldW = (w - padH * 2 - btn - gap - rightW - gap).coerceAtLeast(0)
                inputView.measure(MeasureSpec.makeMeasureSpec(fieldW, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
                val rowH = maxOf(btn, inputView.measuredHeight)
                setMeasuredDimension(w, padTop + rowH + padBot)
            }
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val w = r - l; val h = b - t
            val btn = k.dp(44); val gap = k.dp(4)
            val padH = k.dp(if (expanded) 12 else 10)
            val padTop = k.dp(if (expanded) 12 else 8)
            val padBot = k.dp(if (expanded) 10 else 8)

            if (expanded) {
                val fh = inputView.measuredHeight
                inputView.layout(padH, padTop, padH + inputView.measuredWidth, padTop + fh)
                val rowTop = h - padBot - btn
                plus.layout(padH, rowTop, padH + btn, rowTop + btn)
                var rx = w - padH
                if (send.visibility != GONE) { send.layout(rx - btn, rowTop, rx, rowTop + btn); rx -= btn + gap }
                if (live.visibility != GONE) { live.layout(rx - btn, rowTop, rx, rowTop + btn); rx -= btn + gap }
                if (mic.visibility != GONE) { mic.layout(rx - btn, rowTop, rx, rowTop + btn) }
            } else {
                val rowCy = padTop + (h - padTop - padBot) / 2
                val btnTop = rowCy - btn / 2
                plus.layout(padH, btnTop, padH + btn, btnTop + btn)
                var rx = w - padH
                if (send.visibility != GONE) { send.layout(rx - btn, btnTop, rx, btnTop + btn); rx -= btn + gap }
                if (live.visibility != GONE) { live.layout(rx - btn, btnTop, rx, btnTop + btn); rx -= btn + gap }
                if (mic.visibility != GONE) { mic.layout(rx - btn, btnTop, rx, btnTop + btn); rx -= btn + gap }
                val fl = padH + btn + gap
                val fh = inputView.measuredHeight
                val ft = rowCy - fh / 2
                inputView.layout(fl, ft, fl + inputView.measuredWidth, ft + fh)
            }
        }
    }

    /** + : Gemini Material 3 Expressive tools sheet (top 3 quick-action tiles + monochrome icon list). */
    private fun tools() {
        Sheet.show(
            ctx = context,
            k = k,
            title = null,
            tiles = listOf(
                Sheet.Tile("link", if (kite.connected) "Kite on" else "Kite", active = kite.connected) { onKitePill(kite.state.value) },
                Sheet.Tile("search", if (prefs.webOn) "Web on" else "Web", active = prefs.webOn) { onWebPill() },
                Sheet.Tile("live", "Live voice", active = live != null) { startLive() },
            ),
            items = listOf(
                Sheet.Item("", "Desk commands & Bloomberg keys", "${com.quantonedge.app.ai.term.Terminal.FEATURES.size}+ market, F&O & portfolio tools (DES, GP, FA, OMON…)", iconName = "terminal") { showHelp() },
                Sheet.Item("", "Ask about a holding", "Type @ to pick one of your Kite stocks", iconName = "chart") { input.append("@"); input.requestFocus() },
                Sheet.Item("", "Price alerts", "Checked on this phone after each close", iconName = "pin") { submit("/alert") },
                Sheet.Item("", "Voice reader", voiceLine(), NeuralVoice.voice(context)?.name?.takeIf { com.quantonedge.app.ai.data.VoicePack.ready(context) }, iconName = "volume") { voiceSheet() },
                Sheet.Item("", "Models & data", "On-device Gemma 4, 3-year NSE pack & knowledge bank", iconName = "layers") { showSetup() },
            ),
        )
    }

    // ---------------------------------------------------------------- voice

    private fun voiceLine(): String {
        val ctx = context
        com.quantonedge.app.ai.data.VoicePack.progress(ctx)?.let { (d, t) -> return "Downloading the natural voice… ${d * 100 / maxOf(1, t)}%" }
        if (com.quantonedge.app.ai.data.VoicePack.ready(ctx)) return "Natural voice on the phone · pick who reads your answers"
        return "Get a natural, human-sounding voice · ${DownloadText.bytes(com.quantonedge.app.ai.data.VoicePack.BYTES)}, once"
    }

    /** Pick the voice that reads answers; the natural voice is downloaded once (asked first) and runs on the phone. */
    private fun voiceSheet() {
        val ctx = context
        val pack = com.quantonedge.app.ai.data.VoicePack
        if (!pack.ready(ctx)) {
            pack.progress(ctx)?.let { (d, t) -> toast("Downloading… ${d * 100 / maxOf(1, t)}% — it's in your notifications"); return }
            android.app.AlertDialog.Builder(ctx, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Get the natural voice?")
                .setMessage("Kokoro, an open-source voice (Apache-2.0), reads answers in a natural, human-sounding way. It's ${DownloadText.bytes(pack.BYTES)}, downloaded once from Hugging Face — " +
                    "Wi-Fi is best — and runs entirely on this phone. Nothing you hear or say is sent anywhere.")
                .setNegativeButton("Not now", null)
                .setPositiveButton("Download") { _, _ -> pack.install(ctx); toast("Downloading the natural voice — progress is in your notifications") }.show()
            return
        }
        val chosen = NeuralVoice.choice(ctx)
        val items = NeuralVoice.VOICES.map { v ->
            Sheet.Item(if (v.key == chosen) "✓" else "🗣", v.name, v.desc) { NeuralVoice.choose(ctx, v.key); sample(v.name) }
        } + listOf(
            Sheet.Item(if (chosen == "system") "✓" else "📱", "Phone's own voice", "Android's offline voice") { NeuralVoice.choose(ctx, "system"); sample(null) },
            Sheet.Item("🗑", "Remove the natural voice", "Frees ${DownloadText.bytes(pack.BYTES)}; you can get it again any time") {
                android.app.AlertDialog.Builder(ctx, android.R.style.Theme_Material_Dialog_Alert).setMessage("Remove the natural voice from this phone?")
                    .setNegativeButton("Cancel", null).setPositiveButton("Remove") { _, _ -> NeuralVoice.stop(); pack.delete(ctx); toast("Removed") }.show()
            },
        )
        Sheet.show(ctx, k, "Who reads your answers", items)
    }

    private fun sample(name: String?) {
        Speaker.speak(context, (name?.let { "Hi, I'm $it. " } ?: "") + "The Nifty 50 rose 0.38% today, and PSU banks led. I'm reading this on your phone.", owner = this) {}
    }

    // ---------------------------------------------------------------- dictation

    private var dictation: Dictation? = null
    private var dictateAfterPermission = false

    /** Speak into the box: Android's on-device recognizer only; the words land in the input for you to check and send. */
    private fun dictate() {
        dictation?.let { it.stop(); return }
        if (context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            dictateAfterPermission = true
            (context as? android.app.Activity)?.requestPermissions(arrayOf(android.Manifest.permission.RECORD_AUDIO), MIC_REQUEST); return
        }
        if (!LiveVoice.available(context)) { toast("This phone has no on-device speech recognition"); return }
        val before = input.text.toString().trimEnd().let { if (it.isEmpty()) "" else "$it " }
        Icons.tint(micBtn, Pal.RED); micBtn.background = k.rounded(Pal.alpha(Pal.RED, 0.14f), 999f)
        dictation = Dictation(context,
            onText = { t -> input.setText(before + t); input.setSelection(input.text.length) },
            onLevel = { l -> micBtn.alpha = 0.7f + l * 0.3f },
            onEnd = { problem -> dictation = null; micBtn.alpha = 1f; Icons.tint(micBtn, Pal.TEXT); micBtn.background = k.press(null, 999f); problem?.let { toast(it) } },
        ).also { it.start() }
    }

    private fun setSendIcon(busy: Boolean) {
        if (busy) {
            send.setImageResource(Icons.res("stop"))
            Icons.tint(send, Pal.TEXT)
            send.background = k.press(k.rounded(Pal.STOP_BG, 999f, Pal.LINE, 1f), 999f)
            send.contentDescription = "Stop"
        } else {
            applySendVisual(enabled = input.text.isNotBlank())
        }
        send.animate().scaleX(0.84f).scaleY(0.84f).setDuration(75).withEndAction {
            send.animate().scaleX(1f).scaleY(1f).setDuration(200).setInterpolator(OvershootInterpolator(2.2f)).start()
        }.start()
    }

    private fun setWorking(on: Boolean) {
        setSendIcon(on); updateInputButtons()
        emitVisualState()
    }

    private fun setPills(items: List<String>, remember: Boolean = true, onTap: ((String) -> Unit)? = null) {
        if (remember) {
            lastPills = items; lastPillTap = onTap
            val page = pages.latest
            if (items.isNotEmpty() && page != null) {
                page.pills = items; page.tap = onTap
                page.context = PageCtx(activeEntities, lastShown, lastCall, lastQuestion); page.about = activeEntities.take(3).map { it.shortName }
                // suggestions that arrive late for the newest page don't pull you off the page you went back to
                if (!pages.navigating) drawStrip()
                return
            }
        }
        drawPills(items.map { it to pillStyle(it) }) { s -> if (onTap == null) via = "pill:${pillLabel(s)}"; (onTap ?: { x -> submit(x.replace(Regex("^\\S+\\s{2}"), "")) })(s) }
    }

    /** After a transient strip (typing hints, a cancelled prompt): back to the page being shown. */
    private fun restorePills() {
        val page = pages.current
        if (page == null) { drawPills(lastPills.map { it to pillStyle(it) }) { s -> (lastPillTap ?: { x -> submit(x.replace(Regex("^\\S+\\s{2}"), "")) })(s) }; return }
        if (page.pills.isEmpty() && page === pages.latest) { page.pills = lastPills; page.tap = lastPillTap }
        drawStrip()
    }

    private fun pillLabel(s: String): String {
        val raw = Labels.of(s)
        return if (s.startsWith("▶ ") || s.startsWith("↩ ")) raw else raw.replace(Regex("""^[^\p{L}\p{N}₹$€£@#/+(\[]+\s*"""), "").ifBlank { raw }.trim()
    }
    private fun pillStyle(s: String) = if (s.startsWith("▶ ") || s.startsWith("↩ ")) "resume" else ""

    /**
     * The strip for the page under the cursor: Back (named after the page it returns to), Forward and Latest while an
     * earlier page is being revisited, that page's own suggestions, and the list of pages.
     */
    private fun drawStrip() {
        val page = pages.current ?: return drawPills(emptyList()) { }
        val tap = page.tap
        val items = pages.strip()
        drawPills(items.map { it ->
            when (it) {
                is PageStack.Item.Back -> "‹  ${it.title}" to "nav"
                is PageStack.Item.Forward -> "${it.title}  ›" to "nav"
                PageStack.Item.Latest -> "Latest  ⇥" to "nav"
                is PageStack.Item.Pill -> it.text to pillStyle(it.text)
                is PageStack.Item.History -> (if (it.at != null) "☰  ${it.at} of ${it.count}" else "☰  ${it.count}") to "nav"
            }
        }, onLong = { i -> if (items[i] is PageStack.Item.Back || items[i] is PageStack.Item.History) { pageHistory(); true } else false }) { s ->
            when (val it = items.firstOrNull { x -> when (x) {
                is PageStack.Item.Back -> s == "‹  ${x.title}"; is PageStack.Item.Forward -> s == "${x.title}  ›"; PageStack.Item.Latest -> s == "Latest  ⇥"
                is PageStack.Item.Pill -> s == x.text; is PageStack.Item.History -> s.startsWith("☰  ") } }) {
                is PageStack.Item.Back -> showPage(pages.back())
                is PageStack.Item.Forward -> showPage(pages.forward())
                PageStack.Item.Latest -> showPage(pages.toLatest())
                is PageStack.Item.History -> pageHistory()
                is PageStack.Item.Pill -> { if (tap == null) via = "pill:${pillLabel(s)}"; (tap ?: { x -> submit(x.replace(Regex("^\\S+\\s{2}"), "")) })(s) }
                null -> Unit
            }
        }
    }

    /** Goes to a page: its place in the thread, its suggestions, and its subject as the working context again. */
    private fun showPage(page: PageStack.Page<View>?) {
        page ?: return
        if (phase.busy) return
        (page.context as? PageCtx)?.let { c ->
            lastShown = c.shown; lastCall = c.call; lastQuestion = c.question
            if (c.entities.isNotEmpty()) { activeEntities = c.entities; convo.recordTurn(c.question.orEmpty(), c.entities, c.shown?.name); convo.saveTo(ctxFile()) }
        }
        if (page.pills.isEmpty()) {
            val c = page.context as? PageCtx
            val asked = Labels.clean(page.question).lowercase()
            page.pills = ContextPills.build(ContextPills.Ctx(kiteConnected = kite.connected, symbols = kite.knownSymbols, lastTool = c?.shown?.name, lastJson = c?.shown?.resultJson,
                lastQuestion = page.question, webOn = prefs.webOn, goal = null, entities = c?.entities.orEmpty(), lastAnswer = ""))
                .filter { Labels.clean(it).lowercase() != asked }.take(6)
            page.tap = null
        }
        drawStrip()
        val anchor = page.anchor
        if (page === pages.latest || anchor == null) { scrollToEnd(); return }
        scroll.post { scroll.smoothScrollTo(0, (anchor.top + list.top - k.dp(10)).coerceAtLeast(0)) }
        anchor.animate().cancel(); anchor.alpha = 0.35f
        anchor.animate().alpha(1f).setStartDelay(180).setDuration(520).start()
    }

    /** The chat's pages, newest first, to jump straight to one. */
    private fun pageHistory() {
        val cur = pages.current
        Sheet.show(context, k, "This chat · ${pages.size} pages", pages.pages.asReversed().take(40).map { p ->
            Sheet.Item("", p.title, (p.about + listOfNotNull(p.question.takeIf { it.startsWith("/") })).joinToString(" · "),
                trailing = if (p === cur) "Here" else null, iconName = if (p.question.startsWith("/")) "terminal" else "search") { showPage(pages.jump(p.id)) }
        })
    }

    /** [items]: text → style ("" suggestion, "resume" a paused plan, "nav" Back / Forward / pages). */
    private fun drawPills(items: List<Pair<String, String>>, onLong: (Int) -> Boolean = { false }, onTap: (String) -> Unit) {
        pillRow.removeAllViews()
        // the strip takes height from the thread when it appears: keep the end of the answer in view
        val appearing = items.isNotEmpty() && pills.visibility != VISIBLE && scroll.scrollY + scroll.height >= list.bottom - k.dp(48)
        pills.visibility = if (items.isEmpty()) GONE else VISIBLE
        if (appearing) scrollToEnd()
        pills.scrollTo(0, 0)
        items.forEachIndexed { i, (s, style) ->
            val label = if (style == "nav") s else pillLabel(s)
            // Sleek, compact QuantOnEdge capsule pills styled in the app's own brand palette
            val bg = when (style) {
                "resume" -> k.rounded(Pal.alpha(Pal.BLUE, 0.14f), 999f, Pal.alpha(Pal.BLUE, 0.55f), 1f)
                "nav" -> k.rounded(Pal.alpha(Pal.BLUE, 0.07f), 999f, Pal.alpha(Pal.BLUE, 0.38f), 1f)
                else -> k.rounded(Pal.ELEV, 999f, Pal.LINE, 1f)
            }
            val v = k.text(label, 13f, if (style.isEmpty()) Pal.TEXT else Pal.BLUE, if (style.isEmpty()) 500 else 600).apply {
                maxLines = 1
                maxWidth = k.dp(if (style == "nav") 190 else 230)
                ellipsize = android.text.TextUtils.TruncateAt.END
                gravity = Gravity.CENTER
                background = k.press(bg, 999f)
                setPadding(k.dp(if (style == "nav") 12 else 14), k.dp(8), k.dp(if (style == "nav") 12 else 14), k.dp(8))
                setOnClickListener { onTap(s) }
                setOnLongClickListener { onLong(i).also { if (it) performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) } }
                if (style == "nav") contentDescription = when { s.startsWith("‹") -> "Back to ${s.drop(3)}"; s.endsWith("›") -> "Forward to ${s.dropLast(3)}"; s.startsWith("☰") -> "Pages in this chat"; else -> "Latest page" }
            }
            v.alpha = 0f; v.translationX = k.dpf(14)
            pillRow.addView(v, k.lp(WRAP_CONTENT).apply { if (i > 0) marginStart = k.dp(8) })
            v.animate().alpha(1f).translationX(0f).setStartDelay(i * 35L).setDuration(220).setInterpolator(DecelerateInterpolator()).start()
        }
    }

    // ------------------------------------------------------------- messages

    private fun onTyping(t: String) {
        val mention = Commands.typingMention(t)
        when {
            Commands.isCommand(t) && !t.contains(' ') -> {
                setPills(emptyList(), remember = false)
                // a bare "/" lists every command in sections; anything typed lists every match, best first
                if (t.trim() == "/") showSuggestions(emptyList(), sections = Commands.sections()) else showSuggestions(Commands.rank(t))
            }
            Commands.isCommand(t) -> {
                // after the command name: ask for the next parameter, with choices to tap; run when the last one is picked
                val name = t.trimStart().removePrefix("/").substringBefore(' ').lowercase()
                val cmd = (Commands.ALL + Commands.TERMINAL).firstOrNull { it.name == name }
                val step = Params.step(t, tickerChoices())
                showSuggestions(emptyList(), cmd, prompt = step?.takeIf { !it.complete }?.ask)
                if (step == null || step.complete) { setPills(emptyList(), remember = false); return }
                val options = (if (step.canRun) listOf(Params.RUN) else emptyList()) + step.choices
                setPills(options, remember = false) { pick ->
                    if (pick == Params.RUN) { val c = input.text.toString().trim(); input.setText(""); submit(c); return@setPills }
                    val next = Params.pick(input.text.toString(), pick)
                    if (Params.step(next, tickerChoices())?.complete == true) { input.setText(""); submit(next.trim()) }
                    else { input.setText(next); input.setSelection(input.text.length) }
                }
            }
            mention != null -> {
                val syms = Commands.matching(mention, kite.knownSymbols)
                if (syms.isEmpty()) setPills(listOf(if (kite.connected) "No holding matches @$mention" else "Connect Kite to @mention your stocks"), remember = false) { }
                else setPills(syms.map { "@$it" }, remember = false) { pill ->
                    input.setText(Commands.completeMention(input.text.toString(), pill.removePrefix("@"))); input.setSelection(input.text.length)
                }
            }
            else -> {
                showSuggestions(emptyList())
                // plain words: suggest the next questions worth asking, each running one exact command
                val asks = if (t.isBlank()) emptyList() else Asks.suggest(t, readyArtifacts() + listOfNotNull(if (kite.connected) "kite" else null, if (prefs.webOn) "web" else null))
                if (asks.isEmpty()) restorePills()
                else setPills(asks.map { it.text }, remember = false) { pick -> asks.firstOrNull { it.text == pick }?.let { input.setText(""); submit(it.command) } }
            }
        }
        if (mention != null || !Commands.isCommand(t)) showSuggestions(emptyList())
    }


    /** Stocks to offer when a command asks for one: holdings first, then the watch list. */
    private fun tickerChoices(): List<String> = (kiteHoldings().map { it.name } + watch.symbols + kite.knownSymbols).map { it.uppercase() }.distinct()

    private fun showSuggestions(cmds: List<Commands.Cmd>, usageOf: Commands.Cmd? = null, sections: List<Pair<String, List<Commands.Cmd>>> = emptyList(), prompt: String? = null) {
        suggestBox.removeAllViews(); suggestScroll.removeAllViews()
        val card = k.column().apply { setPadding(0, k.dp(4), 0, k.dp(4)) }
        fun row(c: Commands.Cmd) = k.row().apply {
            setPadding(k.dp(14), k.dp(9), k.dp(14), k.dp(9))
            background = k.press(null, 0f)
            addView(k.text("/" + c.name, 14f, Pal.TEXT, 600).apply { typeface = android.graphics.Typeface.MONOSPACE }, k.lp(k.dp(132)))
            addView(k.text(c.help, 12.5f, Pal.MUTED).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }, k.lp(0, WRAP_CONTENT, 1f))
            setOnClickListener {
                // nothing to fill in: run it now; otherwise fill the name and ask for each parameter in turn
                if (Params.slots(c.name, tickerChoices()).isEmpty()) { input.setText(""); submit("/${c.name}") }
                else { input.setText("/${c.name} "); input.setSelection(input.text.length) }
            }
        }
        for ((title, list) in sections) {
            card.addView(k.text(title.uppercase() + "  ·  " + list.size, 11f, Pal.BLUE, 700).apply { letterSpacing = 0.06f; setPadding(k.dp(14), k.dp(10), k.dp(14), k.dp(4)) })
            list.forEach { card.addView(row(it), k.lp(MATCH_PARENT)) }
        }
        if (usageOf != null) {
            card.addView(k.column().apply {
                setPadding(k.dp(14), k.dp(8), k.dp(14), k.dp(8))
                addView(k.text(usageOf.usage, 13.5f, Pal.BLUE, 600).apply { typeface = android.graphics.Typeface.MONOSPACE })
                addView(k.text(usageOf.help, 12f, Pal.MUTED).apply { setPadding(0, k.dp(2), 0, 0); maxLines = 2 })
                if (!prompt.isNullOrBlank()) addView(k.text("Next: $prompt ↓", 13f, Pal.TEXT, 600).apply { setPadding(0, k.dp(6), 0, 0) })
            })
        }
        cmds.forEachIndexed { i, c ->
            if (i > 0) card.addView(View(context).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.5f)) }, k.lp(MATCH_PARENT, 1))
            card.addView(row(c), k.lp(MATCH_PARENT))
        }
        if (cmds.isEmpty() && usageOf == null && sections.isEmpty()) { suggestBox.visibility = GONE; emitVisualState(); return }
        if (cmds.size > 1) card.addView(k.text("${cmds.size} matching commands", 11f, Pal.DIM).apply { setPadding(k.dp(14), k.dp(6), k.dp(14), k.dp(4)) })
        suggestScroll.addView(card, android.widget.FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        suggestScroll.background = k.rounded(Pal.SURFACE, 18f, Pal.LINE)
        suggestBox.addView(suggestScroll, k.lp(MATCH_PARENT))
        suggestScroll.scrollTo(0, 0)
        suggestBox.visibility = VISIBLE
        emitVisualState()
    }

    fun showHelp() {
        startThread()
        val bot = newBot()
        val terminal = com.quantonedge.app.ai.term.Group.entries.mapNotNull { g ->
            com.quantonedge.app.ai.term.Terminal.FEATURES.filter { it.group == g }.takeIf { it.isNotEmpty() }
                ?.let { fs -> "**${g.title}**\n" + fs.joinToString("\n") { "- **${it.usage}** — ${it.help}" } }
        }.joinToString("\n\n")
        bot.done("**Commands** (these work even without the AI model)\n" + Commands.ALL.joinToString("\n") { "- **${it.usage}** — ${it.help}" } +
            (if (terminal.isNotEmpty()) "\n\n$terminal" else "") +
            "\n\n**@mentions** — type **@** to pick one of your Kite holdings, e.g. *What if @INFY goes up 20%?*", null, null)
        scrollToEnd()
    }

    private fun startersNow() = ContextPills.starters(
        kiteHoldings().map { ContextPills.H(it.name, it.current, it.pnlPct) }, persona, kite.connected, prefs.webOn)

    private fun kiteHoldings(): List<Stock.Holding> = kiteRows.mapNotNull { r ->
        runCatching { val q = r["qty"].asDouble; val a = r["avg_price"].asDouble; Stock.Holding(r["symbol"].asString, q, a, q * a, r["ltp"].asDouble) }.getOrNull()
    }.sortedByDescending { it.current }

    /** Load real holdings in the background so tools can answer "my biggest holding" straight away. */
    private fun preloadKite() {
        if (kite.connected && kiteRows.isEmpty()) scope.launch {
            rememberKite("holdings", kite.account("holdings"))
        }
    }

    private fun rememberKite(section: String, json: String) {
        if (section != "holdings") return
        runCatching {
            val o = com.google.gson.JsonParser.parseString(json).asJsonObject
            if (o.has("error")) return
            kitePortfolio = Stock.Portfolio(o["invested"].asDouble, o["current"].asDouble)
            kiteRows = o.getAsJsonArray("holdings").map { it.asJsonObject }
        }
    }

    /** What one app-only turn produced. */
    private class Outcome(val text: String, val event: ToolEvent? = null, val chips: List<Pair<String, () -> Unit>> = emptyList())


    /** The single entry point for everything the user can send. */
    private fun submit(raw: String) {
        if (phase.busy) return
        val text = raw.trim()
        if (text.isNotEmpty()) { hideKeyboard(); input.clearFocus() }
        if (live != null && text.isNotEmpty()) {
            // voice is open: whatever was asked (said, or a pill tapped) is answered in the chat and read aloud
            voiceAwaiting = true; lastDoneText = ""; live?.thinking(text)
            // things that answer on the spot (help, a download offer) don't run a turn: speak whatever was shown
            post { if (voiceAwaiting && !phase.busy) { voiceAwaiting = false; live?.answer(lastDoneText.ifBlank { "I've put that in the chat for you." }) } }
        }
        showSuggestions(emptyList())
        // Human-like working memory: resolve mid-flow resume ("continue", "back to Atomberg", "where were we?")
        // and pronouns/elliptical follow-ups ("its GMP?", "what about its peers?", "chart it 1y", "compare them").
        val resolved = convo.resolveInput(text)
        turnPinnedFocus = if (resolved.keepFocus) resolved.referencedEntities.firstOrNull() else null
        when (val ra = resolved.resumeAction) {
            is ConversationContext.ResumeAction.ContinuePlan -> {
                input.setText("")
                resumeSuspendedPlan(ra.plan, text)
                return
            }
            is ConversationContext.ResumeAction.ReturnToTopic -> {
                input.setText("")
                returnToTopic(ra.frame, ra.entity, text)
                return
            }
            is ConversationContext.ResumeAction.Recap -> {
                input.setText("")
                say(text, ra.markdown)
                setPills(ra.pills, remember = true) { submit(it) }
                return
            }
            null -> Unit
        }
        val effective = resolved.resolvedText
        WatchStore.symbolsIn(effective).forEach { watch.add(it) }
        val routed = ChatFlow.route(effective, env())
        turnWhy = Methods.why(effective, routed, via) + (resolved.note?.let { " ($it)" } ?: ""); via = null
        when (val a = routed) {
            ChatFlow.Action.Ignore -> return
            ChatFlow.Action.Clear -> { input.setText(""); clearCurrentChat() }
            ChatFlow.Action.Setup -> { input.setText(""); showSetup() }
            ChatFlow.Action.Help -> { input.setText(""); showHelp() }
            is ChatFlow.Action.Unknown -> { input.setText(""); showHelp() }
            is ChatFlow.Action.ConnectKite -> {
                if (a.pending == null) { onKitePill(kite.state.value); return }
                input.setText(""); pending = a.pending
                say(text, if (a.expired) KiteMcpClient.EXPIRED_MESSAGE + " I'll run **${a.pending}** as soon as you're back."
                    else "**${a.pending}** reads your Zerodha account, so Kite needs to be connected first. It's read-only and takes one tap if you're signed in to Kite in your browser — I'll run it as soon as you're connected.",
                    listOf((if (a.expired) "Reconnect Kite" else "Connect Kite") to { onKitePill(kite.state.value) }))
            }
            is ChatFlow.Action.EnableWeb -> {
                input.setText(""); pending = a.pending
                askWeb(text)
            }
            is ChatFlow.Action.KiteRead -> { input.setText(""); runKite(a.section, text) }
            is ChatFlow.Action.Chart -> { input.setText(""); runChart(a.symbol, a.period, a.source, text) }
            is ChatFlow.Action.Tool -> { input.setText(""); runTool(a.name, a.args, text) }
            is ChatFlow.Action.Web -> { input.setText(""); runWeb(a.kind, a.query, text) }
            is ChatFlow.Action.Remember -> {
                input.setText("")
                val added = if (Ace.acceptable(a.text)) { memoryStore.enabled = true; memoryStore.learn(listOf(Ace.Delta(Ace.Section.FACT, a.text))); true } else false
                say(text, if (added) "Saved to memory: *${a.text}*. It stays on this phone — see or delete it with **/memory**."
                    else "I won't store that — it looks like a secret, an ID number or a buy/sell instruction. Memory is for goals, horizon and preferences.",
                    listOf("Open memory" to { openMemory() }))
            }
            ChatFlow.Action.ShowMemory -> { input.setText(""); showMemory(text) }
            ChatFlow.Action.Compact -> { input.setText(""); compactNow(text) }
            is ChatFlow.Action.Term -> { input.setText(""); runTerm(a.id, a.arg, text)
                if (a.id == "alert" && a.arg.isNotBlank()) askNotifications()
                if (a.id == "data") { if (a.arg.trim().startsWith("knowledge", true)) watchKnowledge() else watchDownload() } }
            is ChatFlow.Action.NeedArtifact -> { input.setText(""); offerArtifact(a.artifact, a.pending) }
            is ChatFlow.Action.Plan -> { input.setText(""); runPlan(a.plan, effective) }
            ChatFlow.Action.ForgetAll -> {
                input.setText("")
                dialog().setTitle("Erase memory?").setMessage("Deletes everything the chat has remembered about you and the lessons it learned. This can't be undone.")
                    .setNegativeButton("Cancel", null).setPositiveButton("Erase") { _, _ -> memoryStore.clear(); session.invalidate(); say("/forget", "Memory erased.") }.show()
            }
            ChatFlow.Action.NeedModel -> {
                if (messageCount == 0) { performHapticFeedback(if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS); scroll.smoothScrollTo(0, 0); return }
                input.setText("")
                say(text, "Free-form questions need the on-device AI model, which isn't downloaded. Commands work without it — type **/** to see them.",
                    listOf("Download the model" to { newChat() }, "Show commands" to { showHelp() }))
            }
            is ChatFlow.Action.Model -> sendToModel(display = text, prompt = a.prompt)
        }
    }

    /** /memory — what the chat remembers (preferences + realized stock/company ontology), shown in the thread itself. */
    private fun showMemory(question: String) {
        val notes = memoryStore.playbook.bullets
        val learned = StockOntology.realized().take(12)
        val ontBlock = if (learned.isEmpty()) "" else "\n\n### Remembered Stocks & Companies (${learned.size})\n" +
            learned.joinToString("\n") { e ->
                val tag = buildList { add(e.type.label); e.sector?.let { add(it) }; if (e.holding) add("Holding") }.joinToString(" · ")
                val detail = if (e.note.isNotBlank()) " — ${e.note.take(90)}" else ""
                "- **${e.name}** ($tag)$detail"
            }
        val body = (if (notes.isEmpty()) "### Preferences\nNothing remembered yet. Tell me something about your goals, or add a note with **/remember**, for example */remember I invest for 10+ years*."
            else Ace.Section.entries.mapNotNull { sec ->
                notes.filter { it.section == sec }.sortedByDescending { it.score }.takeIf { it.isNotEmpty() }
                    ?.let { rows -> "### ${sec.title}\n" + rows.joinToString("\n") { "- ${it.text}" } }
            }.joinToString("\n\n") + (if (!memoryStore.enabled) "\n\n> Memory is switched off, so these notes are not being used." else "")) +
            ontBlock + "\n\n### Privacy\nAdd a note with **/remember …**. Tap any company or stock to explore. Everything stays on this phone."
        say(question, body, listOf("Edit memory" to { openMemory() }))
    }

    /** /compact, and automatically when the model's context is nearly full. */
    private fun compactNow(question: String?) {
        val folded = session.peekTurns()
        val summary = session.compact()
        val learned = if (summary != null && memoryStore.enabled) {
            val facts = folded.flatMap { Ace.reflectRules(it.user) }.distinctBy { it.text }
            if (facts.isNotEmpty()) memoryStore.learn(facts) else 0
        } else 0
        val savedNote = if (learned > 0) " Saved $learned thing${if (learned > 1) "s" else ""} to memory." else ""
        if (question == null) { if (summary != null) notice("Earlier messages were summarised to keep the model fast.$savedNote Nothing was deleted from this screen."); return }
        say(question, if (summary == null) "Nothing to compact yet — the chat is still short."
            else "Compacted.$savedNote The model now carries this summary instead of the full thread (your messages stay on screen):\n\n$summary")
    }

    /** A quiet centred line in the thread, for things the app did on its own. */
    private fun notice(text: String) {
        list.addView(k.text(text, 11.5f, Pal.DIM).apply { gravity = Gravity.CENTER; setPadding(k.dp(24), k.dp(14), k.dp(24), 0); setLineSpacing(0f, 1.3f) }, k.lp(MATCH_PARENT))
    }

    private fun openMemory() {
        runCatching { context.startActivity(android.content.Intent(context, MemoryActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** An instant app reply (no model, no network). */
    private fun say(question: String, answer: String, chips: List<Pair<String, () -> Unit>> = emptyList()) {
        startThread(); setPills(emptyList()); if (question.isNotBlank()) addUser(question)
        newBot().done(answer, null, null, chips = chips)
        scrollToEnd()
    }

    /**
     * Runs app-only work (Kite read, web lookup, calculator) as a turn: FETCHING while it runs,
     * a card + exact summary when it lands, recovery chips when it fails, Stop to cancel.
     */
    private fun appTurn(label: String, status: String, work: suspend () -> Outcome) {
        startThread(); setPills(emptyList()); addUser(label)
        val bot = newBot(); bot.status(status); scrollToEnd()
        pillJobCancel()
        dispatch(ChatFlow.Ev.StartApp)
        turnJob = scope.launch {
            try {
                val out = try { work() } catch (c: CancellationException) { throw c }
                    catch (t: Throwable) { Outcome("⚠️ " + Net.friendly(t, "the service"), chips = listOf("Try again" to { submit(label) })) }
                out.event?.let { e ->
                    if (e.ok) {
                        val learned = StockOntology.realizeFromTool(e.name, e.resultJson, label)
                        rememberEntities(label, out.text, learned)
                    } else {
                        rememberEntities(label, out.text, emptyList())
                    }
                    bot.tool(e); lastShown = e
                    lastCall = e.takeIf { it.ok && FollowUps.from(it.name, it.argsJson).isNotEmpty() }
                } ?: rememberEntities(label, out.text, emptyList())
                bot.done(out.text, null, null, question = label, chips = out.chips)
                lastQuestion = label
                if (out.event?.ok == true) remember(label, out.text, out.event, seenByModel = false)
                finishTurn()
                showFollowUps(useModel = false); scrollToEnd()
            } catch (c: CancellationException) {
                withContext(NonCancellable) { bot.done("(stopped)", null, null); finishTurn(ChatFlow.Ev.Stopped); restorePills() }
            }
        }
    }

    private fun failure(json: String, label: String): Outcome {
        val message = ToolJson.error(json) ?: "That didn't work."
        val expired = json.contains("\"expired\":true")
        if (expired) pending = label
        val fixes = ToolJson.actions(json).map { cmd -> Labels.of(cmd) to { submit(cmd) } }
        return Outcome("⚠️ $message", chips = when { expired -> listOf("Reconnect Kite" to { onKitePill(kite.state.value) }); fixes.isNotEmpty() -> fixes + ("Try again" to { submit(label) }); else -> listOf("Try again" to { submit(label) }) })
    }

    /** /holdings, /positions… — read Kite directly and show the card; no model needed. */
    private fun runKite(section: String, label: String) = appTurn(label, "Reading your Kite $section…") { kiteOutcome(section, label) }

    private suspend fun kiteOutcome(section: String, label: String): Outcome {
        val t0 = System.nanoTime()
        val json = kite.account(section)
        if (!ToolJson.ok(json)) return failure(json, label)
        rememberKite(section, json)
        return Outcome(ToolJson.summary(json) ?: "Here it is.",
            ToolEvent("kite_account", "Read Kite $section", true, json, """{"section":"$section"}""", (System.nanoTime() - t0) / 1_000_000))
    }

    private fun runChart(symbol: String, period: String?, source: ChatFlow.Source, label: String) = appTurn(label, "Charting $symbol…") { chartOutcome(symbol, period, source, label) }

    private suspend fun chartOutcome(symbol: String, period: String?, source: ChatFlow.Source, label: String): Outcome {
        val t0 = System.nanoTime()
        val args = """{"symbol":"$symbol","period":"${period ?: "6m"}"}"""
        val isIndex = symbol.uppercase() in setOf("NIFTY", "NIFTY50", "SENSEX", "BANKNIFTY", "^NSEI", "^BSESN", "^NSEBANK")
        val effectiveSource = if (isIndex && prefs.webOn) ChatFlow.Source.WEB else source
        var json = if (effectiveSource == ChatFlow.Source.KITE) kite.history(symbol, period) else web.quote(symbol, period)
        var tool = if (effectiveSource == ChatFlow.Source.KITE) "kite_chart" else "web_quote"
        // Kite can't chart everything (indices, unlisted symbols): try the web feed when it's allowed.
        if (!ToolJson.ok(json) && effectiveSource == ChatFlow.Source.KITE && prefs.webOn && !json.contains("\"expired\":true")) {
            web.quote(symbol, period).takeIf { ToolJson.ok(it) }?.let { json = it; tool = "web_quote" }
        }
        if (!ToolJson.ok(json)) return failure(json, label)
        return Outcome(ToolJson.summary(json).orEmpty(), ToolEvent(tool, "Charted $symbol", true, json, args, (System.nanoTime() - t0) / 1_000_000))
    }

    /** /fd, /goal, /grow, /move, /tax — the calculator itself, on the real portfolio when Kite is connected. */
    private fun runTool(name: String, args: String, label: String) = appTurn(label, "Running the numbers…") { toolOutcome(name, args, label) }

    private suspend fun toolOutcome(name: String, args: String, label: String): Outcome {
        if (kite.connected && kiteRows.isEmpty() && stockProvider() == null) rememberKite("holdings", kite.account("holdings"))
        turnStock = null
        val t0 = System.nanoTime()
        val json = directTools.execute(name, args)
        val ev = ToolEvent(name, directTools.defs.firstOrNull { it.name == name }?.label ?: name, ToolJson.ok(json), json, args, (System.nanoTime() - t0) / 1_000_000)
        if (!ev.ok) {
            val needsPortfolio = host.stock == null
            return Outcome("⚠️ " + (if (needsPortfolio) "This works on a portfolio or a stock, and none is loaded." else ToolJson.error(json) ?: "Couldn't calculate that."),
                chips = when {
                    needsPortfolio && kite.link != ChatFlow.Kite.CONNECTED -> { pending = label; listOf((if (kite.link == ChatFlow.Kite.EXPIRED) "Reconnect Kite" else "Connect Kite") to { onKitePill(kite.state.value) }) }
                    else -> listOf("Try again" to { submit(label) })
                })
        }
        return Outcome(ToolJson.summary(json) ?: "Done.", ev)
    }

    private var downloadJob: Job? = null

    /**
     * A live card for a market-history download: progress bar, days done, time left and Stop, updated
     * from the pack's state until it is ready (then it offers what to run next) or fails (then Retry).
     */
    private fun watchDownload() {
        val pack = com.quantonedge.app.ai.data.MarketPack.get(context)
        watchArtifact("market history", "Straight from NSE's public archive to this phone. You can keep chatting.", "days", pack.state, stop = { pack.cancel() },
            retry = { submit("/data update") }, next = listOf("/brief", "/strategies", "/anomalies"))
    }

    private fun watchKnowledge() {
        val kb = com.quantonedge.app.ai.data.KnowledgePack.get(context)
        watchArtifact("knowledge bank", "From the project's site; checked before use.", "KB", kb.state, stop = { kb.delete() }, retry = { kb.install() }, next = listOf("/screens", "/learn"))
    }

    /** What each artifact is, for the "needs a download" card. */
    private data class Offer(val name: String, val what: String, val buttons: List<Pair<String, () -> Unit>>)

    /**
     * The command needs something that isn't on the phone. Say what and why, offer the download, show live
     * progress, then run the command the user asked for — the dependency step of the chat's life cycle.
     */
    private fun offerArtifact(artifact: String, pending: String) {
        val market = com.quantonedge.app.ai.data.MarketPack.get(context); val kb = com.quantonedge.app.ai.data.KnowledgePack.get(context)
        val then = { scope.launch { kotlinx.coroutines.delay(300); submit(pending) }; Unit }
        val offer = when (artifact) {
            "market" -> Offer("market history", "$pending works on your own copy of NSE's daily prices, downloaded by this phone from NSE's public archive (about 25 MB a year). 3 years gives fair backtests.",
                listOf("Download 3 years" to { market.tier = com.quantonedge.app.ai.data.MarketPack.Tier.Y3; market.install(); watchArtifact("market history", "From NSE's public archive to this phone.", "days", market.state, { market.cancel() }, { market.install() }, emptyList(), then) },
                       "1 year (quicker)" to { market.tier = com.quantonedge.app.ai.data.MarketPack.Tier.Y1; market.install(); watchArtifact("market history", "From NSE's public archive to this phone.", "days", market.state, { market.cancel() }, { market.install() }, emptyList(), then) }))
            "knowledge" -> Offer("strategy knowledge bank", "$pending searches 500 community stock screens with their rules (about ${kb.spec.bytes / 1000} KB, from the project's site, checked by checksum).",
                listOf("Download (${kb.spec.bytes / 1000} KB)" to { kb.install(); watchArtifact("knowledge bank", "From the project's site; checked before use.", "KB", kb.state, { kb.delete() }, { kb.install() }, emptyList(), then) }))
            else -> return
        }
        startThread(); setPills(emptyList()); addUser(pending)
        val card = k.card {
            addView(k.text("This needs the ${offer.name}", 15f, Pal.TEXT, 500)); addView(k.space(6))
            addView(k.text(offer.what, 13f, Pal.MUTED).apply { setLineSpacing(0f, 1.3f) }); addView(k.space(12))
            offer.buttons.forEachIndexed { i, (label, go) -> addView(k.button(label, primary = i == 0) { go() }, k.lp(MATCH_PARENT).apply { topMargin = if (i > 0) k.dp(8) else 0 }) }
            addView(k.text("Manage everything on the phone: menu ⋮ → Models & data", 11.5f, Pal.DIM).apply { setPadding(0, k.dp(10), 0, 0) })
        }
        list.addView(card, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }); scrollToEnd()
    }

    /**
     * A live card for any download: progress bar, amount done, time left and Stop, updated from the artifact's
     * state until it is ready (then [onReady], or buttons for [next]) or fails (then Retry).
     */
    private fun watchArtifact(name: String, note0: String, unit: String, flow: kotlinx.coroutines.flow.StateFlow<com.quantonedge.app.ai.data.Artifacts.State>,
                              stop: () -> Unit, retry: () -> Unit, next: List<String>, onReady: (() -> Unit)? = null) {
        if (downloadJob?.isActive == true) return
        downloadJob = scope.launch {
            turnJob?.join()
            val s0 = flow.value
            if (!(s0 is com.quantonedge.app.ai.data.Artifacts.State.Downloading || s0 is com.quantonedge.app.ai.data.Artifacts.State.Updating || s0 is com.quantonedge.app.ai.data.Artifacts.State.Verifying)) {
                if (s0 is com.quantonedge.app.ai.data.Artifacts.State.Ready) onReady?.invoke()
                return@launch
            }
            val title = k.text("Downloading $name…", 15f, Pal.TEXT, 500)
            val bar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 1000; isIndeterminate = true
                progressTintList = android.content.res.ColorStateList.valueOf(Pal.BLUE)
                progressBackgroundTintList = android.content.res.ColorStateList.valueOf(Pal.LINE)
                indeterminateTintList = android.content.res.ColorStateList.valueOf(Pal.BLUE)
            }
            val stats = k.text("Starting…", 12.5f, Pal.MUTED)
            val note = k.text(note0, 11.5f, Pal.DIM)
            val actions = k.row()
            actions.addView(k.button("Stop", primary = false) { stop() }, k.lp(MATCH_PARENT))
            val card = k.card {
                addView(title); addView(k.space(10)); addView(bar, k.lp(MATCH_PARENT, k.dp(6))); addView(k.space(6)); addView(stats)
                addView(k.space(6)); addView(note); addView(k.space(12)); addView(actions, k.lp(MATCH_PARENT))
            }
            list.addView(card, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }); scrollToEnd()
            val t0 = System.currentTimeMillis(); var firstDone = -1L
            flow.collect { s ->
                when (s) {
                    com.quantonedge.app.ai.data.Artifacts.State.Verifying -> { title.text = "Checking the $name…"; bar.isIndeterminate = true }
                    is com.quantonedge.app.ai.data.Artifacts.State.Downloading, is com.quantonedge.app.ai.data.Artifacts.State.Updating -> {
                        val (done, total) = if (s is com.quantonedge.app.ai.data.Artifacts.State.Downloading) s.done to s.total
                            else (s as com.quantonedge.app.ai.data.Artifacts.State.Updating).done.toLong() to s.total.toLong()
                        if (total > 0) {
                            if (firstDone < 0) firstDone = done
                            bar.isIndeterminate = false; bar.progress = (done * 1000 / total).toInt()
                            val secs = (System.currentTimeMillis() - t0) / 1000.0
                            val left = if (done > firstDone && secs > 1) ((total - done) * secs / (done - firstDone)).toLong() else null
                            title.text = "Downloading $name… ${done * 100 / total}%"
                            stats.text = (if (unit == "KB") "${done / 1000} of ${total / 1000} KB" else "$done of $total $unit") + (left?.let { " · about ${if (it >= 60) "${it / 60} min" else "$it s"} left" } ?: "")
                        }
                    }
                    is com.quantonedge.app.ai.data.Artifacts.State.Ready -> {
                        bar.isIndeterminate = false; bar.progress = 1000
                        title.text = "✓ ${name.replaceFirstChar { it.uppercase() }} ready"
                        stats.text = listOf(s.version, s.note, if (s.bytes >= 1_000_000) "${s.bytes / 1_000_000} MB" else "${s.bytes / 1000} KB").filter { it.isNotBlank() }.joinToString(" · ")
                        actions.removeAllViews()
                        if (onReady != null) { note.text = "Running what you asked…"; scrollToEnd(); onReady(); cancel() }
                        note.text = "Try what it powers:"
                        next.forEach { cmd ->
                            actions.addView(k.button(cmd, primary = cmd == "/brief") { submit(cmd) }, k.lp(0, WRAP_CONTENT, 1f).apply { marginEnd = k.dp(6) })
                        }
                        scrollToEnd(); cancel()
                    }
                    is com.quantonedge.app.ai.data.Artifacts.State.Failed -> {
                        bar.visibility = GONE; title.text = "⚠️ Download stopped"; stats.text = s.message
                        note.text = "Anything already downloaded is kept. Tap Retry to try again."
                        actions.removeAllViews(); actions.addView(k.button("Retry", primary = true) { retry() }, k.lp(MATCH_PARENT)); cancel()
                    }
                    is com.quantonedge.app.ai.data.Artifacts.State.Stale, com.quantonedge.app.ai.data.Artifacts.State.NotInstalled -> {
                        bar.visibility = GONE; title.text = "Download stopped"; stats.text = "What was downloaded is kept."
                        actions.removeAllViews(); actions.addView(k.button("Continue", primary = true) { retry() }, k.lp(MATCH_PARENT)); cancel()
                    }
                    else -> Unit
                }
            }
        }
    }

    @Volatile private var refreshedAt = 0L

    /** Runs whatever the refresh schedule says is due; a fetch shows its live card and counts as done once it lands. */
    private fun autoRefresh() {
        refreshedAt = System.currentTimeMillis()
        scope.launch {
            val done = runCatching { refresher.runDue() }.getOrDefault(emptyList())
            val fired: List<com.quantonedge.app.ai.data.Alerts.Hit> = withContext(Dispatchers.IO) {
                runCatching { com.quantonedge.app.ai.data.Alerts.schedule(context); com.quantonedge.app.ai.data.Alerts.run(context) }.getOrDefault(emptyList()) }
            fired.forEach { h ->
                list.addView(k.text("🔔 ${h.text}", 13f, Pal.SAFFRON, 500).apply { setPadding(k.dp(16), k.dp(10), k.dp(16), 0); setOnClickListener { submit("/why ${h.rule.symbol}") } }, k.lp(MATCH_PARENT)); scrollToEnd() }
            for (d in done) {
                if (d.fetching) {
                    if (!phase.busy) watchDownload()
                    val pack = com.quantonedge.app.ai.data.MarketPack.get(context)
                    launch {
                        val end = pack.state.first { it is com.quantonedge.app.ai.data.Artifacts.State.Ready || it is com.quantonedge.app.ai.data.Artifacts.State.Failed }
                        if (end is com.quantonedge.app.ai.data.Artifacts.State.Ready) { refresher.fetched(d.task.id); refreshTickers() }
                    }
                } else if (d.task.every != com.quantonedge.app.ai.data.Refresh.Every.DAILY && d.task.every != com.quantonedge.app.ai.data.Refresh.Every.WEEKLY || !d.note.contains("up to date") && !d.note.contains("No gaps")) {
                    list.addView(k.text("🔄 ${d.note}", 11.5f, Pal.DIM).apply { gravity = Gravity.CENTER; setPadding(k.dp(16), k.dp(10), k.dp(16), 0) }, k.lp(MATCH_PARENT)); scrollToEnd()
                }
            }
        }
    }

    private val onTickerTap: (String) -> Unit = { sym -> symbolMenu(sym) }
    private val onEntityTap: (StockOntology.Entity) -> Unit = { entity -> entityMenu(entity) }
    private val onActionRun: (String) -> Unit = { c -> runAction(c) }

    /** Symbols the tap targets recognise: market history, Kite holdings, the watch list, and [StockOntology]. */
    private fun refreshTickers() {
        // the snapshot header is a few KB, so this is quick enough to run before the thread renders
        val known = com.quantonedge.app.ai.data.MarketPack.get(context).symbols() + kite.knownSymbols.map { it.uppercase() } + watch.symbols.map { it.uppercase() }
        Tickers.known = known
        Tickers.onTap = onTickerTap
        Tickers.onEntityTap = onEntityTap
        Actions.onRun = onActionRun
    }

    /** A tapped action anywhere in the chat: a command, a fix, or a sentence to finish in the box. */
    private fun runAction(c: String) {
        when {
            c == "Allow web access" -> { pending = lastQuestion; askWeb(null) }
            c.startsWith("https://") -> openUrl(c)                // a filing, SEBI notice or news story: open it in the browser
            c.endsWith("…") -> { input.setText(c.removeSuffix("…").trimEnd() + " "); input.setSelection(input.text.length); input.requestFocus() }
            phase.busy -> android.widget.Toast.makeText(context, "One moment — finishing the current answer", android.widget.Toast.LENGTH_SHORT).show()
            else -> { if (via == null) via = "action"; submit(c) }
        }
    }

    // where the last touch landed, so the ticker wheel opens around the finger
    private var touchX = 0f; private var touchY = 0f
    override fun dispatchTouchEvent(ev: android.view.MotionEvent): Boolean {
        if (ev.actionMasked == android.view.MotionEvent.ACTION_DOWN) { touchX = ev.x; touchY = ev.y }
        return super.dispatchTouchEvent(ev)
    }
    private var wheel: TickerWheel? = null

    /** Tap or long-press a ticker anywhere in the chat: its actions fan out on a wheel around the finger. */
    private fun symbolMenu(sym: String) {
        val resolved = StockOntology.resolve(sym)
        if (resolved != null) { entityMenu(resolved); return }
        if (wheel != null) return
        val items = TickerWheel.items(sym, prefs.webOn, "market" in readyArtifacts())
        openWheel(sym, "Stock", items, "ticker:$sym")
    }

    /** Tap any typed entity (STOCK, IPO, COMPANY, SECTOR, INDEX) anywhere in a reply or card. */
    private fun entityMenu(entity: StockOntology.Entity) {
        if (wheel != null) return
        val items = TickerWheel.itemsFor(entity, prefs.webOn, "market" in readyArtifacts())
        val label = entity.symbol ?: entity.shortName
        openWheel(label, entity.type.label, items, "entity:${entity.type.name}:${entity.id}")
    }

    private fun openWheel(centerLabel: String, badge: String?, items: List<Triple<String, String, String>>, viaTag: String) {
        val w = TickerWheel(context, k, centerLabel, items, touchX, touchY, onPick = { c ->
            if (c.startsWith("ask:")) { input.setText(c.removePrefix("ask:")); input.setSelection(input.text.length); input.requestFocus() }
            else { via = viaTag; submit(c) }
        }, onClose = { wheel?.let { removeView(it) }; wheel = null; blurBehind(false) }, badge = badge)
        wheel = w
        blurBehind(true)
        context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken, 0)
        addView(w, LayoutParams(MATCH_PARENT, MATCH_PARENT)); w.open()
    }

    /** Softly blurs the chat behind the wheel (Android 12+; older phones get the dim alone). */
    private fun blurBehind(on: Boolean) {
        if (android.os.Build.VERSION.SDK_INT < 31) return
        for (i in 0 until childCount) { val v = getChildAt(i); if (v !is TickerWheel)
            v.setRenderEffect(if (on) android.graphics.RenderEffect.createBlurEffect(k.dpf(10), k.dpf(10), android.graphics.Shader.TileMode.CLAMP) else null) }
    }

    // ---------------------------------------------------------------- setup agent

    private fun setupPrefs() = context.getSharedPreferences("quantonedge_setup", Context.MODE_PRIVATE)
    private var setupJob: Job? = null

    /** The model's download state, in the same life cycle as every other artifact. */
    private fun modelArtifact(): com.quantonedge.app.ai.data.Artifacts.State = when (val s = mm.state.value) {
        ModelManager.State.Ready -> com.quantonedge.app.ai.data.Artifacts.State.Ready("Gemma 4 E2B", ModelSpec.SIZE_BYTES, 0)
        is ModelManager.State.Downloading -> if (s.paused) com.quantonedge.app.ai.data.Artifacts.State.Paused(s.reason ?: "waiting", com.quantonedge.app.ai.data.Artifacts.State.Downloading(s.done, s.total)) else com.quantonedge.app.ai.data.Artifacts.State.Downloading(s.done, s.total)
        is ModelManager.State.Verifying -> com.quantonedge.app.ai.data.Artifacts.State.Verifying
        is ModelManager.State.Failed -> com.quantonedge.app.ai.data.Artifacts.State.Failed(s.message)
        is ModelManager.State.NotEnoughSpace -> com.quantonedge.app.ai.data.Artifacts.State.Failed("needs ${DownloadText.bytes(s.needBytes)} free")
        else -> com.quantonedge.app.ai.data.Artifacts.State.NotInstalled
    }

    private fun setupFacts() = com.quantonedge.app.ai.data.Setup.Facts(modelArtifact(), com.quantonedge.app.ai.data.MarketPack.get(context).state.value,
        com.quantonedge.app.ai.data.KnowledgePack.get(context).state.value, prefs.webOn, kite.connected)

    /** True once everything the user chose is set up (the empty chat stops offering setup). */
    private fun setupDone(): Boolean {
        val chosen = com.quantonedge.app.ai.data.Setup.decode(setupPrefs().getString("chosen", null)) ?: return false
        val f = setupFacts(); val started = setupPrefs().getBoolean("started", false)
        return com.quantonedge.app.ai.data.Setup.phase(started, com.quantonedge.app.ai.data.Setup.Step.entries.associateWith { com.quantonedge.app.ai.data.Setup.status(it, it in chosen, started, f) }) == com.quantonedge.app.ai.data.Setup.Phase.DONE
    }

    /**
     * The one-tap setup agent: pick what you want, then everything starts at once — downloads in parallel, web
     * switched on, Kite waiting for your login. Each row shows its live status; choices are kept, so the card
     * picks up where it was after a restart.
     */
    fun showSetup() {
        startThread(); setPills(emptyList())
        val chosen = (SU.decode(setupPrefs().getString("chosen", null)) ?: SU.Step.entries.filter { it.byDefault }.toSet()).toMutableSet()
        var started = setupPrefs().getBoolean("started", false)
        val head = k.text("", 16f, Pal.TEXT, 600); val sub = k.text("", 12.5f, Pal.MUTED).apply { setLineSpacing(0f, 1.3f) }
        val rows = k.column(); val action = k.column()
        val card = k.card {
            addView(k.text("SETUP", 10.5f, Pal.BLUE, 700).apply { letterSpacing = 0.08f })
            addView(head); addView(sub); addView(k.space(8)); addView(rows, k.lp(MATCH_PARENT)); addView(k.space(10)); addView(action, k.lp(MATCH_PARENT))
            addView(k.text("Everything downloads straight to this phone and is checked before use. Change any of it later in ⋮ → Models & data.", 11f, Pal.DIM).apply { setPadding(0, k.dp(10), 0, 0) })
        }
        fun save() = setupPrefs().edit().putString("chosen", SU.encode(chosen)).putBoolean("started", started).apply()
        lateinit var render: () -> Unit
        fun startStep(step: SU.Step) {
            when (step) {
                SU.Step.MODEL -> mm.start(wifiOnly = true)
                SU.Step.MARKET -> com.quantonedge.app.ai.data.MarketPack.get(context).let { it.tier = com.quantonedge.app.ai.data.MarketPack.Tier.Y3; it.install() }
                SU.Step.KNOWLEDGE -> com.quantonedge.app.ai.data.KnowledgePack.get(context).install()
                SU.Step.WEB -> { prefs.webOn = true; session.invalidate(); renderWebPill() }
                SU.Step.KITE -> Unit                       // needs the user's own login on Zerodha's page
            }
        }
        render = {
            val f = setupFacts()
            val states = SU.Step.entries.associateWith { SU.status(it, it in chosen, started, f) }
            val phase = SU.phase(started, states)
            head.text = SU.headline(phase, states)
            sub.text = when { !started -> "Pick what you want; it all starts at once."; phase == SU.Phase.DONE -> "Everything you picked is ready on this phone."
                phase == SU.Phase.NEEDS_YOU -> "Tap the highlighted step to finish."; else -> "You can keep chatting while it works." }
            rows.removeAllViews()
            for (step in SU.Step.entries) {
                val st = states.getValue(step)
                val row = k.row().apply { setPadding(0, k.dp(7), 0, k.dp(7)) }
                val on = step in chosen
                if (!started) row.addView(k.text(if (on) "☑" else "☐", 18f, if (on) Pal.BLUE else Pal.DIM), k.lp(k.dp(30)))
                row.addView(k.text(step.icon, 17f, Pal.TEXT), k.lp(k.dp(30)))
                row.addView(k.column().apply {
                    addView(k.text(step.title, 13.5f, Pal.TEXT, 500))
                    addView(k.text("${step.size} · ${step.why}", 11f, Pal.MUTED).apply { maxLines = 2 })
                    if (st is SU.S.Running && st.pct != null) addView(android.widget.ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
                        max = 100; progress = st.pct; progressTintList = android.content.res.ColorStateList.valueOf(Pal.BLUE)
                        progressBackgroundTintList = android.content.res.ColorStateList.valueOf(Pal.LINE) }, k.lp(MATCH_PARENT, k.dp(4)).apply { topMargin = k.dp(5) })
                }, k.lp(0, WRAP_CONTENT, 1f))
                val (label, color) = when (st) {
                    is SU.S.Done -> "✓ Ready" to Pal.GREEN; is SU.S.Running -> (st.pct?.let { "$it%" } ?: st.note.ifBlank { "working" }) to Pal.BLUE
                    SU.S.Waiting -> (if (started) "queued" else "") to Pal.MUTED; SU.S.Skipped -> (if (started) "skipped" else "") to Pal.DIM
                    is SU.S.NeedsYou -> st.action to Pal.SAFFRON; is SU.S.Failed -> "Retry" to Pal.RED
                }
                row.addView(k.text(label, 12f, color, 600).apply {
                    setPadding(k.dp(8), 0, 0, 0); maxLines = 1
                    when (st) {
                        is SU.S.NeedsYou -> setOnClickListener { onKitePill(kite.state.value) }
                        is SU.S.Failed -> setOnClickListener { startStep(step); render() }
                        else -> Unit
                    }
                })
                if (!started && st !is SU.S.Done) row.setOnClickListener { if (on) chosen.remove(step) else chosen.add(step); save(); render() }
                rows.addView(row, k.lp(MATCH_PARENT))
            }
            action.removeAllViews()
            when (phase) {
                SU.Phase.NOT_STARTED -> action.addView(k.button("⚡ Set up everything", primary = true) {
                    started = true; save()
                    SU.toStart(chosen, SU.Step.entries.associateWith { SU.status(it, it in chosen, true, setupFacts()) }).forEach { startStep(it) }
                    render()
                }, k.lp(MATCH_PARENT))
                SU.Phase.FAILED -> action.addView(k.button("Retry what didn't finish", primary = true) {
                    SU.toStart(chosen, SU.Step.entries.associateWith { SU.status(it, it in chosen, true, setupFacts()) }).forEach { startStep(it) }; render()
                }, k.lp(MATCH_PARENT))
                SU.Phase.DONE -> { setupJob?.cancel(); setPills(listOf("/brief", "/strategies", "/screens", "/learn")) }
                else -> Unit
            }
        }
        list.addView(card, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }); render(); scrollToEnd()
        setupJob?.cancel()
        setupJob = scope.launch {
            combine(mm.state, com.quantonedge.app.ai.data.MarketPack.get(context).state, com.quantonedge.app.ai.data.KnowledgePack.get(context).state, kite.state) { _, _, _, _ -> }
                .collect { render() }
        }
    }

    // ---------------------------------------------------------------- live voice

    private var live: LiveVoice? = null
    private var voiceAwaiting = false
    private var lastDoneText = ""

    /** Opens live voice; asks for the microphone first (only when you tap the mic). */
    fun startLive() {
        if (live != null) return
        if (context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            val a = context as? android.app.Activity
            if (a != null) a.requestPermissions(arrayOf(android.Manifest.permission.RECORD_AUDIO), MIC_REQUEST)
            else say("", "Open QuantOnEdge from your home screen once to allow the microphone, then voice works here too.")
            return
        }
        context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken, 0)
        val v = LiveVoice(context, k, ask = { text -> voiceAsk(text) }, onInterrupt = { voiceAwaiting = false }, onClose = {
            live?.let { chatCol?.removeView(it) }; live = null; voiceAwaiting = false
            inputWrap?.visibility = VISIBLE; backOff(); emitVisualState()
        })
        v.bias = { (kiteHoldings().map { it.name } + watch.symbols).distinct() }
        live = v
        // the dock takes the input bar's place; the conversation stays on screen above it
        inputWrap?.visibility = GONE; modeRow.visibility = GONE
        chatCol?.addView(v, k.lp(MATCH_PARENT)); v.open(); backOn(); scrollToEnd()
    }

    /** What you said in voice mode. Like talking over someone, a new question replaces one still being answered. */
    private fun voiceAsk(text: String, waited: Int = 0) {
        if (live == null) return
        if (phase.busy) {
            if (waited == 0) { voiceAwaiting = false; stopGenerating() }
            if (waited < 30) { postDelayed({ voiceAsk(text, waited + 1) }, 100); return }
            live?.answer("One moment, I'm still finishing the last question."); return
        }
        via = "voice"
        submit(text)
    }

    /** Back ends voice first (Android 13+; on 12, back closes the chat, which ends voice too). */
    private var backCb: Any? = null
    private fun backOn() {
        if (android.os.Build.VERSION.SDK_INT < 33 || backCb != null) return
        val a = context as? android.app.Activity ?: return
        val cb = android.window.OnBackInvokedCallback { live?.end() }
        a.onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb); backCb = cb
    }
    private fun backOff() {
        if (android.os.Build.VERSION.SDK_INT < 33) return
        val cb = backCb as? android.window.OnBackInvokedCallback ?: return
        (context as? android.app.Activity)?.onBackInvokedDispatcher?.unregisterOnBackInvokedCallback(cb); backCb = null
    }

    /** The app went to the background: voice and dictation pause (the microphone closes) until you're back. */
    fun onPause() { live?.hold(); dictation?.cancel() }

    /** Alerts notify after each close; Android 13+ asks once, the first time an alert is set. */
    private fun askNotifications() {
        if (android.os.Build.VERSION.SDK_INT < 33) return
        if (context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED) return
        (context as? android.app.Activity)?.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), NOTIFY_REQUEST)
    }

    /** From the activity after the microphone permission prompt. */
    fun onMicPermission(granted: Boolean) {
        if (granted && dictateAfterPermission) { dictateAfterPermission = false; dictate(); return }
        dictateAfterPermission = false
        if (granted) startLive()
        else say("", "Voice needs the microphone. Your speech is recognised on the phone by Android and never leaves it. You can allow it any time in Settings → Apps → QuantOnEdge → Permissions.")
    }

    /** Whether a terminal step used the network (for the privacy line). */
    private fun Terminal_needsWeb(name: String) = name.startsWith("term_") && com.quantonedge.app.ai.term.Terminal.find(name.removePrefix("term_"))?.needsWeb == true

    /** Whether a plan step's need is met right now, or why not. */
    private fun unmet(need: String?): Pair<String, () -> Unit>? = when (need) {
        "kite" -> if (kite.connected) null else ("needs Kite connected (read-only)" to { onKitePill(kite.state.value) })
        "web" -> if (prefs.webOn) null else ("needs web access" to { pending = lastQuestion; askWeb(null) })
        "market" -> if ("market" in readyArtifacts()) null else ("needs market history" to { submit("/data 3y") })
        "knowledge" -> if ("knowledge" in readyArtifacts()) null else ("needs the knowledge bank" to { submit("/data knowledge") })
        else -> null
    }

    /** Returns smoothly to a previously active entity/topic after a mid-flow tangent. */
    private fun returnToTopic(frame: ConversationContext.TopicFrame, entity: StockOntology.Entity, display: String) {
        activeEntities = listOf(entity)
        convo.recordTurn(display, listOf(entity), frame.lastCommand)
        convo.saveTo(ctxFile())
        val peers = StockOntology.peersOf(entity, 4)
        val body = buildString {
            append("### Back to ${entity.name}\n")
            append("**${entity.type.label}**")
            entity.sector?.let { append(" · $it") }
            append("\n\n### Key Context\n")
            if (entity.note.isNotBlank()) append("- **Latest remembered:** ${entity.note}\n")
            if (peers.isNotEmpty()) append("- **Listed peers:** ${peers.joinToString(", ")}\n")
            append("- Pick any next step below, or tap **${entity.shortName}** for all actions.")
        }
        say(display, body)
        val pills = ContextPills.entityPills(entity, prefs.webOn)
        setPills(pills, remember = true) { submit(it) }
    }

    /** Resumes remaining unfinished steps of a paused/interrupted multi-step plan without repeating done steps. */
    private fun resumeSuspendedPlan(sp: ConversationContext.SuspendedPlan, display: String) {
        convo.clearSuspendedPlan()
        sp.entityId?.let { StockOntology.resolve(it) }?.let { ent ->
            activeEntities = (listOf(ent) + activeEntities.filter { it.id != ent.id }).take(6)
            convo.recordTurn(sp.originalQuestion, listOf(ent))
        }
        convo.saveTo(ctxFile())
        val plan = Planner.Plan("Resuming: ${sp.goal}", sp.remainingSteps)
        runPlan(plan, display, priorRan = sp.ranCommands, priorDone = sp.completedSummaries)
    }

    /**
     * Runs a plan as one turn: a plan card whose steps tick off as they run, each step's own card as it lands,
     * then a wrap-up of what it shows and what to do next. If cancelled mid-way, remaining steps are suspended
     * in [convo] so saying "continue" or tapping Resume picks up right where it stopped.
     */
    private fun runPlan(
        plan: Planner.Plan,
        label: String,
        priorRan: Set<String> = emptySet(),
        priorDone: List<Pair<String, String>> = emptyList(),
    ) {
        startThread(); setPills(emptyList()); addUser(label)
        pillJobCancel()
        dispatch(ChatFlow.Ev.StartApp)
        val marks = plan.steps.map { k.text("○", 14f, Pal.DIM, 600) }
        val card = k.card {
            addView(k.text("PLAN", 10.5f, Pal.BLUE, 700).apply { letterSpacing = 0.08f })
            addView(k.text(plan.goal, 15.5f, Pal.TEXT, 600).apply { setPadding(0, k.dp(2), 0, k.dp(8)) })
            plan.steps.forEachIndexed { i, st ->
                addView(k.row().apply {
                    setPadding(0, k.dp(5), 0, k.dp(5))
                    addView(marks[i], k.lp(k.dp(26)))
                    addView(k.text("${i + 1}. ${st.title}", 13.5f, Pal.TEXT), k.lp(0, WRAP_CONTENT, 1f))
                }, k.lp(MATCH_PARENT))
            }
        }
        list.addView(card, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) }); scrollToEnd()
        fun mark(i: Int, s: String, c: Int) { marks[i].text = s; marks[i].setTextColor(c) }
        turnJob = scope.launch {
            val results = mutableListOf<String>()
            val done = mutableListOf<Planner.Done>()
            val ran = priorRan.toMutableSet()
            val completedPairs = priorDone.toMutableList()
            var nextIndex = 0
            try {
                val planEntities = mutableListOf<StockOntology.Entity>()
                for ((i, st) in plan.steps.withIndex()) {
                    nextIndex = i
                    unmet(st.needs)?.let { (why, _) -> mark(i, "–", Pal.DIM); done += Planner.Done(st, null, null, why); nextIndex = i + 1; continue }
                    val cmd = Planner.resolve(st.command, results)
                    if (cmd == null) { mark(i, "–", Pal.DIM); done += Planner.Done(st, null, null, "nothing to look up"); nextIndex = i + 1; continue }
                    mark(i, "◔", Pal.BLUE)
                    val e = runForModel(cmd)
                    if (e.ok) {
                        mark(i, "✓", Pal.GREEN); results += e.resultJson; ran += cmd
                        planEntities += StockOntology.realizeFromTool(e.name, e.resultJson, label)
                        val sum = ToolJson.summary(e.resultJson).orEmpty()
                        completedPairs += st.title to sum
                        val bot = newBot(); bot.why = "Step ${i + 1} of ${plan.steps.size} in the plan “${plan.goal}”: ${st.title.replaceFirstChar { it.lowercase() }} — it ran $cmd." +
                            (if (cmd != st.command) " (${st.command} filled in from what earlier steps found.)" else "")
                        bot.tool(e); bot.done(sum, null, null, question = cmd, step = true)
                        remember(cmd, sum, e, seenByModel = false, plan = label)
                        done += Planner.Done(st, cmd, sum, null)
                    } else if (st.optional) {
                        mark(i, "–", Pal.DIM); done += Planner.Done(st, cmd, null, ToolJson.error(e.resultJson) ?: "not available")
                    } else {
                        mark(i, "⚠", Pal.SAFFRON); done += Planner.Done(st, cmd, null, ToolJson.error(e.resultJson) ?: "didn't work")
                    }
                    nextIndex = i + 1
                    scrollToEnd()
                }
                convo.clearSuspendedPlan()
                val wrapText = Planner.wrapUp(plan, done, Planner.next(results, ran))
                rememberEntities(label, wrapText, planEntities)
                val next = (Planner.next(results, ran) + activeEntities.take(2).flatMap { ContextPills.entityPills(it, prefs.webOn) })
                    .filter { it.trim().lowercase() !in ran.map { r -> r.trim().lowercase() } }.distinct().take(6)
                val wrapCard = Planner.wrapUpCard(plan, done, results, next)
                val wrapEv = ToolEvent("term_plan_verdict", "Executive decision summary", true, wrapCard)
                val wrap = newBot(); wrap.why = "Executive decision card synthesized from the completed live desk modules above."
                wrap.tool(wrapEv)
                wrap.done(wrapText, null, null, question = label)
                remember(label, wrapText, wrapEv, seenByModel = false)
                lastQuestion = label
                finishTurn()
                setPills((convo.resumePills(activeEntities.firstOrNull()?.id).filter { it.startsWith("▶ ") } + next.take(5)).distinct().take(6)); scrollToEnd()
            } catch (c: CancellationException) {
                withContext(NonCancellable) {
                    val remaining = plan.steps.drop(nextIndex)
                    val primary = StockOntology.findInText(label).firstOrNull()?.entity
                    if (remaining.isNotEmpty()) {
                        convo.suspendPlan(plan, label, primary?.id, remaining, completedPairs, ran)
                        primary?.let { convo.recordTurn(label, listOf(it)) }
                        convo.saveTo(ctxFile())
                        notice("⏸ Paused “${plan.goal}” with ${remaining.size} step${if (remaining.size > 1) "s" else ""} left — say “continue” or tap Resume anytime.")
                    }
                    finishTurn(ChatFlow.Ev.Stopped)
                    val resume = convo.resumePills()
                    setPills((resume + lastPills).distinct().take(6), remember = false) { pill ->
                        if (pill.startsWith("▶ Resume")) submit("continue")
                        else if (pill.startsWith("↩ Back to ")) submit("back to ${pill.removePrefix("↩ Back to ")}")
                        else (lastPillTap ?: { x: String -> submit(x.replace(Regex("^\\S+\\s{2}"), "")) })(pill)
                    }
                }
            }
        }
    }

    /** A terminal feature: fetch, build its card, show it. Same turn life cycle as every other app-only command. */
    private fun runTerm(id: String, arg: String, label: String) {
        if (com.quantonedge.app.ai.term.Terminal.find(id) == null) return showHelp()
        val status = when (id) {
            "tape" -> when (arg.lowercase()) {
                "deals" -> "Scanning bulk, block & delivery flows…"
                "filings" -> "Reading live NSE & BSE filings…"
                "folio" -> "Checking signals on your holdings…"
                else -> "Scanning live market anomalies & signals…"
            }
            "deepcompare" -> "Comparing valuation, 5Y CAGR & risk…"
            "delivery" -> "Reading NSE delivery archive…"
            "bse" -> "Fetching live NSE & BSE filings…"
            "amfi" -> "Reading AMFI daily NAV dump…"
            "sync" -> "Checking & syncing all local data…"
            "dcf" -> "Running 2-stage DCF & Reverse-DCF…"
            "fscore" -> "Scoring 9-point quality & momentum…"
            "montecarlo" -> "Running 1,000-path wealth simulation…"
            "pairs" -> "Computing statistical spread z-score…"
            "partoi", "partvol" -> "Reading FII, DII & Pro F&O positioning…"
            "foban" -> "Checking NSE F&O security ban list…"
            "cmvolt" -> "Reading NSE clearing volatility data…"
            "wk52" -> "Scanning adjusted 52-week highs & lows…"
            "artifacts" -> "Matching best visual artifacts…"
            "deskindex" -> "Opening 210+ desk tool directory…"
            else -> "Analyzing ${Labels.clean(label).lowercase()}…"
        }
        appTurn(label, status) { termOutcome(id, arg, label) }
    }

    private suspend fun termOutcome(id: String, arg: String, label: String): Outcome {
        val feature = com.quantonedge.app.ai.term.Terminal.find(id) ?: return Outcome("⚠️ Unknown command /$id")
        run {
            if (kite.connected && kiteRows.isEmpty()) rememberKite("holdings", kite.account("holdings"))
            val t0 = System.nanoTime()
            val json = web.term(feature, arg, kiteHoldings(), watch.symbols)
            if (!ToolJson.ok(json)) return failure(json, label)
            return Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("term_$id", feature.help.take(28), true, json,
                com.google.gson.JsonObject().apply { addProperty("command", "/$id $arg".trim()) }.toString(), (System.nanoTime() - t0) / 1_000_000))
        }
    }

    private fun runWeb(kind: ChatFlow.WebKind, query: String, label: String) {
        if (kind == ChatFlow.WebKind.SEARCH && mm.isReady()) { webAnswer(query, label); return }
        appWeb(kind, query, label)
    }

    /** Value first: the phone searches, the on-device model writes the answer from those results only, the sources sit under it as short citations. */
    private fun webAnswer(query: String, label: String) {
        val args = com.google.gson.JsonObject().apply { addProperty("query", query) }.toString()
        sendToModel(label, label, ChatSession.Prep("Searching the web…") {
            val t0 = System.nanoTime()
            val (forModel, forCard) = web.search(query)
            val ev = ToolEvent("web_search", "Searched the web", ToolJson.ok(forCard), forCard, args, (System.nanoTime() - t0) / 1_000_000)
            (if (ToolJson.ok(forCard)) WEB_ANSWER + forModel else "") to listOf(ev)
        })
    }

    private fun appWeb(kind: ChatFlow.WebKind, query: String, label: String) = appTurn(label, when (kind) {
        ChatFlow.WebKind.SEARCH -> "Searching the web…"; ChatFlow.WebKind.PRICE -> "Getting the latest price…"; ChatFlow.WebKind.EVENTS -> "Looking up company events…"
        ChatFlow.WebKind.CALENDAR -> "Reading the market calendar…"; ChatFlow.WebKind.IPO -> "Checking IPOs…"; ChatFlow.WebKind.GMP -> "Reading the grey-market premium…"
    }) { webOutcome(kind, query, label) }

    private suspend fun webOutcome(kind: ChatFlow.WebKind, query: String, label: String): Outcome {
        val t0 = System.nanoTime()
        val args = com.google.gson.JsonObject().apply { addProperty("query", query) }.toString()
        fun ms() = (System.nanoTime() - t0) / 1_000_000
        return when (kind) {
            ChatFlow.WebKind.SEARCH -> {
                val json = web.search(query).second
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(WebData.extractBriefing(WebData.resultsOf(json)), ToolEvent("web_search", "Searched the web", true, json, args, ms()))
            }
            ChatFlow.WebKind.PRICE -> {
                val json = web.quote(query, "6m")
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("web_quote", "Got the price", true, json, args, ms()))
            }
            ChatFlow.WebKind.CALENDAR -> {
                if (kite.connected && kiteRows.isEmpty()) rememberKite("holdings", kite.account("holdings"))      // so your own stocks can be marked
                val json = web.calendar(query, (kiteHoldings().map { it.name } + kite.knownSymbols).map { it.uppercase() }.toSet())
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("web_calendar", "Read the calendar", true, json, args, ms()))
            }
            ChatFlow.WebKind.GMP -> {
                val json = web.gmp(query)
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("web_gmp", "Read the grey market", true, json, args, ms()))
            }
            ChatFlow.WebKind.IPO -> {
                val json = web.ipo()
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("web_ipo", "Checked IPOs", true, json, args, ms()))
            }
            ChatFlow.WebKind.EVENTS -> {
                val json = web.events(query)
                if (!ToolJson.ok(json)) return failure(json, label)
                Outcome(ToolJson.summary(json).orEmpty(), ToolEvent("web_events", "Found events", true, json, args, ms()))
            }
        }
    }

    private data class CachedTool(val event: ToolEvent, val at: Long)
    private val toolCache = object : LinkedHashMap<String, CachedTool>(128, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedTool>?) = size > 120
    }
    private val nonCacheableCmds = setOf("alert", "data", "remember", "forget", "clear", "compact", "setup")

    /**
     * Runs any data command for the planner or the AI model's run_command tool, reusing fresh cached
     * results (2-minute TTL) so multi-step plans and follow-ups don't wastefully re-fetch the same feeds.
     */
    suspend fun runForModel(command: String, bypassCache: Boolean = false): ToolEvent {
        val cmd = command.trim().let { if (it.startsWith("/")) it else "/$it" }
        val cmdName = cmd.removePrefix("/").substringBefore(' ').lowercase()
        val cacheKey = cmd.replace(Regex("""\s+"""), " ").lowercase()
        if (!bypassCache && cmdName !in nonCacheableCmds) {
            synchronized(toolCache) {
                toolCache[cacheKey]?.takeIf { System.currentTimeMillis() - it.at <= TOOL_CACHE_TTL_MS }?.event
            }?.let { return it.copy(ms = 1L) }
        }
        fun fail(msg: String) = ToolEvent("run_command", cmd, false, com.google.gson.JsonObject().apply { addProperty("error", msg) }.toString(),
            com.google.gson.JsonObject().apply { addProperty("command", cmd) }.toString())
        val outcome = when (val a = ChatFlow.route(cmd, env())) {
            is ChatFlow.Action.KiteRead -> kiteOutcome(a.section, cmd)
            is ChatFlow.Action.Chart -> chartOutcome(a.symbol, a.period, a.source, cmd)
            is ChatFlow.Action.Tool -> toolOutcome(a.name, a.args, cmd)
            is ChatFlow.Action.Web -> webOutcome(a.kind, a.query, cmd)
            is ChatFlow.Action.Term -> termOutcome(a.id, a.arg, cmd)
            is ChatFlow.Action.ConnectKite -> return fail(if (a.expired) "The user's Kite login has expired; ask them to tap Reconnect Kite." else "Kite is not connected; ask the user to tap Connect Kite.")
            is ChatFlow.Action.EnableWeb -> return fail("Web access is off; ask the user to turn it on with the Web pill.")
            is ChatFlow.Action.Plan -> return fail("That's a broad question; run its parts as separate commands.")
            ChatFlow.Action.Setup -> return fail("Setup is for the user to run: tell them to type /setup.")
            is ChatFlow.Action.NeedArtifact -> return fail("That needs the ${a.artifact} download, which isn't on the phone yet. Tell the user to type ${if (a.artifact == "market") "/data 3y" else "/screens"} to get it.")
            else -> return fail("$cmd is not a data command. Use one of the commands listed in the tool description.")
        }
        WatchStore.symbolsIn(cmd).forEach { watch.add(it) }
        val ev = outcome.event ?: fail(outcome.text.removePrefix("⚠️ ").trim())
        if (ev.ok && cmdName !in nonCacheableCmds) {
            StockOntology.realizeFromTool(ev.name, ev.resultJson, cmd)
            synchronized(toolCache) { toolCache[cacheKey] = CachedTool(ev, System.currentTimeMillis()) }
        }
        return ev
    }

    private fun sendToModel(display: String, prompt: String, prep: ChatSession.Prep? = null) {
        if (phase.busy) return
        val sym = Commands.mentions(display).firstOrNull()
        if (sym != null && kite.connected && kiteRows.none { it["symbol"]?.takeIf { !it.isJsonNull }?.asString.equals(sym, true) } && sym in kite.knownSymbols) {
            // Holding details aren't loaded in this session yet: read them first, then continue.
            dispatch(ChatFlow.Ev.StartApp)
            turnJob = scope.launch {
                try { rememberKite("holdings", kite.account("holdings")) } finally { dispatch(ChatFlow.Ev.Finished) }
                sendToModelNow(display, prompt, prep)
            }
            return
        }
        sendToModelNow(display, prompt, prep)
    }

    private fun sendToModelNow(display: String, prompt: String, prep: ChatSession.Prep? = null) {
        if (phase.busy || !mm.isReady()) return
        if (session.needsCompaction) compactNow(null)          // the context is nearly full: fold the thread before this turn
        var text = prompt
        // The user moved on without asking for a redo, so the memory behind the last answer helped.
        if (awaitingFeedback.isNotEmpty()) { memoryStore.feedback(awaitingFeedback, good = true); awaitingFeedback = emptySet() }
        lastQuestion = display; lastShown = null; pillJobCancel()
        // @mentions: point the tools at that holding, or tell the model which symbol to quote.
        turnStock = null
        Commands.mentions(display).firstOrNull()?.let { sym ->
            kiteRows.firstOrNull { it["symbol"]?.takeIf { !it.isJsonNull }?.asString.equals(sym, true) }?.let { r ->
                turnStock = runCatching {
                    val qty = r["qty"].asDouble; val avg = r["avg_price"].asDouble
                    Stock.Holding(sym, qty, avg, qty * avg, r["ltp"].asDouble)
                }.getOrNull()
            }
            text += when {
                turnStock != null -> "\n(@$sym is one of my holdings — call get_current_stock, then the calculators on it.)"
                kite.connected -> "\n(@$sym = ${kite.exchangeOf(sym) ?: "NSE"}:$sym. Use kite_quote for its price.)"
                prefs.webOn -> "\n(@$sym is an NSE symbol. Use web with action=price for its price.)"
                else -> "\n(@$sym is an NSE symbol. You have no live price for it, so ask me for the price.)"
            }
        }
        // "my biggest / best / worst holding" is resolved by the app, not guessed by the model.
        if (turnStock == null && stockProvider() == null) ContextPills.pick(display, kiteHoldings())?.let { (what, h) ->
            turnStock = h
            text += "\n(My $what holding is ${h.name}; it is the current stock. Call the calculator without a symbol.)"
        }
        performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
        input.setText("")
        startThread()
        setPills(emptyList())
        addUser(display)
        val bot = newBot()
        scrollToEnd()
        dispatch(ChatFlow.Ev.StartModel(AiEngine.state.value is AiEngine.State.Ready))
        session.send(text, prep = prep, listener = object : ChatSession.Listener {
            override fun onThinking(warming: Boolean) = bot.thinking(warming)
            override fun onEngineReady() { dispatch(ChatFlow.Ev.EngineReady); bot.thinking(false) }
            override fun onToolStart(label: String) { dispatch(ChatFlow.Ev.ToolCall); bot.status(label) }
            override fun onTool(e: ToolEvent) {
                dispatch(ChatFlow.Ev.ToolCall); dispatch(ChatFlow.Ev.ToolResult)
                if (e.ok) StockOntology.realizeFromTool(e.name, e.resultJson, display)
                if (e.ok && FollowUps.from(e.name, e.argsJson).isNotEmpty()) lastCall = e
                lastShown = e
                if (e.name == "kite_account") rememberKite(if (e.resultJson.contains("\"holdings\"")) "holdings" else "", e.resultJson)
                bot.tool(e); scrollToEnd()
            }
            override fun onText(full: String) {
                dispatch(ChatFlow.Ev.Token)
                // With a data card on screen, raw streaming text could show a figure before it is checked: wait for the final, checked answer.
                if (bot.hasDataCard) bot.status("Writing the takeaway…") else bot.text(full)
                if (voiceAwaiting && !bot.hasDataCard) live?.stream(full)          // live voice: speak whole sentences as they arrive
                scrollToEnd()
            }
            override fun onDone(full: String, stats: TurnStats) {
                val answer = composeAnswer(display, full, stats.tools)
                val toolEntities = stats.tools.filter { it.ok }.flatMap { StockOntology.realizeFromTool(it.name, it.resultJson, display) }
                rememberEntities(display, answer.text, toolEntities)
                val redo = {
                    synchronized(toolCache) { toolCache.clear() }
                    memoryStore.feedback(session.lastMemoryIds, good = false); awaitingFeedback = emptySet(); submit(display)
                }
                bot.done(answer.text, stats, redo, question = display, chips = answer.chips)
                awaitingFeedback = session.lastMemoryIds
                reflect(display, full, stats.tools, answer.ungrounded, bot)
                if (answer.text.isNotBlank()) remember(display, answer.text, stats.tools.lastOrNull { it.ok && ResultCards.hasCard(it.name) }, seenByModel = true)
                finishTurn()
                showFollowUps(reflectOn = display, bot = bot); scrollToEnd()
            }
            override fun onCompacted(summary: String?, folded: List<ChatSession.Turn>) {
                // before the earlier chat leaves the model's view, what it said about you is kept in memory
                val facts = if (memoryStore.enabled) folded.flatMap { Ace.reflectRules(it.user) }.distinctBy { it.text } else emptyList()
                val learned = if (facts.isNotEmpty()) memoryStore.learn(facts) else 0
                if (voiceAwaiting) live?.redo()
                bot.restart("Folding the earlier chat into a summary…")
                bot.note("📎 The chat got long, so the earlier part was folded into a summary" + (if (learned > 0) " and $learned thing${if (learned > 1) "s" else ""} saved to memory" else "") +
                    " — then answered. Nothing was removed from this screen.")
            }
            override fun onError(message: String) {
                bot.error(message) { submit(display) }
                finishTurn(ChatFlow.Ev.Failed); restorePills()
            }
        })
    }

    private class Answer(val text: String, val ungrounded: Boolean, val chips: List<Pair<String, () -> Unit>>)

    private val WEB_ANSWER = "(Answer ONLY from these web results, prioritizing the most recent dated facts. " +
        "Format cleanly with exact readability sections:\n" +
        "### Quick Take\n1–2 crisp headline sentences — no preamble like 'according to the results'.\n\n" +
        "### Key Highlights\n3–5 short, substantive bullets with **bold** lead-ins, dates, figures, catalysts or IPO updates with [1], [2] citations.\n\n" +
        "### What to Watch\n1–2 concise practical points or gaps in available data.\n\n" +
        "Use exact company/stock names (e.g. Atomberg, Havells, Crompton) so they become clickable links. " +
        "Don't list raw URLs — the app displays sources below.)\n\nWeb results:\n"

    /**
     * What the user reads. Calculator turns: the tools' exact summaries plus number-free insight from
     * the model. Web turns: the model's sentences, minus any whose figures aren't in the sources —
     * and, if nothing survives, the snippets themselves with citations.
     */
    private fun composeAnswer(question: String, raw: String, tools: List<ToolEvent>): Answer {
        // the model's next-step links: repaired when the command exists, dropped when it doesn't
        val full = NumberGuard.tidyLinks(raw) { cmd -> cmd.startsWith("/") && !Regex("""(?i)\b(symbol|ticker|stock_name|xxx)\b""").containsMatchIn(cmd) &&
            Commands.parse(cmd).let { it !is Commands.Parsed.Unknown && it !is Commands.Parsed.Help } }
        val search = tools.lastOrNull { it.name == "web_search" && it.ok }
        // Terminal cards show their own summary as the takeaway, so it is not repeated in the text.
        val sums = tools.filter { it.ok && it.name != "web_search" && !it.name.startsWith("term_") }.mapNotNull { ToolJson.summary(it.resultJson) }
        val chips = mutableListOf<Pair<String, () -> Unit>>()
        tools.lastOrNull { !it.ok }?.let { failed ->
            if (failed.resultJson.contains("\"expired\":true")) { pending = question; chips += "Reconnect Kite" to { onKitePill(kite.state.value) } }
        }
        if (search != null) {
            val (kept, dropped) = NumberGuard.grounded(full, tools.joinToString(" ") { it.resultJson })
            val body = kept.ifBlank { WebData.extractBriefing(WebData.resultsOf(search.resultJson)) }
            return Answer(ResponseFormatter.format((sums.distinct() + body).joinToString("\n\n").trim()), dropped, chips)
        }
        if (sums.isEmpty() && tools.any { it.ok && it.name.startsWith("term_") }) return Answer(ResponseFormatter.format(NumberGuard.compose(full, listOf("")).trim()), false, chips)
        var text = NumberGuard.compose(full, sums)
        if (text.isBlank()) text = tools.lastOrNull { !it.ok }?.let { ToolJson.error(it.resultJson) }?.let { "⚠️ $it" }.orEmpty()
        // Figures with no calculator behind them are the model's own arithmetic: say so plainly.
        if (tools.isEmpty() && ownFigures(question, full)) text += "\n\n> These figures were not checked by a calculator. Ask again with the amounts and I'll run the exact maths."
        return Answer(ResponseFormatter.format(text), false, chips)
    }

    private val AMOUNT = Regex("""₹\s?[\d,]{3,}""")
    private fun ownFigures(question: String, answer: String): Boolean {
        val asked = AMOUNT.findAll(question).map { it.value.filter(Char::isDigit) }.toSet()
        return AMOUNT.findAll(answer).any { it.value.filter(Char::isDigit) !in asked }
    }

    /** Reflect → curate: turn what just happened into playbook deltas (rules now; the model's pass follows the pills). */
    private fun reflect(question: String, full: String, tools: List<ToolEvent>, ungrounded: Boolean, bot: BotMessage) {
        if (!memoryStore.enabled) return
        val signals = Ace.Signals(
            percentCorrected = session.percentCorrected,
            toolErrors = tools.filter { !it.ok }.mapNotNull { ToolJson.error(it.resultJson) },
            numbersWithoutTool = tools.isEmpty() && ownFigures(question, full),
            ungroundedWebNumbers = ungrounded,
            askedForFetchableData = tools.isEmpty() && kite.connected &&
                Regex("""(?i)(which stock|which holding|how many shares|what(?:'s| is) (?:the|your) (?:price|quantity|average)|please (?:provide|share|tell))""").containsMatchIn(full),
        )
        memoryStore.learn(Ace.lessons(signals))
        val facts = Ace.reflectRules(question)
        if (memoryStore.learn(facts) > 0) bot.note("🧠 Remembered: " + facts.joinToString(" ") { it.text })
    }

    private fun stopGenerating() {
        if (session.busy) session.stop() else turnJob?.cancel()
    }

    private var lastShown: ToolEvent? = null
    private var lastQuestion: String? = null
    private var activeEntities: List<StockOntology.Entity> = emptyList()
    private var turnPinnedFocus: StockOntology.Entity? = null
    private fun pillJobCancel() { /* background pill + reflection work is owned by the session and cancelled by the next send */ }

    /** Extracts and stores the active typed entities for the current turn (query + realized tool entities + reply). */
    private fun rememberEntities(question: String, answer: String, fromTools: List<StockOntology.Entity>) {
        val pin = turnPinnedFocus
        turnPinnedFocus = null
        val found = buildList {
            if (pin != null) add(pin)
            StockOntology.findInText(question, Tickers.known).forEach { add(it.entity) }
            addAll(fromTools)
            StockOntology.findInText(answer, Tickers.known).forEach { add(it.entity) }
        }.distinctBy { it.id }.take(6)
        if (found.isNotEmpty()) {
            activeEntities = found
            convo.recordTurn(question, found, lastShown?.name, pinPrimary = pin)
            convo.saveTo(ctxFile())
        }
    }

    /**
     * Pills after an answer, curated from context in four layers:
     * mid-flow resume / return-from-detour pills → exact re-runs of the last calculation →
     * ontology & entity-driven context pills → model-generated follow-ups that slide in when ready.
     */
    private fun showFollowUps(useModel: Boolean = true, reflectOn: String? = null, bot: BotMessage? = null) {
        val resume = convo.resumePills(activeEntities.firstOrNull()?.id)
        val exact = lastCall?.let { c -> FollowUps.from(c.name, c.argsJson).filter { it.args != c.argsJson && it.label != lastQuestion } }.orEmpty()
        val goal = memoryStore.takeIf { it.enabled }?.playbook?.bullets?.firstOrNull { it.text.startsWith("Goal:") }?.text?.removePrefix("Goal:")?.trim()?.trimEnd('.')
        val ctx = ContextPills.build(ContextPills.Ctx(
            kiteConnected = kite.connected, symbols = kite.knownSymbols,
            lastTool = lastShown?.name, lastJson = lastShown?.resultJson,
            lastQuestion = lastQuestion, webOn = prefs.webOn, goal = goal,
            entities = activeEntities, lastAnswer = lastDoneText,
        ))
        val plan = resume.filter { it.startsWith("▶ ") }; val back = emptyList<String>()   // going back is the strip's own Back pill now
        // never offer the thing that was just run, whether it is spelled as a command or as its label
        val justRan = lastQuestion?.let { Labels.clean(it).lowercase() }
        // two charts from the visual catalog that fit what is on screen, from desks this chat has not opened yet
        val seen = pages.pages.map { it.question.removePrefix("/").substringBefore(' ').lowercase() }.toSet()
        val stock = activeEntities.firstOrNull()?.takeIf { it.type == StockOntology.EntityType.STOCK }?.let { it.symbol ?: it.id }
        val allow = { s: com.quantonedge.app.ai.term.ArtifactCatalog.Spec -> kite.connected ||
            (s.family != com.quantonedge.app.ai.term.ArtifactCatalog.Family.PORTFOLIO && Commands.ALL.none { it.name == s.cmd && it.kiteSection != null }) }
        val explore = if (!prefs.webOn) emptyList() else if (stock != null) com.quantonedge.app.ai.term.ArtifactCatalog.explore(com.quantonedge.app.ai.term.ArtifactCatalog.Scope.STOCK, stock, seen, pages.size, 2, allow)
            else com.quantonedge.app.ai.term.ArtifactCatalog.explore(com.quantonedge.app.ai.term.ArtifactCatalog.Scope.MARKET, "", seen, pages.size, 2, allow)
        val own = (plan + exact.map { "↻  " + it.label } + ctx).filter { Labels.clean(it).lowercase() != justRan }
        val base = (own.take(4) + explore.filter { e -> own.none { it.substringBefore(' ') == e.substringBefore(' ') } } + own.drop(4)).distinct()
        fun render(extra: List<String>) = setPills(((base + extra.map { "✨  $it" }).distinct().take(6 - back.size) + back).distinct(), remember = true) { label ->
            when {
                label.startsWith("▶ Resume") -> submit("continue")
                label.startsWith("↩ Back to ") -> submit("back to ${label.removePrefix("↩ Back to ")}")
                label.startsWith("↻  ") -> exact.firstOrNull { "↻  " + it.label == label }?.let { runExact(it) }
                label == "Try again" -> lastQuestion?.let { synchronized(toolCache) { toolCache.clear() }; submit(it) }
                label == "Do this with my real portfolio" -> lastQuestion?.let { submit("$it — use my real Kite portfolio") }
                else -> submit(label.removePrefix("✨  "))
            }
        }
        render(emptyList())
        if (!useModel || !mm.isReady()) return
        session.afterTurn(reflectOn.orEmpty(),
            onPills = { ai -> if (!phase.busy) render(ai) },
            onReflection = { deltas -> if (memoryStore.learn(deltas) > 0) bot?.note("🧠 Remembered: " + deltas.joinToString(" ") { it.text }) },
            reflect = reflectOn != null && memoryStore.enabled)
    }

    private fun runExact(p: FollowUps.Pill) {
        if (phase.busy) return
        runTool(p.tool, p.args, p.label)
    }

    private fun addUser(text: String, animate: Boolean = true) {
        // Show clean human-readable labels in user bubbles when a command is triggered via pill/drawer/action
        val displayText = if (text.startsWith("/")) Labels.clean(text) else text
        val b = k.text(displayText, 16f, Pal.TEXT, 400).apply {
            background = k.rounded(Pal.USER_BUBBLE, 24f, if (Pal.isLight) Pal.LINE else null, 1f)
            setPadding(k.dp(17), k.dp(12), k.dp(17), k.dp(12)); setLineSpacing(0f, 1.35f)
            maxWidth = (resources.displayMetrics.widthPixels * 0.80).toInt()
        }
        b.setOnLongClickListener {
            performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            val items = arrayOf("Copy", "Edit and ask again")
            android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert).setItems(items) { _, i ->
                if (i == 0) copy(text) else if (live == null) { input.setText(text); input.setSelection(input.text.length); input.requestFocus()
                    context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.showSoftInput(input, 0) }
            }.show(); true
        }
        val row = k.row(Gravity.END).apply { addView(b) }
        list.addView(row, k.lp(MATCH_PARENT).apply { topMargin = k.dp(18) })
        pages.push(displayText, text, row)
        if (!animate) return
        b.alpha = 0f; b.scaleX = 0.94f; b.scaleY = 0.94f; b.pivotX = 1000f
        b.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(240).setInterpolator(DecelerateInterpolator(2f)).start()
    }

    private fun scrollToEnd() = scroll.post { scroll.smoothScrollTo(0, list.bottom) }

    /** "Shorter / Longer / Simpler" on an answer: a new turn that rewrites the last one. */
    private fun modify(display: String, prompt: String) {
        if (phase.busy || !mm.isReady()) return
        via = "modify"; sendToModel(display, prompt)
    }

    private fun toast(text: String) = android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show()

    /** One model turn: minimal 3-dot expressive thinking row → full-width editorial markdown → Gemini action bar. */
    private inner class BotMessage {
        val root = k.column()
        private val dots = ThinkingDotsView(context, k)
        val body = k.column()
        /** The steps it took (tools, lookups): listed live while it works, folded into one line after. */
        private val steps = k.column().apply { visibility = GONE; setPadding(0, k.dp(4), 0, 0) }
        private val stepsLabel = k.text("", 12.5f, Pal.MUTED, 500)
        private val stepsChevron = ImageView(context).apply { setImageResource(Icons.res("expand")); Icons.tint(this, Pal.MUTED) }
        private val stepsToggle = k.row().apply {
            visibility = GONE; gravity = Gravity.CENTER_VERTICAL; background = k.press(null, 999f); setPadding(0, k.dp(3), k.dp(10), k.dp(3))
            addView(stepsLabel); addView(stepsChevron, k.lp(k.dp(18), k.dp(18)).apply { marginStart = k.dp(2) })
            contentDescription = "Show the steps"
            setOnClickListener { val open = steps.visibility != VISIBLE; steps.visibility = if (open) VISIBLE else GONE; stepsChevron.animate().rotation(if (open) 180f else 0f).setDuration(180).start() }
        }
        private val cards = k.column()
        private val status = k.text("", 16f, Pal.TEXT, 400).apply { setLineSpacing(0f, 1.35f) }
        private val thinkingRow = k.row(Gravity.CENTER_VERTICAL).apply { visibility = GONE }
        private val txt = MarkdownView(context, k)
        private val actions = k.row().apply { visibility = GONE }
        private val sources = k.column()

        init {
            thinkingRow.addView(dots, k.lp(k.dp(22), k.dp(22)).apply { marginEnd = k.dp(12) })
            thinkingRow.addView(status, k.lp(0, WRAP_CONTENT, 1f))
            root.addView(thinkingRow, k.lp(MATCH_PARENT).apply { topMargin = k.dp(4); bottomMargin = k.dp(4) })
            root.addView(stepsToggle, k.lp(WRAP_CONTENT).apply { bottomMargin = k.dp(4) })
            root.addView(steps, k.lp(MATCH_PARENT))
            body.addView(cards, k.lp(MATCH_PARENT))
            body.addView(txt, k.lp(MATCH_PARENT).apply { topMargin = k.dp(4) })
            body.addView(sources, k.lp(MATCH_PARENT))             // web sources sit under the answer, as short citations
            body.addView(actions, k.lp(MATCH_PARENT).apply { topMargin = k.dp(14) })
            root.addView(body, k.lp(MATCH_PARENT))
            txt.visibility = GONE
            root.addOnAttachStateChangeListener(object : OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) = Unit
                override fun onViewDetachedFromWindow(v: View) { stopSpin() }
            })
        }

        fun appear() {
            root.alpha = 0f; root.translationY = k.dpf(8)
            root.animate().alpha(1f).translationY(0f).setDuration(240).start()
        }

        fun thinking(warming: Boolean) = status(if (warming) "Warming up Gemma 4…" else thinkingPhraseFor(lastQuestion.orEmpty()))

        /** Expressive 3-dot indicator + live contextual status text (exact Gemini 4 Neon thinking look). */
        fun status(label: String) {
            if (status.text.toString() != label) {
                status.alpha = 0.45f
                status.text = label
                status.animate().alpha(1f).setDuration(220).start()
            }
            thinkingRow.visibility = VISIBLE
            dots.visibility = VISIBLE
            dots.start()
        }

        fun tool(e: ToolEvent) {
            localTools += e
            status.text = pick(THINKING)
            val r = k.row().apply { gravity = Gravity.CENTER_VERTICAL; setPadding(0, k.dp(3), 0, k.dp(3)); alpha = 0f; translationY = k.dpf(4) }
            r.addView(ImageView(context).apply { setImageResource(Icons.res(if (e.ok) "check" else "close")); Icons.tint(this, if (e.ok) Pal.GREEN else Pal.SAFFRON) }, k.lp(k.dp(15), k.dp(15)))
            r.addView(k.text(e.label + (if (e.ms > 0) "  ·  ${secs(e.ms)}" else ""), 12.5f, Pal.MUTED).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }, k.lp(0, WRAP_CONTENT, 1f).apply { marginStart = k.dp(8) })
            steps.addView(r, k.lp(MATCH_PARENT)); steps.visibility = VISIBLE
            r.animate().alpha(1f).translationY(0f).setDuration(220).start()
            if (e.ok) card(e)
        }

        /** True once a card that carries its own summary is on screen; the chat then doesn't repeat that summary as text. */
        var cardHasSummary = false
        val hasDataCard get() = localTools.any { it.ok && (it.name.startsWith("term_") || it.name.startsWith("web_") || it.name.startsWith("kite_")) }

        fun card(e: ToolEvent) {
            if (e.name == "web_search") {          // value first: the answer, then its sources as short citations under it
                ResultCards.citations(k, WebData.resultsOf(e.resultJson), ::openUrl)?.let { sources.removeAllViews(); sources.addView(it, k.lp(MATCH_PARENT)) }
                return
            }
            cardHasSummary = e.name.startsWith("term_")
            ResultCards.build(context, k, e.name, e.resultJson, ::openUrl)?.let { card ->
                VizView.destroyIn(cards); cards.removeAllViews()          // newest result replaces older ones in this turn
                cards.addView(card, k.lp(MATCH_PARENT).apply { topMargin = k.dp(10) })
                Tickers.wire(card)              // every ticker in any card opens the wheel
            }
        }

        /** The same question is being answered again (after folding a long chat): clear what this turn had shown. */
        fun restart(label: String) {
            localTools.clear(); steps.removeAllViews(); steps.visibility = GONE; stepsToggle.visibility = GONE
            VizView.destroyIn(cards); cards.removeAllViews(); sources.removeAllViews(); cardHasSummary = false
            txt.visibility = GONE
            status(label)
        }

        /** A quiet line under the answer, e.g. what was just saved to memory. */
        fun note(text: String) {
            body.addView(k.text(text, 12f, Pal.DIM).apply { setPadding(0, k.dp(6), 0, 0); setLineSpacing(0f, 1.35f); alpha = 0f; animate().alpha(1f).setDuration(300).start() })
        }

        fun text(full: String) {
            if (txt.visibility != VISIBLE) {
                stopSpin()
                thinkingRow.visibility = GONE
                txt.visibility = VISIBLE
            }
            txt.update(full)
        }

        /** Why this reply exists (see [Methods.why]); shown in its "How this was made" panel. */
        var why: String? = null

        fun done(full: String, stats: TurnStats?, retry: (() -> Unit)?, question: String = "", chips: List<Pair<String, () -> Unit>> = emptyList(), restored: Boolean = false, step: Boolean = false) {
            if (!restored) lastDoneText = full
            stopSpin(); thinkingRow.visibility = GONE
            // Always show the final, checked text — what streamed may have contained figures that were since removed.
            // An app-only answer whose card already shows the summary adds nothing as a paragraph.
            val repeat = cardHasSummary && stats == null
            // nothing left to say beside a card (every sentence was unverifiable): the card speaks, and voice reads its summary
            val cardOnly = full.isBlank() && localTools.any { it.ok && ResultCards.hasCard(it.name) }
            if (cardOnly && !restored) lastDoneText = localTools.lastOrNull { it.ok }?.let { ToolJson.summary(it.resultJson) }.orEmpty()
            val formatted = if (!repeat && !cardOnly) ResponseFormatter.format(full).ifBlank { "(stopped)" } else ""
            txt.visibility = if (repeat || cardOnly) GONE else VISIBLE; if (!repeat && !cardOnly) txt.update(formatted)
            if (chips.isNotEmpty()) {
                val row = k.row().apply { setPadding(0, k.dp(10), 0, 0) }
                chips.forEachIndexed { i, (label, action) ->
                    row.addView(k.text(label, 13.5f, Pal.BLUE, 500).apply {
                        setPadding(k.dp(15), k.dp(8), k.dp(15), k.dp(8))
                        background = k.press(k.rounded(Pal.SURFACE, 999f, Pal.alpha(Pal.BLUE, 0.45f)), 999f)
                        // a choice is made once: the row goes away so it can't be tapped twice
                        setOnClickListener { if (!phase.busy) { (row.parent as? View)?.visibility = GONE; action() } }
                    }, k.lp(WRAP_CONTENT).apply { if (i > 0) marginStart = k.dp(8) })
                }
                body.addView(HorizontalScrollView(context).apply { isHorizontalScrollBarEnabled = false; addView(row) }, body.indexOfChild(actions))
            }
            // the steps fold into one line ("✓ 2 steps · 1.4 s ⌄"); tap to see them again
            if (localTools.isNotEmpty()) {
                val n = localTools.size
                stepsLabel.text = (if (localTools.all { it.ok }) "✓ " else "! ") + "$n step${if (n > 1) "s" else ""} · ${secs(stats?.totalMs ?: localMs())}"
                stepsToggle.visibility = VISIBLE; steps.visibility = GONE; stepsChevron.rotation = 0f
            }
            val st = stats ?: TurnStats(localMs(), null, null, null, null, localTools)
            // Exact Gemini post-reply action bar: [ 👍 👎 ↻ ↑ ⧉ •••   (spacer)   🔊 ]
            actions.removeAllViews(); actions.visibility = VISIBLE
            actions.gravity = Gravity.CENTER_VERTICAL
            val dim = Pal.alpha(Pal.TEXT, 0.78f)
            fun act(icon: String, desc: String, go: (ImageView) -> Unit) =
                Icons.button(context, k, icon, dim, desc, 20, 42, go).also { actions.addView(it, k.lp(k.dp(42), k.dp(42))) }
            val memIds = if (stats?.backend != null) session.lastMemoryIds else emptySet()
            if (!restored && question.isNotBlank()) {
                var up: ImageView? = null; var down: ImageView? = null
                up = act("thumb_up", "Good answer") { rate(true, it, down, memIds) }
                down = act("thumb_down", "Bad answer") { rate(false, it, up, memIds) }
            }
            if (retry != null) act("refresh", "Regenerate") { if (!phase.busy) retry() }
            if (question.isNotBlank()) act("share", "Share") { shareAnswer(body, question) }
            act("copy", "Copy") { copy(full.ifBlank { lastDoneText }) }
            val meta = k.text("⏱ ${secs(st.totalMs)}" + (st.backend?.let { " · $it" } ?: if (st.tools.isNotEmpty() && st.backend == null) " · app" else "") +
                (st.tokensPerSec?.let { " · ${it.toInt()} tok/s" } ?: "") + " · how this was made  ▾", 12f, Pal.DIM).apply {
                setPadding(0, k.dp(6), k.dp(8), k.dp(6)); maxLines = 1
                background = k.press(null, 999f)
                contentDescription = "Response details"
                setOnClickListener { toggleDetails(st, this) }
            }
            act("more", "More") { more(st, meta, question, stats?.backend != null, full) }
            val spoken = full.ifBlank { localTools.lastOrNull { it.ok }?.let { ToolJson.summary(it.resultJson) }.orEmpty() }
            if (spoken.isNotBlank()) {
                actions.addView(View(context), k.lp(0, 1, 1f))
                act("volume", "Read aloud") { listen(spoken, it) }
            }
            if (!restored) { (meta.parent as? android.view.ViewGroup)?.removeView(meta); body.addView(meta, body.indexOfChild(actions) + 1, k.lp(WRAP_CONTENT)) }
            if (localTools.any { it.name.startsWith("web_") && it.ok }) body.addView(k.text("From the web · check the sources before relying on it", 11.5f, Pal.DIM).apply { setPadding(0, k.dp(2), 0, 0) })
            if (stats?.backend != null) body.addView(k.text("QuantOnEdge runs on your phone · educational only, not investment advice.", 11.5f, Pal.DIM).apply { setPadding(0, k.dp(4), 0, 0) })
            if (!restored) { actions.alpha = 0f; actions.animate().alpha(1f).setDuration(280).start() }
            // one step of a plan: the plan's closing card carries the rating/share/timing bar, not every step
            if (step) { actions.visibility = GONE; (meta.parent as? android.view.ViewGroup)?.removeView(meta); stepsToggle.visibility = GONE }
        }

        private var rated: Boolean? = null

        /** 👍 / 👎: kept on the phone; it tunes which memory notes are used, and a 👎 asks what went wrong. */
        private fun rate(good: Boolean, v: ImageView, other: ImageView?, memIds: Set<Int>) {
            if (rated == good) return
            rated = good
            Icons.tint(v, Pal.BLUE); other?.let { Icons.tint(it, Pal.alpha(Pal.TEXT, 0.62f)) }
            v.animate().scaleX(1.25f).scaleY(1.25f).setDuration(110).withEndAction { v.animate().scaleX(1f).scaleY(1f).setDuration(160).start() }.start()
            performHapticFeedback(HapticFeedbackConstants.CONFIRM)
            memoryStore.feedback(memIds, good)
            if (good) { toast("Thanks — noted on this phone"); return }
            val why = arrayOf("Wrong or made-up numbers", "Not what I asked", "Too long", "Too short", "Hard to follow")
            val lesson = arrayOf("Never state a figure the tools didn't produce; say what's missing instead.", "Answer exactly what was asked before adding anything else.",
                "Keep answers short — two to four sentences.", "Give a little more explanation when asked a why or how question.", "Use plain words and short sentences.")
            android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert).setTitle("What went wrong?").setItems(why) { _, i ->
                val learned = memoryStore.learn(listOf(Ace.Delta(Ace.Section.LESSON, lesson[i])))
                toast(if (learned > 0) "Thanks — the chat will remember that" else "Thanks — noted on this phone")
            }.setNegativeButton("Skip", null).show()
        }

        /** 🔊 reads this answer aloud with the best voice on the phone; tap again to stop. */
        private fun listen(text: String, v: ImageView) {
            if (Speaker.speakingFor(this)) { Speaker.stop(); return }
            Icons.tint(v, Pal.BLUE)
            Speaker.speak(context, VoiceFlow.speakable(text, 1500), owner = this) { post { Icons.tint(v, Pal.alpha(Pal.TEXT, 0.62f)) } }
        }

        /** ⋮: change the answer (shorter, longer, simpler) or open how it was made. */
        private fun more(st: TurnStats, meta: TextView, question: String, model: Boolean, full: String) {
            val items = buildList {
                if (model && question.isNotBlank()) { add("Shorter"); add("Longer"); add("Simpler") }
                add("How this was made"); add("Copy as plain text")
            }
            android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert).setItems(items.toTypedArray()) { _, i ->
                when (items[i]) {
                    "Shorter" -> modify("Shorter, please", "Rewrite your previous answer so it is much shorter: two or three sentences. Keep every figure exactly as it was.")
                    "Longer" -> modify("A bit more detail, please", "Expand your previous answer with a little more explanation. Keep every figure exactly as it was; add no new figures.")
                    "Simpler" -> modify("Simpler, please", "Rewrite your previous answer in plain, simple words for a beginner. Keep every figure exactly as it was.")
                    "How this was made" -> toggleDetails(st, meta)
                    else -> copy(Md.plain(full.ifBlank { lastDoneText }))
                }
            }.show()
        }

        private val started = System.nanoTime()
        val localTools = mutableListOf<ToolEvent>()
        fun localMs() = (System.nanoTime() - started) / 1_000_000
        private var details: LinearLayout? = null

        /** Accordion: timing breakdown + every tool call with its inputs, result and time. */
        private fun toggleDetails(st: TurnStats, anchor: TextView) {
            details?.let { d ->
                d.animate().alpha(0f).setDuration(150).withEndAction { body.removeView(d) }.start()
                details = null; anchor.text = anchor.text.toString().replace("▴", "▾"); return
            }
            anchor.text = anchor.text.toString().replace("▾", "▴")
            val d = k.column().apply {
                background = k.rounded(Pal.alpha(Pal.SURFACE, 0.7f), 12f, Pal.LINE)
                setPadding(k.dp(14), k.dp(12), k.dp(14), k.dp(12))
            }
            fun row(label: String, value: String, color: Int = Pal.TEXT) {
                val r = k.row().apply { setPadding(0, k.dp(3), 0, k.dp(3)) }
                r.addView(k.text(label, 12f, Pal.MUTED), k.lp(0, WRAP_CONTENT, 1f))
                r.addView(k.text(value, 12f, color, 500))
                d.addView(r, k.lp(MATCH_PARENT))
            }
            d.addView(k.caps("How this was made", Pal.BLUE)); d.addView(k.space(6))
            fun para(label: String, text: String) {
                d.addView(k.text(label, 11f, Pal.MUTED, 600).apply { letterSpacing = 0.04f; setPadding(0, k.dp(6), 0, k.dp(2)) })
                d.addView(k.text(text, 12.5f, Pal.TEXT).apply { setLineSpacing(0f, 1.3f) }, k.lp(MATCH_PARENT))
            }
            why?.let { para("WHY YOU'RE SEEING THIS", it) }
            st.tools.filter { it.ok }.distinctBy { it.name + it.argsJson }.forEach { t ->
                val m = Methods.of(t)
                para("HOW · ${m.title.uppercase()}", "Data: ${m.data}" + (m.asOf?.let { " (as of $it)" } ?: "") + "\nMethod: ${m.how}\nLimits: ${m.limits}")
            }
            if (st.backend != null) Methods.model(st.backend).let { m -> para("HOW · ${m.title.uppercase()}", "Data: ${m.data}\nMethod: ${m.how}\nLimits: ${m.limits}") }
            para("PRIVACY", if (st.tools.any { it.ok && (it.name.startsWith("web_") || Terminal_needsWeb(it.name)) }) "Worked out on this phone. The only thing sent was the lookup itself (topic words or a symbol) — never your holdings, amounts or chat." else "Worked out entirely on this phone. Nothing was sent anywhere.")
            d.addView(k.space(8)); d.addView(k.caps("Timing", Pal.MUTED)); d.addView(k.space(2))
            row("Total time", secs(st.totalMs))
            st.warmupMs?.let { row("Model warm-up (first use)", secs(it)) }
            st.firstTokenMs?.let { row("Time to first word", secs(it)) }
            st.tokensPerSec?.let { row("Generation speed", "${it.toInt()} tokens/s") }
            row("Runs on", st.backend?.let { "Gemma 4 E2B · $it · on-device" } ?: "App only (no AI needed)")
            if (st.tools.isNotEmpty()) {
                d.addView(k.space(8)); d.addView(k.caps("Steps", Pal.MUTED)); d.addView(k.space(4))
                st.tools.forEachIndexed { i, t ->
                    val step = k.column().apply { setPadding(0, k.dp(6), 0, k.dp(6)) }
                    val h = k.row()
                    h.addView(k.text("${i + 1}. ${if (t.ok) "✓" else "!"} ${t.name}", 12.5f, if (t.ok) Pal.GREEN else Pal.SAFFRON, 500), k.lp(0, WRAP_CONTENT, 1f))
                    h.addView(k.text(secs(t.ms), 12f, Pal.MUTED))
                    step.addView(h, k.lp(MATCH_PARENT))
                    step.addView(k.text("in: " + t.argsJson.take(160), 11f, Pal.DIM).apply { setPadding(0, k.dp(2), 0, 0) })
                    val summary = runCatching { com.google.gson.JsonParser.parseString(t.resultJson).asJsonObject.let { o -> o["summary"]?.asString ?: o["error"]?.asString } }.getOrNull()
                    step.addView(k.text("out: " + (summary ?: t.resultJson.take(160)), 11f, Pal.DIM).apply { setPadding(0, k.dp(2), 0, 0) })
                    d.addView(step, k.lp(MATCH_PARENT))
                }
            }
            d.alpha = 0f; d.translationY = -k.dpf(6)
            body.addView(d, k.lp(MATCH_PARENT).apply { topMargin = k.dp(6) })
            d.animate().alpha(1f).translationY(0f).setDuration(220).start()
            details = d
        }

        fun error(message: String, retry: () -> Unit) {
            stopSpin(); thinkingRow.visibility = GONE
            txt.visibility = VISIBLE; txt.update("⚠️ $message")
            actions.removeAllViews(); actions.visibility = VISIBLE
            actions.addView(k.chip("Try again") { if (!phase.busy) retry() })
        }

        private fun stopSpin() {
            dots.stop()
            dots.visibility = GONE
        }
    }

    private fun shareAnswer(view: View, question: String) {
        val go = { ShareAnswer.share(context, view, question) }
        if (kite.connected) android.app.AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle("Share this answer?")
            .setMessage("The image may show your real portfolio amounts. It goes only to the app you pick.")
            .setNegativeButton("Cancel", null).setPositiveButton("Share") { _, _ -> go() }.show()
        else go()
    }

    private fun copy(s: String) {
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("QuantOnEdge", s))
        performHapticFeedback(if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.KEYBOARD_TAP)
    }

    fun hideKeyboard() {
        context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(windowToken, 0)
    }

    private fun thinkingPhraseFor(question: String): String {
        val q = question.trim()
        if (q.isBlank()) return pick(THINKING)
        val vsMatch = Regex("""(?i)(?:compare\s+)?([A-Za-z][A-Za-z0-9&.\- ]{1,24}?)\s+(?:vs\.?|versus|and)\s+([A-Za-z][A-Za-z0-9&.\-]{1,20})""").find(q)
        if (vsMatch != null && (q.contains("compare", true) || q.contains(" vs", true) || q.contains("versus", true))) {
            val a = vsMatch.groupValues[1].trim().split(' ').takeLast(2).joinToString(" ")
            val b = vsMatch.groupValues[2].trim()
            if (a.isNotBlank() && b.isNotBlank()) return "Comparing $a and $b…"
        }
        val ents = StockOntology.findInText(q, Tickers.known).map { it.entity }.distinctBy { it.id }
        return when {
            ents.size >= 2 -> "Comparing ${ents[0].shortName} and ${ents[1].shortName}…"
            ents.size == 1 -> when (ents[0].type) {
                StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY -> "Analyzing ${ents[0].shortName} IPO, news & peers…"
                StockOntology.EntityType.SECTOR -> "Analyzing ${ents[0].name} sector momentum…"
                StockOntology.EntityType.INDEX -> "Checking ${ents[0].name} tape & breadth…"
                StockOntology.EntityType.STOCK -> "Analyzing ${ents[0].shortName} market data…"
            }
            q.contains("portfolio", true) || q.contains("holding", true) -> "Reviewing your portfolio positions…"
            q.contains("option", true) || q.contains("pcr", true) || q.contains("f&o", true) -> "Reading option chain & positioning…"
            q.contains("macro", true) || q.contains("desk", true) || q.contains("global", true) -> "Checking global cues & market pulse…"
            q.contains("news", true) || q.contains("ipo", true) -> "Scanning latest headlines & filings…"
            else -> pick(THINKING)
        }
    }

    private fun pick(l: List<String>) = l.random()
    private fun secs(ms: Long) = if (ms < 1000) "${ms} ms" else String.format(java.util.Locale.US, "%.1f s", ms / 1000.0)

    companion object {
        private val THINKING = listOf("Analyzing market data…", "Synthesizing key metrics…", "Checking the numbers…")
        private const val TOOL_CACHE_TTL_MS = 120_000L
        private const val COMPOSER_BG = 0xE615171C.toInt()
        private const val LIVE_CHAT_BG = 0xFF1F3370.toInt()
        private const val LIVE_TASK_BG = 0xFF35237A.toInt()
        private const val SEND_BTN_BG = 0xFF2F55C8.toInt()
        const val MIC_REQUEST = 7301
        const val NOTIFY_REQUEST = 7302
        const val WEB_EXPLAINER = "Allow QuantOnEdge to use the web?\n- Search DuckDuckGo for news, results and dates, and show its sources\n- Read the latest share price from Yahoo Finance (may be delayed)\n\nOnly the company name or search words are sent. Your holdings, quantities and amounts are stripped from every query and never leave the phone. You're asked once; the switch is in Settings."
    }

}
