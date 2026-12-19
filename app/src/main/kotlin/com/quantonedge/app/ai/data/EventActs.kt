package com.quantonedge.app.ai.data

/**
 * What a company *did*, read off a headline or an exchange filing: acquisition, merger, stake sale, fund raise,
 * resignation, order win… Pure keyword rules on the phone — no model, no network — so every count a chart shows can
 * be traced to the words that produced it ([why]). Works on news headlines and on NSE/BSE announcement subjects.
 */
object EventActs {
    enum class Group(val label: String) {
        DEALS("Deals & stakes"), CAPITAL("Capital raising"), PAYOUT("Payouts to shareholders"), PEOPLE("People"),
        BUSINESS("Business & operations"), NUMBERS("Numbers & outlook"), COMPLIANCE("Regulation & legal"), ROUTINE("Routine filings"),
    }

    enum class Act(val label: String, val group: Group) {
        ACQUISITION("Acquisition", Group.DEALS), MERGER("Merger / demerger", Group.DEALS), STAKE_SALE("Stake sale", Group.DEALS),
        STAKE_BUY("Stake buy", Group.DEALS), BLOCK_DEAL("Block / bulk deal", Group.DEALS), OPEN_OFFER("Open offer / delisting", Group.DEALS),
        QIP("QIP", Group.CAPITAL), PREFERENTIAL("Preferential / warrants", Group.CAPITAL), RIGHTS_ISSUE("Rights issue", Group.CAPITAL),
        DEBT_RAISE("Debt / NCD raise", Group.CAPITAL), FUND_RAISE("Fund raise", Group.CAPITAL), IPO("IPO / listing", Group.CAPITAL),
        DIVIDEND("Dividend", Group.PAYOUT), BUYBACK("Buyback", Group.PAYOUT), BONUS_SPLIT("Bonus / split", Group.PAYOUT),
        RESIGNATION("Resignation / exit", Group.PEOPLE), APPOINTMENT("Appointment", Group.PEOPLE), AUDITOR("Auditor change", Group.PEOPLE),
        ORDER_WIN("Order / contract win", Group.BUSINESS), PARTNERSHIP("Partnership / JV", Group.BUSINESS), EXPANSION("Capex / expansion", Group.BUSINESS),
        PRODUCT("Product / launch", Group.BUSINESS), CLOSURE("Shutdown / disruption", Group.BUSINESS),
        RESULTS("Results", Group.NUMBERS), GUIDANCE("Guidance / outlook", Group.NUMBERS), RATING("Rating action", Group.NUMBERS),
        ANALYST_MEET("Investor / analyst meet", Group.NUMBERS),
        REGULATORY("Regulatory action", Group.COMPLIANCE), LITIGATION("Legal / dispute", Group.COMPLIANCE), PLEDGE("Pledge", Group.COMPLIANCE),
        INSOLVENCY("Default / insolvency", Group.COMPLIANCE), INSIDER("Insider trade", Group.COMPLIANCE),
        BOARD_MEETING("Board meeting", Group.ROUTINE), SHAREHOLDER_MEET("AGM / postal ballot", Group.ROUTINE), ROUTINE("Routine filing", Group.ROUTINE),
        OTHER("Other", Group.ROUTINE),
    }

