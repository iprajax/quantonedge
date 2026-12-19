package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Hosts
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.StockFeeds
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import kotlin.math.abs

/**
 * Quarterly results as companies file them with NSE. The exchange lists every results filing with a link to its
 * XBRL document; the profit-and-loss lines are read from that document (rupees in the file, ₹ crore here).
 * Three statement layouts exist — companies, lenders (NBFCs) and banks — and each maps to the same [Quarter].
 */
object EarningsData {
    const val SOURCE = "NSE filings (XBRL)"
    const val METHOD = "Figures are read on this phone from the results filings (XBRL) each company submits to NSE: the exchange's filing list for the symbol, " +
        "then one small document per quarter. Consolidated figures are used when the company files them, otherwise standalone; one basis throughout. " +
        "Amounts are in ₹ crore as filed (unaudited quarters are marked by the company, not by this app). Net profit is the profit for the period before minority interest."
    private const val TYPE = "Integrated%20Filing-%20Financials"

    fun listPath(symbol: String) = "integrated-filing-results?index=equities&symbol=${StockFeeds.enc(symbol)}&period_ended=all&type=$TYPE&page=1&size=24"
    fun olderPath(symbol: String, today: LocalDate) =
        "corporates-financial-results?index=equities&period=Quarterly&symbol=${StockFeeds.enc(symbol)}&from_date=${StockFeeds.dmy(today.minusYears(3))}&to_date=${StockFeeds.dmy(today)}"
    fun recentPath(from: LocalDate, to: LocalDate, size: Int) =
        "integrated-filing-results?index=equities&from_date=${StockFeeds.dmy(from)}&to_date=${StockFeeds.dmy(to)}&period_ended=all&type=$TYPE&page=1&size=$size"

    /** One results filing on the exchange's list. [at] is when it reached the exchange; [kb] the size of its XBRL document. */
    data class Filing(
        val symbol: String, val company: String, val end: LocalDate, val consolidated: Boolean, val audited: Boolean,
        val at: LocalDateTime?, val url: String, val revised: Boolean = false, val kb: Double? = null, val remark: String = "",
    )

    private val STAMP = Regex("""(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{4})\s+(\d{1,2}):(\d{2})""")
    fun stamp(text: String): LocalDateTime? {
        val day = StockFeeds.date(text) ?: return null
        val m = STAMP.find(text) ?: return null
        return runCatching { day.atTime(m.groupValues[4].toInt(), m.groupValues[5].toInt()) }.getOrNull()
    }

    private fun size(text: String): Double? {
        val v = text.substringBefore(' ').toDoubleOrNull() ?: return null
        return when { text.endsWith("MB", true) -> v * 1024; text.endsWith("KB", true) -> v; else -> null }
    }

    /** The integrated-filing list (results since 2025), as NSE returns it: newest first. */
    fun parseList(json: String): List<Filing> = J.arr(json, "data").mapNotNull { o ->
        Filing(
            symbol = o.s("symbol").ifBlank { return@mapNotNull null }, company = o.s("cmName").ifBlank { o.s("smName") },
            end = StockFeeds.date(o.s("qe_Date")) ?: return@mapNotNull null,
            consolidated = o.s("consolidated").startsWith("Cons", true), audited = o.s("audited").startsWith("Aud", true),
            at = stamp(o.s("broadcast_Date").ifBlank { o.s("revised_Date").ifBlank { o.s("creation_Date") } }),
            url = o.s("xbrl"), revised = o.s("type_Sub").startsWith("Rev", true), kb = size(o.s("xbrlFileSize")), remark = o.s("revision_Remark"),
        )
    }

    /** The older results list (filings up to the December 2024 quarter): single quarters only, not year-to-date figures. */
    fun parseOlder(json: String): List<Filing> = J.arr(json).mapNotNull { o ->
        if (!o.s("period").equals("Quarterly", true) || !o.s("cumulative").startsWith("Non", true)) return@mapNotNull null
        Filing(
            symbol = o.s("symbol").ifBlank { return@mapNotNull null }, company = o.s("companyName"),
            end = StockFeeds.date(o.s("toDate")) ?: return@mapNotNull null,
            consolidated = o.s("consolidated").startsWith("Cons", true), audited = o.s("audited").startsWith("Aud", true),
            at = stamp(o.s("filingDate")), url = o.s("xbrl"),
        )
    }

