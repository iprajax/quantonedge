package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Feature

/** Volatility lab: how wild a stock, index or the whole market is now against its own history. */
object VolLabPack : Pack {
    override val name = "Volatility lab"
    override val features: List<Feature> = listOf(VolLabCone, VolLabRank, VolLabRange, VolLabGap, VolLabRegime, VolLabClusters, VolLabTail, VolLabVs, VolLabDays)
}