    /**
     * Ordered: the first rule that matches is the primary act, so specific acts come before general ones. An act may
     * have more than one rule: narrow ones for the fixed wording of exchange filings sit ahead of the general ones.
     */
    private val RULES: List<Pair<Act, Regex>> = listOf(
        Act.ROUTINE to """trading window|newspaper (publication|advertisement)|loss of share certificate|duplicate share certificate|certificate under sebi|regulation 74|compliance certificate|book closure|change in registrar|registrar & share transfer|investor grievance""" +
            """|\besops?\b|\besos\b|\besps\b|employee stock option|stock options?\b|options to purchase securities|exchange ha[sd] sought clarification|clarification ?- ?financial results|machine[- ]readable|legible copy|certificate from (the )?(statutory )?auditor""" +
            """|spurt in volume|price movement|(movement|increase) in (price|volume)|unclaimed|unpaid dividend|\biepf\b|investor education and protection|tds (certificate|on dividend)|payment of (interest|principal)|interest payment|communication to shareholders|credit of .{0,24}dividend|\bkyc\b""" +
            """|^redemption$|(redemption|repayment|maturity) of .{0,30}(commercial papers?|ncds?\b|non[- ]convertible|debentures?|bonds?)|amendment to aoa|re-?lodgement|(address|website) change|change of (its )?(website|address)|monitoring agency report""",
        Act.INSOLVENCY to """insolvenc|bankruptc|\bnclt\b.*(admit|petition|resolution)|\bcirp\b|(?<!voluntary )liquidat(ion|or)|default(s|ed)? on|loan default|wilful default""",
        Act.PLEDGE to """regulation 31 ?\(|\b31 ?\(1\)|(creation|release|invocation|revocation) of (pledge|encumbrance)|pledging of shares""",
        Act.OPEN_OFFER to """open offer|delist""",
        Act.INSIDER to """substantial acquisition of shares|sebi takeover regulations|(\b10 ?\([56]\)|\b29 ?\([12]\))[^.]{0,120}(\bsast\b|takeover)|prohibition of insider|\bpit\b regulation""",
        Act.OPEN_OFFER to """takeover regulations|\bsast\b""",
        Act.STAKE_SALE to """^offer for sale$|offer for sale through (the )?stock exchange|\bofs\b (through|via) (the )?stock exchange|over-?subscription option""",
        Act.QIP to """\bqip\b|qualified institution(al|s)? placement""",
        Act.RIGHTS_ISSUE to """rights issue|rights entitlement|rights basis|rights equity shares""",
        Act.PREFERENTIAL to """preferential (issue|allotment|basis)|issue of warrants|convertible warrants|conversion of .{0,24}warrants|allotment of (equity )?shares|allotment of securities""",
        Act.DEBT_RAISE to """\bncds?\b|non[- ]convertible (debenture|securit)|commercial papers?|bond (issue|sale)|raise[sd]? .{0,30}(via|through) (bonds|debt)|term loan|loan agreement|sanction letter|external commercial borrowing|\becb\b""",
        Act.IPO to """(?<!post-)(?<!post - )\bipo\b|initial public offer|trading in (the )?equity shares of .{0,60} will commence|\bdrhp\b|red herring|listing (day|gain|debut)|makes? (its )?(market|stock market) debut|\bfpo\b|offer for sale|\bofs\b""",
        Act.BUYBACK to """buy[- ]?back""",
        Act.BONUS_SPLIT to """^bonus$|bonus (issue|shares?)|issue of bonus|stock split|split ?/ ?sub-?division|sub[- ]?division of|share split|face value split""",
        Act.DIVIDEND to """dividend|record date(?![^.]{0,90}(scheme|amalgamation|merger))""",
        Act.MERGER to """\bmerger\b|\bmerge[sd]?\b|amalgamat|demerger|de-merger|scheme of arrangement|spin[- ]?off|hive[sd]? off""",
        Act.STAKE_SALE to """(sell|sells|sold|selling|pare|pares|pared|trim|trims|trimmed|offload|offloads|offloaded|divest|divests|divested|exit|exits|exited|cut|cuts|reduce[sd]?) .{0,40}(stake|shares|holding)|stake sale|divestment|disinvestment|sale or disposal|slump sale|sale of (its |the |entire )?(equity )?(stake|shareholding)""",
        Act.STAKE_BUY to """(buy|buys|bought|pick|picks|picked up|raise[sd]?|hike[sd]?|increase[sd]?|acquire[sd]?) .{0,40}(% )?(stake|shareholding)|stake (buy|purchase|acquisition)""",
        Act.EXPANSION to """incorporat(ion|ed|es|ing) (of |a |an |new |its |two |three |five )|investment in (the |its |a )?(wholly[- ]owned|step[- ]?down|subsidiar)|invested .{0,50} in its (wholly[- ]owned )?subsidiar""",
        Act.ACQUISITION to """acqui(re|res|red|ring|sition)|takeover|take over|to buy .{0,60} for|buyout|buy out|bolt[- ]on deal""",
        Act.BLOCK_DEAL to """block deal|bulk deal|large deal|changes? hands""",
        Act.FUND_RAISE to """fund[- ]?rais|raise[sd]? .{0,20}(rs|₹|\$|funds|capital|crore)|raising of funds|capital raise|issue of securities|infus(e|es|ion)""",
        Act.PLEDGE to """pledg|encumbrance|invocation of""",
        Act.INSIDER to """insider trading|promoter (group )?(buys|sells|bought|sold)""",
        Act.AUDITOR to """auditor""",
        Act.RESIGNATION to """resign|\bsteps down\b|\bstep down (as|from)\b|stepp(ing|ed) down|quits?\b|cessation(?! of [^.]{0,80} as (a |an )?(step[- ]down |wholly[- ]owned )?(subsidiar|associate|joint venture))|ceases? to be(?! (a |an )?(step[- ]down |wholly[- ]owned )?(subsidiar|associate|joint venture))|tender(s|ed)? (his|her|their) |removal of (director|ceo|cfo|md)|sacked|ousted|retire[sd]? (as|from)|^retirement$|retirement of|planned retirement|completion of (his |her |their )?(tenure|term)|\bdemise\b|passed away""",
        Act.APPOINTMENT to """appoint|named (as )?(ceo|cfo|md|chair|director|head)|(takes?|assumed?|assumes) charge|change in (director|management|key managerial|senior management|company secretary|kmp)|re-?appointed|elevate[sd]? (as|to)""",
        Act.RATING to """credit rating|rating (upgrad|downgrad|affirm|reaffirm|revis|action|outlook|withdraw|assign)|(upgrade|downgrade)[sd]? (by|to|from)|target price|\bcrisil\b|\bicra\b|\bcare ratings\b|brokerage""",
        Act.REGULATORY to """\bsebi\b.{0,40}(order|bar|ban|penal|fine|notice|probe)|show[- ]cause|penalt|\bfine[sd]\b|\bfines? (of|levied|imposed)|trading ban|\bban(s|ned)?\b|\braid\b|search and seizure|gst (notice|demand|order|authorit)|tax (demand|notice|order|authorit)|demand notice|closure directions?""" +
            """|(order|notice|demand) (from|by|of|passed by) (the )?(office of )?(the )?(deputy |joint |assistant |additional |principal )?commissioner|action\(s\) (initiated|taken)|orders? passed|\bed\b (raid|probe|summon)|regulator""",
        Act.LITIGATION to """litigation|lawsuit|\bsues?\b|court|tribunal|\bsat\b|arbitrat|\bnclat\b|dispute|appeal|verdict""",
        Act.ORDER_WIN to """order (win|inflow|book|worth)|bag(s|ged|ging)? .{0,60}(order|contract|deal)|wins? .{0,40}(order|contract|deal|agreement|project|mandate)|secur(es|ed|ing) .{0,60}(order|contract|project|mandate)|receiv(es|ed|ing) .{0,20}(order|contract|loa)""" +
            """|receipt of .{0,40}(purchase order|work order|letter of (award|acceptance|intent)|\bloa\b|\bloi\b|contract)|letter of (award|acceptance|intent)|notification of award|awarded .{0,30}(contract|project)|awarding of order|(purchase|work|repeat|export) orders?|(new|additional|fresh|landmark) .{0,30}orders?\b|receipt of (an? )?(\w+ ){0,2}orders? from|(l1|lowest|successful) bidder""",
        Act.PARTNERSHIP to """partner(s|ed|ship)?\b|joint venture|\bjv\b|collaborat|ties? up|tie-?up|\bmou\b|memorandum of understanding|alliance|agreement with|signs? .{0,30}(pact|deal|agreement)""",
        Act.EXPANSION to """capex|capacity (expansion|addition)|expan(d|ds|sion)|new (plant|facility|unit|factory|store)|commission(s|ed|ing)|greenfield|brownfield|sets? up|incorporation of|commenc(es|ed|ement) (of )?(commercial )?(production|operations)""",
        Act.CLOSURE to """shut ?down|shuts|\bclosure of (the |its )?(plant|unit|factory|facility|operations|business|mine|stores?|branch)|(plant|factory|unit|mine) closure|lock[- ]?outs?|strike at|fire at|suspend(s|ed)? (production|operations)|plant (fire|accident)|recall|cyber ?security (incident|update|breach)|cyber[- ]?attack""",
        Act.PRODUCT to """launch(es|ed|ing)?\b|unveil|rolls? out|introduc(es|ed)|new product|us ?fda|drug approval|\banda\b|patent""",
        Act.RESULTS to """(q[1-4]|quarterly|quarter|annual|fy\d\d|financial) (results?|earnings|numbers)|results? (today|declared|announced|update)|net profit|pat (rises|falls|jumps|slips|up|down)|revenue (rises|falls|grows|up|down)|profit (rises|falls|jumps|slumps|surges|declines)|earnings (beat|miss)|financial result""",
        Act.GUIDANCE to """guidance|outlook|forecast|expects? .{0,30}(growth|revenue|margin)|business update|monthly (sales|business)|sales (data|volume) for""",
        Act.ANALYST_MEET to """analyst|institutional investor meet|investors? (meet|presentation|day|call)|con\.? ?call|earnings call|transcript""",
        Act.BOARD_MEETING to """board meeting|outcome of board|meeting of the board|board to (consider|meet)""",
        Act.SHAREHOLDER_MEET to """\bagm\b|\begm\b|postal ballot|shareholders? meeting|general meeting|voting results|scrutinizer|e-?voting""",
    ).map { (a, p) -> a to Regex(p) }