    /** One filing per quarter, newest first, all on one basis: consolidated if the newest quarter has it, else standalone. */
    fun pick(all: List<Filing>, want: Int): List<Filing> {
        val usable = all.filter { Hosts.allowed(it.url) }
        val newest = usable.maxOfOrNull { it.end } ?: return emptyList()
        val consolidated = usable.any { it.end == newest && it.consolidated }
        return usable.filter { it.consolidated == consolidated }.groupBy { YearMonth.from(it.end) }
            .map { (_, v) -> v.maxWith(compareBy { it.at ?: LocalDateTime.MIN }) }
            .sortedByDescending { it.end }.take(want)
    }

    /** null when NSE could not be reached at all; an empty list when it answered but has no results filings for [symbol]. */
    suspend fun filings(symbol: String, f: Fetch, want: Int): List<Filing>? {
        val recent = runCatching { f.nse(listPath(symbol)) }.getOrDefault("")
        var all = parseList(recent)
        var older = ""
        if (pick(all, want).size < want) {
            older = runCatching { f.nse(olderPath(symbol, f.today)) }.getOrDefault("")
            all = all + parseOlder(older)
        }
        if (recent.isBlank() && older.isBlank()) return null
        return pick(all, want)
    }

    /** Downloads and reads the filings side by side; a filing that cannot be read is simply left out. */
    suspend fun load(refs: List<Filing>, f: Fetch): List<Quarter> = coroutineScope {
        refs.map { r -> async { parse(runCatching { f.get(r.url) }.getOrDefault(""), r) } }.awaitAll().filterNotNull()
    }

    /** One line of costs, ₹ crore. [core] costs are taken off before operating profit; the rest (depreciation, interest, provisions) after it. */
    data class Cost(val label: String, val value: Double, val core: Boolean)

    enum class Layout { COMPANY, LENDER, BANK }

    data class Quarter(
        val end: LocalDate, val consolidated: Boolean, val audited: Boolean, val layout: Layout, val filed: LocalDateTime?,
        val revenue: Double, val otherIncome: Double, val costs: List<Cost>, val exceptional: Double,
        val pbt: Double, val tax: Double, val profit: Double, val owners: Double?, val eps: Double?, val shares: Double?,
    ) {
        val income get() = revenue + otherIncome
        /** What margins are measured against: sales for a company, total income for a bank or lender (fees are part of their business). */
        val base get() = if (layout == Layout.COMPANY) revenue else income
        val totalCosts get() = costs.sumOf { it.value }
        /** Company: sales minus materials, staff and other expenses (EBITDA before other income). Lender: income minus every cost except loan-loss provisions. */
        val operating get() = base - costs.filter { it.core }.sumOf { it.value }
        /** Profit after tax that did not come from pre-tax profit less tax: share of associates, discontinued operations. */
        val afterTaxOther get() = profit - (pbt - tax)
        val ym: YearMonth get() = YearMonth.from(end)
        val label get() = label(end)
        fun share(v: Double): Double? = if (base > 0) v / base * 100 else null
        val operatingMargin get() = share(operating)
        val pretaxMargin get() = share(pbt)
        val netMargin get() = share(profit)
        val taxRate get() = if (pbt > 0) tax / pbt * 100 else null
        fun cost(label: String) = costs.firstOrNull { it.label == label }?.value ?: 0.0
    }

    /** 2026-09-30 → "Q2 FY27" (April–March financial year). */
    fun label(end: LocalDate): String {
        val m = end.monthValue
        return "Q${when (m) { in 4..6 -> 1; in 7..9 -> 2; in 10..12 -> 3; else -> 4 }} FY${(if (m >= 4) end.year + 1 else end.year) % 100}"
    }
    /** 2026-09-30 → "Jul–Sep 2026". */
    fun months(end: LocalDate) = "${StockFeeds.month(end.minusMonths(2).monthValue)}–${StockFeeds.month(end.monthValue)} ${end.year}"

