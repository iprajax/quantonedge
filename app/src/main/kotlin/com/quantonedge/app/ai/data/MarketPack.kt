package com.quantonedge.app.ai.data

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/**
 * The market-history pack: the user's own copy of NSE daily data for the last 1, 3 or 5 years,
 * downloaded by this phone and kept up to date. One [Artifacts] state machine drives it.
 */
class MarketPack private constructor(private val ctx: Context) {
    enum class Tier(val label: String, val years: Long, val approxMb: Int) { Y1("1 year", 1, 25), Y3("3 years", 3, 75), Y5("5 years", 5, 125) }

    private val prefs = ctx.getSharedPreferences("quantonedge", Context.MODE_PRIVATE)
    private val store get() = MarketStore.get(ctx)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private val _state = MutableStateFlow<Artifacts.State>(Artifacts.State.NotInstalled)
    val state: StateFlow<Artifacts.State> = _state
    @Volatile private var cached: Pair<Int, Panel>? = null

    var tier: Tier
        get() = runCatching { Tier.valueOf(prefs.getString("market_tier", "Y1")!!) }.getOrDefault(Tier.Y1)
        set(v) { prefs.edit().putString("market_tier", v.name).apply() }

    private val ist = ZoneId.of("Asia/Kolkata")
    /** NSE publishes a day's file in the evening; before 7 pm the latest complete day is yesterday. */
    /** The newest day whose file should exist now, by the phone's clock (see [Refresh.latestTradingDay]). */
    private fun latest(): LocalDate = Refresh.latestTradingDay(java.time.ZonedDateTime.now(ist))

    val installed get() = store.lastDay() != null
    val busy get() = job?.isActive == true
    /** True when the next install would fetch index history or member lists (counted as work, not as new trading days). */
    val sectorsStale get() = store.daysWithoutIndices().isNotEmpty() || System.currentTimeMillis() - prefs.getLong("members_at", 0) > 30L * 86_400_000

    /** Rebuilds the analysis snapshot from the database (the monthly refresh of the stock universe). */
    fun rebuild() { cached = null; snapshot.delete(); warm() }

    /** Drops days older than the history length plus a year of warm-up, then compacts. Returns days removed. */
    fun roll(): Int { val n = store.prune(latest().minusYears(tier.years + 1)); store.compact(); cached = null; refresh(); return n }

    fun compact() = store.compact()

    // Start from the last known summary (no database work on the main thread), then check in the background.
    init { _state.value = remembered(); refresh() }

    private fun remembered(): Artifacts.State {
        val f = prefs.getString("market_summary", null)?.split('|') ?: return Artifacts.State.NotInstalled
        return if (f.size == 4) Artifacts.State.Ready("${f[0]} to ${f[1]}", f[3].toLongOrNull() ?: 0, 0, "${f[2]} days") else Artifacts.State.NotInstalled
    }

    /** Re-checks the state against the database, off the main thread. */
    fun refresh() { scope.launch { refreshNow() } }

    @Synchronized private fun refreshNow() {
        if (_state.value.let { it is Artifacts.State.Downloading || it is Artifacts.State.Building || it is Artifacts.State.Updating }) return
        val last = store.lastDay()
        prefs.edit().apply { if (last == null) remove("market_summary") else putString("market_summary", "${store.firstDay()}|$last|${store.dayCount()}|${store.bytes(ctx)}") }.apply()
        _state.value = when {
            last == null -> Artifacts.State.NotInstalled
            todo(last.plusDays(1)).isNotEmpty() -> Artifacts.State.Stale(version(), store.bytes(ctx), "${todo(last.plusDays(1)).size} trading day(s) behind")
            else -> Artifacts.State.Ready(version(), store.bytes(ctx), System.currentTimeMillis(), "${store.dayCount()} days")
        }
    }

    private fun version() = "${store.firstDay()} to ${store.lastDay()}"
    private fun todo(from: LocalDate): List<LocalDate> {
        val have = store.haveDays(); val none = store.missingDays()
        return Bhavcopy.tradingDayCandidates(from, latest()).filter { it !in have && it !in none }
    }