    /** Every act the text shows, most specific first. Empty text or nothing recognised → [Act.OTHER]. */
    fun classifyAll(text: String): List<Act> {
        val t = text.lowercase().replace(Regex("""\s+"""), " ").trim()
        val hits = RULES.filter { it.second.containsMatchIn(t) }.map { it.first }.distinct()
        // a routine compliance filing is routine even when it mentions a dividend or a board meeting in passing
        return when {
            hits.isEmpty() -> listOf(Act.OTHER)
            hits.first() == Act.ROUTINE -> listOf(Act.ROUTINE)
            else -> hits
        }
    }

    /** The primary act. */
    fun classify(text: String): Act = classifyAll(text).first()

    /** The words that triggered [act] in [text], for "why is this an acquisition?" — or null. */
    fun why(text: String, act: Act): String? = text.lowercase().let { t -> RULES.filter { it.first == act }.firstNotNullOfOrNull { it.second.find(t)?.value } }

    private val BOILERPLATE = Regex("""^.{0,140}?\b(?:has|have) (?:informed|submitted to|intimated) (?:the )?exchanges?,? ?(?:regarding|about|that)?\s*""", RegexOption.IGNORE_CASE)

    /** An exchange filing's own words: its text without the "X Limited has informed the Exchange about" opening. */
    fun detail(text: String): String = text.replace(Regex("""\s+"""), " ").trim().replace(BOILERPLATE, "").trim(' ', '\'', '"', '.', '-', ':')