    private val CONTEXT = Regex("""<xbrli:context id="([^"]+)">(.*?)</xbrli:context>""", RegexOption.DOT_MATCHES_ALL)
    private val START = Regex("""<xbrli:startDate>([\d-]+)<""")
    private val END = Regex("""<xbrli:endDate>([\d-]+)<""")

    /** The context that covers the single quarter: about three months long and not a segment or expense break-up. */
    private fun quarterContext(xml: String): String {
        val plain = CONTEXT.findAll(xml).mapNotNull { m ->
            val body = m.groupValues[2]
            if (body.contains("segment") || body.contains("scenario")) return@mapNotNull null
            val a = START.find(body)?.let { runCatching { LocalDate.parse(it.groupValues[1]) }.getOrNull() } ?: return@mapNotNull null
            val b = END.find(body)?.let { runCatching { LocalDate.parse(it.groupValues[1]) }.getOrNull() } ?: return@mapNotNull null
            if (ChronoUnit.DAYS.between(a, b) in 80..100) m.groupValues[1] to b else null
        }.toList()
        return (plain.firstOrNull { it.first == "OneD" } ?: plain.maxByOrNull { it.second })?.first ?: "OneD"
    }

    /** Pure: one XBRL results document → the quarter's lines; null when it holds no usable income statement. */
    fun parse(xml: String, ref: Filing? = null): Quarter? {
        if (xml.length < 200) return null
        val ctx = Regex.escape(quarterContext(xml))
        val facts = Regex("""<[A-Za-z\-]+:([A-Za-z]+)\s[^>]*contextRef="$ctx"[^>]*>([^<]{0,60})</""").findAll(xml).associate { it.groupValues[1] to it.groupValues[2].trim() }
        fun v(vararg keys: String): Double? = keys.firstNotNullOfOrNull { facts[it]?.toDoubleOrNull() }?.div(1e7)
        fun z(vararg keys: String) = v(*keys) ?: 0.0
        val bank = facts["InterestExpended"] != null
        val lender = !bank && (facts["ImpairmentOnFinancialInstruments"] != null || facts["InterestEarned"] != null)
        val revenue = (if (bank) v("InterestEarned") else v("RevenueFromOperations", "InterestEarned")) ?: return null
        val income = v("Income") ?: (revenue + z("OtherIncome"))
        val pbt = v("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax") ?: return null
        val profit = v("ProfitLossForPeriod", "ProfitLossForThePeriod", "ProfitLossFromOrdinaryActivitiesAfterTax") ?: return null
        val exceptional = z("ExceptionalItemsBeforeTax", "ExceptionalItems")
        val materials = z("CostOfMaterialsConsumed") + z("PurchasesOfStockInTrade") + z("ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade")
        val depreciation = z("DepreciationDepletionAndAmortisationExpense")
        val lines = when {
            bank -> listOf(
                Cost("Interest paid", z("InterestExpended"), true), Cost("Employees", z("EmployeesCost"), true),
                Cost(OTHER_BANK, z("OtherOperatingExpenses"), true), Cost("Provisions", z("ProvisionsOtherThanTaxAndContingencies"), false))
            lender -> listOf(
                Cost("Interest paid", z("FinanceCosts"), true), Cost("Employees", z("EmployeeBenefitExpense"), true), Cost("Fees paid", z("FeesAndCommissionExpense"), true),
                Cost(OTHER, z("OtherExpenses") + materials + z("NetLossOnFairValueChanges") + z("NetLossOnDerecognitionOfFinancialInstrumentsUnderAmortisedCostCategory"), true),
                Cost("Depreciation", depreciation, true), Cost("Loan losses", z("ImpairmentOnFinancialInstruments"), false))
            else -> listOf(
                Cost("Materials", materials, true), Cost("Employees", z("EmployeeBenefitExpense"), true), Cost(OTHER, z("OtherExpenses"), true),
                Cost("Depreciation", depreciation, false), Cost("Interest", z("FinanceCosts"), false))
        }
        // Whatever the named lines do not explain between income and pre-tax profit belongs to "other" costs, so the lines always add up.
        val gap = income - lines.sumOf { it.value } + exceptional - pbt
        val costs = lines.map { if (it.label.startsWith("Other") && abs(gap) >= 0.01) it.copy(value = it.value + gap) else it }
        val face = facts["FaceValueOfEquityShareCapital"]?.toDoubleOrNull()?.takeIf { it > 0 }
        return Quarter(
            end = facts["DateOfEndOfReportingPeriod"]?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: ref?.end ?: return null,
            consolidated = facts["NatureOfReportStandaloneConsolidated"]?.startsWith("Cons", true) ?: (ref?.consolidated == true),
            audited = facts["WhetherResultsAreAuditedOrUnaudited"]?.startsWith("Aud", true) ?: (ref?.audited == true),
            layout = if (bank) Layout.BANK else if (lender) Layout.LENDER else Layout.COMPANY, filed = ref?.at,
            revenue = revenue, otherIncome = income - revenue, costs = costs, exceptional = exceptional, pbt = pbt, tax = z("TaxExpense"), profit = profit,
            owners = v("ProfitOrLossAttributableToOwnersOfParent", "ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates")?.takeIf { it != 0.0 },
            eps = listOf("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsLossPerShareFromContinuingOperations",
                "BasicEarningsPerShareAfterExtraordinaryItems", "BasicEarningsPerShareBeforeExtraordinaryItems").firstNotNullOfOrNull { facts[it]?.toDoubleOrNull() },
            shares = face?.let { fv -> facts["PaidUpValueOfEquityShareCapital"]?.toDoubleOrNull()?.takeIf { it > 0 }?.let { it / fv / 1e7 } },
        )
    }
    private const val OTHER = "Other expenses"
    private const val OTHER_BANK = "Other operating"