    /** Downloads what's missing for the chosen tier (or only the new days, when already installed). */
    /** Returns how many days are left to fetch (0 = already up to date, -1 = a download is already running). */
    fun install(): Int {
        if (job?.isActive == true) return -1
        val start = store.firstDay()?.takeIf { it <= latest().minusYears(tier.years) } ?: latest().minusYears(tier.years)
        val days = todo(start)
        // index history for days already stored (sector analysis), and member lists once a month
        val backfill = store.daysWithoutIndices()
        val membersDue = System.currentTimeMillis() - prefs.getLong("members_at", 0) > 30L * 86_400_000 || store.members().isEmpty() || store.names().isEmpty()
        if (days.isEmpty() && backfill.isEmpty() && !membersDue) { refresh(); return 0 }
        // extending or updating existing data keeps it usable while new days arrive; a first install downloads
        val estTotal = (days.size * 2 + backfill.size).coerceAtLeast(1)
        _state.value = if (store.lastDay() != null) Artifacts.State.Updating(0, estTotal) else Artifacts.State.Downloading(0, estTotal.toLong())
        job = scope.launch {
            try {
                var done = 0
                // a few at a time from the network, always added to the store in date order
                for (chunk in days.chunked(8)) {
                    if (!isActive) return@launch
                    val got = chunk.map { d -> async { d to com.quantonedge.app.ai.MarketFetcher.fetch(d) } }.awaitAll()
                    for ((d, r) in got.sortedBy { it.first }) when (r) { is com.quantonedge.app.ai.MarketFetcher.Day.Got -> store.add(d, r.bars); com.quantonedge.app.ai.MarketFetcher.Day.NoTrading -> store.markMissing(d) }
                    done += chunk.size
                    _state.value = Artifacts.next(_state.value, Artifacts.Ev.Progress(done.toLong(), estTotal.toLong()))
                }
                // the same evening's index file comes with each new day; older days get theirs in the backfill
                val idxDays = (days.filter { it !in store.missingDays() } + backfill).distinct().sorted()
                val realTotal = (days.size + idxDays.size).coerceAtLeast(done.coerceAtLeast(1))
                for (chunk in idxDays.chunked(8)) {
                    if (!isActive) return@launch
                    chunk.map { d -> async { d to com.quantonedge.app.ai.MarketFetcher.indices(d) } }.awaitAll().forEach { (d, rows) -> store.addIndices(d, rows) }
                    done += chunk.size
                    _state.value = Artifacts.next(_state.value, Artifacts.Ev.Progress(done.toLong(), realTotal.toLong()))
                }
                if (membersDue) {
                    val got = Sectors.ALL.map { s -> async { s to runCatching { com.quantonedge.app.ai.MarketFetcher.members(s) }
                        .onFailure { android.util.Log.w("QuantOnEdgeMarket", "members ${s.index}: ${it.message}") }.getOrDefault(emptyList()) } }.awaitAll()
                    got.forEach { (s, m) -> if (m.isNotEmpty()) store.setMembers(s.index, m) }
                    runCatching { store.setNames(com.quantonedge.app.ai.MarketFetcher.names()) }.onFailure { android.util.Log.w("QuantOnEdgeMarket", "names: ${it.message}") }
                    // only count the refresh as done when the lists actually arrived; otherwise the next update retries
                    if (got.count { it.second.isNotEmpty() } >= Sectors.ALL.size / 2) prefs.edit().putLong("members_at", System.currentTimeMillis()).apply()
                    android.util.Log.i("QuantOnEdgeMarket", "member lists: ${got.count { it.second.isNotEmpty() }} of ${Sectors.ALL.size}")
                }
                sectorBook = null
                cached = null                                     // the snapshot is extended with the new days on next use
                _state.value = Artifacts.State.Ready(version(), store.bytes(ctx), System.currentTimeMillis(), "${store.dayCount()} days")
                prefs.edit().putString("market_summary", "${store.firstDay()}|${store.lastDay()}|${store.dayCount()}|${store.bytes(ctx)}").apply()
                warm()
            } catch (c: kotlinx.coroutines.CancellationException) {
                throw c
            } catch (t: Throwable) {
                _state.value = Artifacts.State.Failed(com.quantonedge.app.ai.Net.friendly(t, "NSE's archive"))
            }
        }
        return days.size + backfill.size
    }

    /** symbol → company name (Nifty 500), for linking news headlines to stocks. */
    fun names(): Map<String, String> = store.names()

    @Volatile private var sectorBook: SectorBook? = null
    /** Official sector index history, latest valuations and members, from the phone's own store. */
    data class SectorBook(val series: Map<String, Sectors.Series>, val meta: Map<String, Triple<Double?, Double?, Double?>>, val members: Map<String, List<String>>)
    fun sectors(): SectorBook? = sectorBook ?: run {
        val names = Sectors.ALL.map { it.index } + Sectors.BENCHMARK
        val series = store.indexSeries(names); if (series.isEmpty()) return null
        SectorBook(series, store.indexMeta(names), store.members()).also { sectorBook = it }
    }

    /** Daily close and valuation history of NSE's indices (all of them when [names] is empty), from the phone's own store. */
    fun indexHistory(names: Collection<String> = emptyList()): Map<String, List<Sectors.IndexDay>> = runCatching { store.indexHistory(names) }.getOrDefault(emptyMap())

    fun cancel() { job?.cancel(); cached = null; refresh() }
    fun delete() { job?.cancel(); cached = null; sectorBook = null; snapshot.delete(); store.wipe(ctx); prefs.edit().remove("market_summary").apply(); _state.value = Artifacts.State.NotInstalled }

    private val snapshot get() = java.io.File(ctx.filesDir, "market_panel.bin")

    /** Liquid stock symbols in the user's history (empty until the snapshot exists). */
    fun symbols(): Set<String> = cached?.second?.symbols?.toSet() ?: PanelFile.symbols(snapshot)

