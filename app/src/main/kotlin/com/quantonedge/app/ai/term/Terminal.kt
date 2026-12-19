package com.quantonedge.app.ai.term

/** Every terminal feature, in one place. Adding a feature = one object + one line here. */
object Terminal {
    /** The original desk. Data packs (term/packs) add their features through [com.quantonedge.app.ai.term.packs.PackRegistry]. */
    val CORE: List<Feature> = listOf(
        BriefFeature, RegimeFeature, AnomaliesFeature, StrategiesFeature, ScreenFeature, HealthFeature, LearnFeature, DataFeature, ScreensFeature, SectorBoardFeature, SectorFeature, MoodFeature, NewsFeature, PulseFeature, WhyFeature, SebiFeature, RadarFeature, RedFlagsFeature, PositioningFeature, FindFeature, HealthScoreFeature, HarvestFeature, ConcallFeature, AlertFeature,
        MarketReportFeature, SectorMoversFeature, PreopenFeature, WatchFeature,
        HeatmapFeature, ResultsFlowFeature,
        PulseIndicesFeature, PulseSectorsFeature, PulseMoversFeature, PulseBreadthFeature, PulseActiveFeature, PulseStatusFeature, PulseHighsFeature, PulseBandsFeature, PulseVolumeFeature,
        FlowsFiiDiiFeature, FlowsDealsFeature, FlowsInsiderFeature, FlowsAnnouncementsFeature, FlowsOiSpurtsFeature, FlowsFilingsFeature, FlowsEtfsFeature, FlowsSgbFeature,
        FolioXrayFeature, FolioPnlFlowFeature, FolioRiskFeature, FolioCorrelationFeature, FolioRiskReturnFeature, FolioStressFeature, FolioIncomeFeature, FolioRebalanceFeature, FolioMapFeature,
        StockQuoteFeature, StockShareholdingFeature, StockMindmapFeature, StockScorecardFeature, StockPeersFeature, StockHistoryFeature,
        TechTaFeature, TechRsiFeature, TechMacdFeature, TechDrawdownFeature, TechReturnsFeature, TechSeasonalityFeature, TechCompareFeature, TechLevelsFeature, TechVolatilityFeature,
        DerivOptionChainFeature, DerivPcrFeature, DerivMaxPainFeature, DerivIvSmileFeature, DerivStraddleFeature, DerivOiChangeFeature, DerivExpiriesFeature,
        GlobalMarketsFeature, GlobalFxFeature, GlobalCommoditiesFeature, GlobalGoldFeature, GlobalCryptoFeature, GlobalVixFeature, GlobalInflationFeature, GlobalGdpFeature, GlobalYieldsFeature,
        FundsFundFeature, FundsCompareFeature, FundsSipRealFeature, FundsSipFeature, FundsStepUpFeature, FundsSwpFeature, FundsEmiFeature, FundsRetireFeature, FundsLumpsumFeature,
        TapeFeedFeature, DeliveryFeature, BseFilingsFeature, AmfiNavFeature, SyncFeature, ArtifactCatalogFeature,
        DeepCompareFeature, DcfModelFeature, FScoreFeature, MonteCarloFeature, PairsFeature,
    ) + InstitutionalFlowsFeatures.ALL + BloombergQuantFeatures.ALL + ScreenerPresets.ALL + MacroWealthDeskFeatures.ALL

    val FEATURES: List<Feature> = CORE + com.quantonedge.app.ai.term.packs.PackRegistry.FEATURES

    private val byId by lazy { FEATURES.associateBy { it.id } }
    fun find(id: String): Feature? = byId[id.lowercase()]

    /**
     * Commands that look at the same thing from another angle. Each card offers its siblings as pills, so two views
     * that overlap point at each other instead of one hiding the other. In [SAME_SUBJECT] the stock or underlying
     * the user asked about carries over; [SAME_MARKET] views are market-wide and open bare.
     */
    val SAME_SUBJECT = listOf(
        listOf("volcone", "volatility"), listOf("profile", "snapshot", "quote"), listOf("holdtrend", "shareholding"),
        listOf("ivsmile", "ivterm"), listOf("oichange", "oiladder"), listOf("deals", "dealnet"),
    )
    val SAME_MARKET = listOf(
        listOf("adline", "breadth"), listOf("hilo", "highs"), listOf("divyield", "indexyield"), listOf("banstreak", "foban"),
        listOf("bandchanges", "pricebands"), listOf("regime", "voldays"), listOf("gold", "goldinr", "metals"), listOf("globalcorr", "assetcorr"),
        listOf("riskon", "riskmeter"), listOf("yieldcurve", "yields"), listOf("dollarpulse", "fxboard", "fx"),
        listOf("sectorheat", "sectors", "sectorboard"), listOf("sectorvalue", "indexval"), listOf("boardcal", "exdates"),
        listOf("newsacts", "acts"), listOf("delivmap", "delivscatter", "delivery"),
    )
    private fun siblings(groups: List<List<String>>) = groups.flatMap { g -> g.map { it to g - it } }.groupBy({ it.first }, { it.second }).mapValues { (_, v) -> v.flatten().distinct() }
    private val subjectSiblings by lazy { siblings(SAME_SUBJECT) }
    private val marketSiblings by lazy { siblings(SAME_MARKET) }