    /** A company's quarters on one basis, newest first, with exact look-ups so a missing quarter is never compared across. */
    class Series(val symbol: String, quarters: List<Quarter>) {
        val quarters = quarters.sortedByDescending { it.end }.distinctBy { it.ym }
        private val byMonth = this.quarters.associateBy { it.ym }
        val latest get() = quarters.first()
        val chrono get() = quarters.reversed()
        fun prev(q: Quarter) = byMonth[q.ym.minusMonths(3)]
        fun yearAgo(q: Quarter) = byMonth[q.ym.minusYears(1)]
        /** The four quarters ending at [q], or null if any is missing. */
        fun trailing(q: Quarter): List<Quarter>? = (0L..3L).map { byMonth[q.ym.minusMonths(it * 3)] ?: return null }
        val basis get() = if (latest.consolidated) "Consolidated" else "Standalone"
        val lender get() = latest.layout != Layout.COMPANY
        /** What the margin base and operating profit are called for this kind of company. */
        val baseName get() = if (lender) "total income" else "revenue"
        val operatingName get() = if (lender) "Pre-provision" else "Operating"
    }

    // ------------------------------------------------------------------ wording

    fun growth(now: Double?, then: Double?): Double? = if (now != null && then != null && then > 0) (now / then - 1) * 100 else null
    fun cr(v: Double) = if (abs(v) < 100) (if (v < 0) "−₹" else "₹") + StockFeeds.fix(abs(v), 1) + " Cr" else N.cr(v)
    fun pct(v: Double?) = v?.let { N.pct(it) } ?: "—"
    fun share(v: Double?) = v?.let { StockFeeds.fix(it, 1) + "%" } ?: "—"
    fun pts(v: Double) = (if (v >= 0.05) "+" else if (v <= -0.05) "−" else "") + StockFeeds.fix(abs(v), 1) + " pts"
    fun r1(v: Double) = Math.round(v * 10) / 10.0
    fun r2(v: Double) = Math.round(v * 100) / 100.0
    fun tone(v: Double?) = v?.let { N.tone(it) } ?: ""
}