    /**
     * Up to five years of trading days (every analysis uses the latest day, so one panel serves all), from memory,
     * else from the snapshot file if it matches the database, else rebuilt from the database and saved.
     */
    @Synchronized fun panel(@Suppress("UNUSED_PARAMETER") days: Int = 300): Panel? {
        cached?.let { return it.second }
        val t0 = System.currentTimeMillis()
        val last = store.lastDay() ?: return null
        val need = minOf(store.dayCount(), FULL)
        val snap = PanelFile.read(snapshot)
        var how = "read from snapshot"
        val p = when {
            snap != null && snap.dates.last() == last && snap.days >= need -> snap
            // a day or two newer than the snapshot: add just those days (milliseconds, instead of rebuilding from every row)
            snap != null && snap.dates.last() < last && snap.days + store.daysAfter(snap.dates.last()) >= need ->
                store.since(snap.dates.last(), snap.symbols.toSet())?.let { PanelFile.append(snap, it, FULL) }?.also { PanelFile.write(it, snapshot); how = "snapshot extended" }
            else -> null
        } ?: store.panel(FULL)?.let { PanelFile.slim(it) }?.also { PanelFile.write(it, snapshot); how = "built from database" } ?: return null
        // rights entitlements stored before they were left out of the download are blanked, so no analysis counts them
        for ((s, sym) in p.symbols.withIndex()) if (Bhavcopy.isEntitlement(sym)) { p.adj[s].fill(Float.NaN); p.ret[s].fill(Float.NaN); p.value[s].fill(Float.NaN); p.volume[s].fill(Float.NaN) }
        // the snapshot stays NSE's raw closes; corporate actions are applied to this in-memory copy each time it is built
        val applied = SplitAdjust.apply(p, actions())
        cached = p.days to p
        android.util.Log.i("QuantOnEdgeMarket", "panel ${p.days} days × ${p.symbols.size} stocks $how, ${applied.size} corporate actions applied, in ${System.currentTimeMillis() - t0} ms")
        return p
    }

    private val actionsFile get() = java.io.File(ctx.filesDir, "corp_actions.tsv")
    fun actions(): List<SplitAdjust.Action> = runCatching { SplitAdjust.decode(actionsFile.readText()) }.getOrDefault(emptyList())

    /** The window of NSE corporate actions still to read, or null when the record already covers the stored history. */
    fun actionsDue(): Pair<LocalDate, LocalDate>? {
        val first = store.firstDay() ?: return null
        val last = store.lastDay() ?: return null
        // a record read before rights, dividends, demergers and SME stocks were kept is read again from the start, once
        val through = prefs.getString("actions_through", null)?.takeIf { prefs.getInt("actions_kinds", 1) >= ACTION_KINDS }
            ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        val from = if (through == null || !actionsFile.exists()) first else through.minusDays(7)
        return if (through != null && actionsFile.exists() && through >= last) null else from to last
    }

    /** Adds corporate actions read from NSE for [from]..[through]; the next panel uses them. */
    @Synchronized fun saveActions(found: List<SplitAdjust.Action>, through: LocalDate) {
        val all = (actions() + found).groupBy { Triple(it.symbol, it.exDate, it.subject) }
            .map { (_, same) -> same.firstOrNull { !it.dayRatio.isNaN() } ?: same.last() }.sortedBy { it.exDate }
        runCatching { actionsFile.writeText(SplitAdjust.encode(all)) }
        prefs.edit().putString("actions_through", through.toString()).putInt("actions_kinds", ACTION_KINDS).apply()
        cached = null
    }

    /** Demergers in the stored history whose ratio hasn't been read from NSE's daily file yet. */
    fun demergersToPrice(): List<SplitAdjust.Action> {
        val first = store.firstDay() ?: return emptyList()
        return actions().filter { it.isDemerger && it.dayRatio.isNaN() && !it.exDate.isBefore(first) }
    }

    /** Records a demerger's previous close ÷ ex-date open (the special pre-open session's price); the next panel uses it. */
    @Synchronized fun saveDayRatio(a: SplitAdjust.Action, ratio: Double) {
        val all = actions().map { if (it.symbol == a.symbol && it.exDate == a.exDate && it.subject == a.subject) it.copy(dayRatio = ratio) else it }
        runCatching { actionsFile.writeText(SplitAdjust.encode(all)) }
        cached = null
    }

    /** Builds the snapshot (and warms the backtests) in the background, so the first question after a download is quick. */
    private fun warm() { scope.launch { runCatching { panel()?.let { Market.backtestAll(it) } } } }

    companion object {
        /** Five years of trading days: enough for every strategy's warm-up plus four years of testing. */
        const val FULL = 1300
        /** Version of what the corporate-action record keeps (2: rights, dividends, demergers and SME stocks too). */
        private const val ACTION_KINDS = 2
        @android.annotation.SuppressLint("StaticFieldLeak") @Volatile private var instance: MarketPack? = null
        fun get(ctx: Context) = instance ?: synchronized(this) { instance ?: MarketPack(ctx.applicationContext).also { instance = it } }
    }
}