    private val CAPITAL_KINDS = setOf(Act.ROUTINE, Act.QIP, Act.RIGHTS_ISSUE, Act.DEBT_RAISE, Act.PREFERENTIAL, Act.BONUS_SPLIT)
    private val RECORD_DATE_KINDS = setOf(Act.BUYBACK, Act.BONUS_SPLIT, Act.MERGER, Act.RIGHTS_ISSUE)
    private val CALLED_OFF = Regex("""terminat|cancell|withdraw""")

    /**
     * The act behind an exchange filing. The subject line the company picked decides; the filing's first lines decide
     * instead where the subject is a catch-all ("Updates", "Press Release", "Outcome of Board Meeting"), and refine it
     * where one subject covers several acts ("Allotment of Securities" is a QIP, a debenture issue or staff options).
     */
    fun ofFiling(subject: String, text: String = ""): Act {
        val s = classify(subject)
        val d = classifyAll(detail(text))
        val t = d.first()
        return when {
            s == Act.ROUTINE -> s
            s == Act.OTHER || s == Act.BOARD_MEETING -> if (t == Act.OTHER) s else t
            s == Act.PREFERENTIAL || s == Act.FUND_RAISE -> d.firstOrNull { it in CAPITAL_KINDS } ?: s
            s == Act.ACQUISITION && t == Act.EXPANSION -> t
            s == Act.APPOINTMENT && subject.trim().startsWith("change", true) && t == Act.RESIGNATION && Act.APPOINTMENT !in d -> t
            s == Act.DIVIDEND && subject.trim().equals("record date", true) -> d.firstOrNull { it in RECORD_DATE_KINDS } ?: s
            s == Act.ORDER_WIN && CALLED_OFF.containsMatchIn(text.lowercase()) -> Act.OTHER
            else -> s
        }
    }

