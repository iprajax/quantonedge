package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Feature

/**
 * Quarterly results made visual: growth, margins, the profit bridge and cost mix of one company (read from its XBRL
 * filings with NSE), two companies side by side, and the market's results and board-meeting calendar.
 */
object EarningsPack : Pack {
    override val name = "Earnings & results"
    override val features: List<Feature> = listOf(
        EarningsQoqFeature, EarningsYoyFeature, EarningsSalesGrowthFeature, EarningsMarginTrendFeature, EarningsEpsTrendFeature,
        EarningsProfitBridgeFeature, EarningsCostMixFeature, EarningsVsFeature,
        EarningsBoardCalFeature, EarningsSeasonFeature, EarningsWireFeature, EarningsFilingRushFeature,
    )
}
