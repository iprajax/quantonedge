package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Feature

/** India against the world and across asset classes: rupee returns of asset classes, world indices, the rupee, gold, metals, risk gauges and World Bank macro peers. */
object CrossAssetMacroPack : Pack {
    override val name = "Cross-asset & India vs the world"
    override val features: List<Feature> = CrossAssetMacroMarkets.ALL + CrossAssetMacroWorld.ALL
}