    /** The pills a card of [id] run with [arg] gains: its sibling views (none for an error). */
    fun seeAlso(id: String, arg: String): List<String> {
        val a = arg.trim()
        return subjectSiblings[id].orEmpty().map { if (a.isEmpty()) "/$it" else "/$it $a" } + marketSiblings[id].orEmpty().map { "/$it" }
    }

    /** [json] with [seeAlso]'s pills added after the card's own (at most six in all, siblings kept). */
    fun withSeeAlso(id: String, arg: String, json: String): String {
        val more = seeAlso(id, arg).takeIf { it.isNotEmpty() } ?: return json
        val o = runCatching { com.google.gson.JsonParser.parseString(json).asJsonObject }.getOrNull() ?: return json
        if (o.has("error")) return json
        val own = o.getAsJsonArray("pills")?.mapNotNull { runCatching { it.asString }.getOrNull() }.orEmpty()
        val add = more.filter { m -> own.none { it.substringBefore(' ') == m.substringBefore(' ') } && m.substringBefore(' ') != "/$id" }
        if (add.isEmpty()) return json
        val all = own.take(maxOf(0, 6 - add.size)) + add
        o.add("pills", com.google.gson.JsonArray().apply { all.forEach { add(it) } })
        return o.toString()
    }

    /** A short plain-language question that clearly means one feature → (feature, argument). Deliberately conservative. */
    fun match(text: String): Pair<Feature, String>? {
        // keyboards add stray spaces and punctuation ("today ?", "holdings!"); match on the words
        val t = text.trim().replace(Regex("""\s+"""), " ").trimEnd('?', '!', '.', ' ').let { if (text.trim().endsWith("?")) "$it?" else it }
        if (t.startsWith("/") || t.length > 60 || t.split(Regex("""\s+""")).size > 8) return null
        var named: String? = null
        val hit = FEATURES.firstOrNull { f -> f.triggers.any { re -> re.find(t)?.also { m -> named = runCatching { m.groups["sym"]?.value }.getOrNull() } != null } } ?: return null
        // the argument: a stock the trigger names ("why did Infosys fall"), an @mention, or "… of/for/on X"
        val arg = named?.removePrefix("@") ?: Regex("""@([A-Za-z0-9&\-]+)""").find(t)?.groupValues?.get(1)
            ?: Regex("""\b(?:of|for|on)\s+([A-Za-z][A-Za-z0-9&\- ]{1,24})$""").find(t)?.groupValues?.get(1)?.trim().orEmpty()
        return hit to arg
    }

    /** Command names for the model's tool description, grouped, as compact text. */
    fun catalogue(): String = Group.entries.mapNotNull { g ->
        CORE.filter { it.group == g }.takeIf { it.isNotEmpty() }?.joinToString(", ", "${g.title}: ") { it.id }
    }.joinToString("; ") + (if (FEATURES.size > CORE.size) "; plus ${FEATURES.size - CORE.size} more visual tools found with /artifacts <topic>" else "")
}

/** The only hosts terminal features may read with [Fetch.get]. Everything else is refused before a request is made. */
object Hosts {
    /** NSE's archive of company filings; results XBRL links point here. */
    const val ARCHIVES = "nsearchives.nseindia.in"
    val ALLOWED = setOf(
        com.quantonedge.app.ai.WebData.QUOTE_HOST,          // prices, FX, commodities, news search
        com.quantonedge.app.ai.WebData.GNEWS_HOST,          // real-time Indian news RSS (sanitized topic only, no cookies)
        com.quantonedge.app.ai.MarketData.MC_HOST,          // results calendar
        com.quantonedge.app.ai.GmpData.HOST,                // IPO grey-market premium
        ARCHIVES,                                         // NSE's filings archive (results XBRL)
        GlobalWorldBank.HOST,                               // India inflation and GDP (World Bank open data, no key)
        FundsData.HOST,                                   // mutual fund NAV history (mfapi.in open data, no key)
        com.quantonedge.app.ai.data.Bhavcopy.HOST,          // NSE's archive: live announcements, delivery, deals, F&O OI, ban & volatility
        com.quantonedge.app.ai.data.Sectors.MEMBERS_HOST,   // Nifty Indices official constituent CSVs
    ) + Feeds.HOSTS +                                     // news outlets' RSS feeds, BSE notices, AMFI NAVs and SEBI's What's New list
        com.quantonedge.app.ai.term.packs.PackRegistry.HOSTS  // official sources each data pack declares (reviewed at merge)
    fun host(url: String) = url.substringAfter("://").substringBefore('/').substringBefore('?').lowercase()
    fun allowed(url: String) = url.startsWith("https://") && host(url) in ALLOWED
}