    private val AMOUNT = Regex("""(?:rs\.?|₹|inr)\s*([\d,]+(?:\.\d+)?)\s*[- ]?(lakh crore|crore|cr\b|lakh|billion|bn\b|million|mn\b)?""")
    private val PER_UNIT = Regex("""^\s*(/-)?\s*(each|per (equity )?(share|security|debenture|warrant|unit|bond|ncd))""")
    private val OWN_SIZE = Regex("""turnover|net ?worth|revenue|share capital|paid[- ]up|profit|\bincome\b|market cap|\bebitda\b|\bsales\b""")
    private val OWN_SIZE_AFTER = Regex("""^.{0,32}\bin (turnover|revenue|sales|net ?worth)""")

    /** One matched amount in ₹ crore; null for a face value, a per-share price or a bare number too small to be a total. */
    private fun crore(m: MatchResult, t: String): Double? {
        val n = m.groupValues[1].replace(",", "").toDoubleOrNull() ?: return null
        if (t.substring(maxOf(0, m.range.first - 16), m.range.first).contains("face value") || PER_UNIT.containsMatchIn(t.substring(m.range.last + 1))) return null
        return when (m.groupValues[2].trim()) {
            "lakh crore" -> n * 100_000
            "crore", "cr" -> n
            "lakh" -> n / 100
            "billion", "bn" -> n * 100
            "million", "mn" -> n / 10
            else -> if (n >= 1e7) n / 1e7 else null
        }
    }

    /**
     * A rupee amount named in the text, in ₹ crore ("Rs 713 crore" → 713.0, "₹2,000-crore" → 2000.0, "Rs. 1,81,50,00,000" → 181.5):
     * the first one that is a total, not a face value or a per-share price. Null when none or not in rupees.
     */
    fun amountCr(text: String): Double? = text.lowercase().let { t -> AMOUNT.findAll(t).firstNotNullOfOrNull { crore(it, t) } }

    /**
     * The size of the act a filing describes, in ₹ crore: as [amountCr], but a figure the sentence gives for the company
     * itself (turnover, net worth, revenue, share capital, profit) is passed over. Null when the filing states none.
     */
    fun sizeCr(text: String): Double? {
        val t = text.lowercase().replace("rs. ", "rs ")
        var from = 0
        for (m in AMOUNT.findAll(t)) {
            val lead = t.substring(maxOf(from, m.range.first - 90), m.range.first).substringAfterLast(". ")
            val tail = t.substring(m.range.last + 1, minOf(t.length, m.range.last + 41))
            from = m.range.last + 1
            if (OWN_SIZE.containsMatchIn(lead) || OWN_SIZE_AFTER.containsMatchIn(tail)) continue
            crore(m, t)?.let { return it }
        }
        return null
    }

    private val PERCENT = Regex("""(\d{1,2}(?:\.\d+)?)\s*(?:%|per ?cent)\s*(?:stake|equity|shareholding|holding)?""")
    /** A stake size named in the text ("pares 1% stake" → 1.0), or null. */
    fun stakePct(text: String): Double? = PERCENT.find(text.lowercase())?.groupValues?.get(1)?.toDoubleOrNull()?.takeIf { it in 0.01..100.0 }
}
