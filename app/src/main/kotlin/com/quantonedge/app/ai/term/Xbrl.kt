package com.quantonedge.app.ai.term

/**
 * Reads the profit-and-loss lines from an exchange results filing in XBRL (the "integrated filing"
 * format Indian listed companies use since 2025). Only the quarter's own context is read; values
 * are in rupees in the file and returned in ₹ crore. Pure; unit-tested on a real filing.
 */
object Xbrl {
    data class Pnl(
        val symbol: String, val from: String, val to: String, val standalone: Boolean,
        val revenue: Double, val otherIncome: Double, val materials: Double, val staff: Double, val finance: Double,
        val depreciation: Double, val otherExpenses: Double, val beforeTax: Double, val tax: Double, val profit: Double, val eps: Double?,
        /** A banking-format filing: [revenue] is interest earned, [finance] interest expended and [depreciation] provisions and contingencies. */
        val bank: Boolean = false,
    ) { val income get() = revenue + otherIncome }

    private fun facts(xml: String, context: String): Map<String, String> =
        Regex("""<[a-zA-Z\-]+:([A-Za-z]+)\s[^>]*contextRef="$context"[^>]*>([^<]{0,80})</""").findAll(xml)
            .associate { it.groupValues[1] to it.groupValues[2].trim() }

    /** The quarter is the context whose period ends on the reporting date and is about three months long; falls back to "OneD". */
    private fun quarterContext(xml: String): String {
        val ctx = Regex("""<xbrli:context id="([^"]+)">.*?<xbrli:startDate>([\d-]+)</xbrli:startDate>\s*<xbrli:endDate>([\d-]+)</xbrli:endDate>""", RegexOption.DOT_MATCHES_ALL).findAll(xml)
            .mapNotNull { m -> runCatching { Triple(m.groupValues[1], java.time.LocalDate.parse(m.groupValues[2]), java.time.LocalDate.parse(m.groupValues[3])) }.getOrNull() }
            .filter { (id, a, b) -> java.time.temporal.ChronoUnit.DAYS.between(a, b) in 85..95 && !id.contains("Expenses") }.toList()
        return ctx.maxByOrNull { it.third }?.first ?: "OneD"
    }

    fun parse(xml: String): Pnl? {
        val f = facts(xml, quarterContext(xml))
        fun cr(k: String) = (f[k]?.toDoubleOrNull() ?: 0.0) / 1e7
        fun crAny(vararg keys: String): Double = keys.firstNotNullOfOrNull { k -> f[k]?.toDoubleOrNull()?.let { it / 1e7 } } ?: 0.0
        val revenue = crAny("RevenueFromOperations", "InterestEarned")
        if (revenue <= 0) return null
        val isBank = f["RevenueFromOperations"].isNullOrBlank() && !f["InterestEarned"].isNullOrBlank()
        val otherInc = crAny("OtherIncome")
        val materials = if (isBank) 0.0 else cr("CostOfMaterialsConsumed") + cr("PurchasesOfStockInTrade") + cr("ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade")
        val staff = crAny("EmployeeBenefitExpense", "EmployeesCost")
        val finance = crAny("FinanceCosts", "InterestExpended")
        val dep = crAny("DepreciationDepletionAndAmortisationExpense", "ProvisionsAndContingencies", "ProvisionsOtherThanTaxAndContingencies")
        val otherExp = crAny("OtherExpenses", "OtherOperatingExpenses")
        val pbt = crAny("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax")
        val tax = crAny("TaxExpense")
        val profit = crAny("ProfitLossForPeriod", "NetProfitLossForPeriod", "ProfitLossForThePeriod")
        val eps = listOf("BasicEarningsLossPerShareFromContinuingOperations", "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsLossPerShareBeforeExtraordinaryItems",
            "BasicEarningsPerShareBeforeExtraordinaryItems")
            .firstNotNullOfOrNull { f[it]?.toDoubleOrNull() }
        return Pnl(f["Symbol"].orEmpty(), f["DateOfStartOfReportingPeriod"].orEmpty(), f["DateOfEndOfReportingPeriod"].orEmpty(),
            f["NatureOfReportStandaloneConsolidated"]?.startsWith("Standalone", true) != false,
            revenue, otherInc, materials, staff, finance, dep, otherExp, pbt, tax, profit, eps, isBank)
    }
}
