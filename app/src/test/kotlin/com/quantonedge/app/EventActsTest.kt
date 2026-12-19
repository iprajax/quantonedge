package com.quantonedge.app

import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.EventActs.Act
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EventActsTest {
    @Test fun headlinesBecomeActs() {
        // real headlines seen on the phone on 2026-12-12
        assertEquals(Act.STAKE_SALE, EventActs.classify("GQG Partners pares 1% stake in JSW Energy for Rs 713 crore"))
        assertEquals(713.0, EventActs.amountCr("GQG Partners pares 1% stake in JSW Energy for Rs 713 crore")!!, 1e-9)
        assertEquals(1.0, EventActs.stakePct("GQG Partners pares 1% stake in JSW Energy for Rs 713 crore")!!, 1e-9)
        val spice = EventActs.classifyAll("Trading ban may derail Rs 2,000-crore fundraise, SpiceJet tells SAT")
        assertTrue(spice.toString(), Act.FUND_RAISE in spice && Act.REGULATORY in spice)
        assertEquals(2000.0, EventActs.amountCr("Trading ban may derail Rs 2,000-crore fundraise, SpiceJet tells SAT")!!, 1e-9)
        assertEquals(Act.ORDER_WIN, EventActs.classify("TCS stock wins multi-year Agfa IT transformation agreement"))
        assertEquals(Act.PARTNERSHIP, EventActs.classify("Infosys Partners with TITAN Group to Tap €100 Million AI Transformation"))
        assertEquals(Act.BLOCK_DEAL, EventActs.classify("NIFTY IT tumbles 2%: Mphasis block deal adds to focus"))
        assertEquals(Act.OTHER, EventActs.classify("Nifty fails to hold 26,000 again"))
        assertNull(EventActs.amountCr("Nifty fails to hold 26,000 again"))
    }

    @Test fun sharedRealHistoryLoads() {
        val p = com.quantonedge.app.term.PackTesting.panel
        assertEquals(740, p.days); assertTrue(p.symbols.size > 90 && p.of("INFY") != null && p.of("HDFCBANK") != null)
        assertEquals(java.time.LocalDate.of(2026, 12, 11), p.dates.last())
        val ix = com.quantonedge.app.term.PackTesting.indexHistory
        assertTrue(ix.size >= 160 && ix["Nifty 50"]!!.size > 500 && ix["Nifty 50"]!!.last().pe != null)
        val book = com.quantonedge.app.term.PackTesting.sectorBook
        assertTrue(book.series.size >= 18 && book.members["Nifty IT"]!!.contains("INFY") && book.meta["Nifty IT"]!!.first != null)
        assertEquals("Infosys Limited", com.quantonedge.app.term.PackTesting.names["INFY"])
    }

    @Test fun exchangeFilingSubjectsBecomeActs() {
        assertEquals(Act.ACQUISITION, EventActs.classify("Acquisition"))
        assertEquals(Act.RESIGNATION, EventActs.classify("Resignation of Company Secretary / Compliance Officer"))
        assertEquals(Act.APPOINTMENT, EventActs.classify("Change in Director(s)"))
        assertEquals(Act.QIP, EventActs.classify("Qualified Institutions Placement"))
        assertEquals(Act.PREFERENTIAL, EventActs.classify("Allotment of Securities"))
        assertEquals(Act.RATING, EventActs.classify("Credit Rating"))
        assertEquals(Act.ORDER_WIN, EventActs.classify("Bagging/Receiving of orders/contracts"))
        assertEquals(Act.MERGER, EventActs.classify("Scheme of Arrangement"))
        assertEquals(Act.ROUTINE, EventActs.classify("Trading Window-XBRL"))
        assertEquals(Act.ROUTINE, EventActs.classify("Copy of Newspaper Publication regarding dividend"))
        assertEquals(Act.ANALYST_MEET, EventActs.classify("Analysts/Institutional Investor Meet/Con. Call Updates"))
        assertEquals(Act.BOARD_MEETING, EventActs.classify("Outcome of Board Meeting"))
        assertEquals(Act.REGULATORY, EventActs.classify("Action(s) initiated or orders passed"))
        assertEquals(EventActs.Group.CAPITAL, Act.QIP.group)
        assertEquals("resign", EventActs.why("CFO resigns citing personal reasons", Act.RESIGNATION))
    }

    @Test fun nseFilingsBecomeActs() {
        // subjects and first lines of real NSE announcements, 7–12 Dec 2026 (recorded in src/test/resources/packs/actswire)
        fun of(subject: String, text: String) = EventActs.ofFiling(subject, text)
        // one subject, several acts: the filing's own line decides
        assertEquals(Act.QIP, of("Allotment of Securities", "Hubtown Limited has informed the Exchange regarding allotment of 27341993 securities pursuant to Qualified Institution Placement at its meeting held on December 11, 2026"))
        assertEquals(Act.DEBT_RAISE, of("Allotment of Securities", "Gujarat Themis Biosyn Limited has informed the Exchange regarding allotment of 7000 Non-Convertible Debentures (NCD''s) on a Private Placement basis at its committee meeting held on December 11, 2026."))
        assertEquals(Act.ROUTINE, of("Allotment of Securities", "Piccadily Agro Industries Limited has informed the Exchange regarding allotment of 44114 securities pursuant to ESOP/ESPS at its meeting held on December 11, 2026"))
        assertEquals(Act.ROUTINE, of("ESOP/ESOS/ESPS", "Vishal Mega Mart Limited has informed the Exchange regarding Exercise of 661884  Options."))
        assertEquals(Act.EXPANSION, of("Acquisition", "Carborundum Universal Limited has informed the Exchange about incorporation of wholly owned subsidiary."))
        assertEquals(Act.ACQUISITION, of("Acquisition", "Update on acquisition of 100% equity stake of Kandla GHA Transmission Limited"))
        assertEquals(Act.BUYBACK, of("Record Date", "Alldigi Tech Limited has informed the Exchange that Record date for the purpose of Buyback  is 10-Dec-2026."))
        assertEquals(Act.DIVIDEND, of("Record Date", "Record date for the purpose of Dividend is 05-Jun-2026"))
        // catch-all subjects: the text is the only clue
        val shalimar = "Shalimar Paints Limited has informed the Exchange regarding a press release dated December 11, 2026, titled \"Ketan Construction, a subsidiary of Infra.Market, wins ₹138 crore EPC order for the Daman Ganga Barrage\"."
        assertEquals(Act.ORDER_WIN, of("Press Release", shalimar)); assertEquals(138.0, EventActs.amountCr(shalimar)!!, 1e-9)
        assertEquals("Ketan Construction, a subsidiary of Infra.Market, wins ₹138 crore EPC order for the Daman Ganga Barrage", EventActs.detail(shalimar).substringAfter("titled \""))
        assertEquals(Act.EXPANSION, of("General Updates", "Texmaco Rail & Engineering Limited has informed the Exchange about incorporation of step down wholly-owned subsidiary company"))   // not a resignation
        assertEquals(Act.REGULATORY, of("Disclosure of material issue", "Sai Life Sciences Limited has informed regarding Receipt of Order from the Deputy Commissioner of Goods and Services Tax (GST), Telangana"))   // not an order win
        assertEquals(Act.OTHER, of("Disclosure of material issue", "Geekay Wires Limited has informed regarding Disclosure of material issue"))   // "disclosure" is not a closure
        assertEquals(Act.OTHER, of("General Updates", "Fine Organic Industries Limited has informed the Exchange about Investment in Fine Organics Americas LLC, a wholly owned subsidiary"))   // a name is not a fine
        assertEquals(Act.OTHER, of("Other Restructuring", "Cessation of Abraham & Thakore Private Limited as subsidiary of the Company"))   // a subsidiary ceasing is not a person leaving
        assertEquals(Act.SHAREHOLDER_MEET, of("Updates", "Chairman's Statement delivered at the Forty-ninth Annual General Meeting (Post-IPO) of the Company"))
        assertEquals(Act.IPO, of("General Updates", "Proposed Initial Public Offer of Jio Platforms Limited - filing of the Red Herring Prospectus"))
        // an order that was called off is not a win
        assertEquals(Act.OTHER, of("Awarding of order(s)/contract(s)", "We hereby inform the Exchange that the Company has received a Letter of Termination from Steel Authority of India Limited (SAIL). Detailed letter is enclosed."))
        // takeover-code disclosures are not acquisitions or open offers
        assertEquals(Act.INSIDER, of("Disclosure under SEBI Takeover Regulations", "Endurance Technologies Limited has Submitted to the Exchange a copy of Disclosure under Regulation 10 (5) of the Securities and Exchange Board of India (Substantial Acquisition of Shares and Takeovers) Regulations, 2011."))
        // subjects NSE uses today
        for ((subject, act) in listOf("Cessation" to Act.RESIGNATION, "Retirement" to Act.RESIGNATION, "Demise" to Act.RESIGNATION, "Resignation of Director/KMP/SMP" to Act.RESIGNATION,
            "Change in Management" to Act.APPOINTMENT, "Change in Company Secretary/Compliance Officer" to Act.APPOINTMENT, "Resignation of Statutory Auditor" to Act.AUDITOR,
            "Sale or disposal" to Act.STAKE_SALE, "Bonus" to Act.BONUS_SPLIT, "Stock split" to Act.BONUS_SPLIT, "Public Announcement-Open Offer" to Act.OPEN_OFFER, "Amalgamation/Merger" to Act.MERGER,
            "Awarding of order(s)/contract(s)" to Act.ORDER_WIN, "Qualified Institutional Placement" to Act.QIP, "Rights Issue" to Act.RIGHTS_ISSUE, "Issue of Securities" to Act.FUND_RAISE,
            "Corporate Insolvency Resolution Process" to Act.INSOLVENCY, "Pendency of Litigation(s)/dispute(s) or the outcome impacting the Company" to Act.LITIGATION,
            "Spurt in Volume" to Act.ROUTINE, "Price movement" to Act.ROUTINE, "Clarification - Financial Results" to Act.ROUTINE, "Options to purchase securities" to Act.ROUTINE,
            "Shareholders meeting" to Act.SHAREHOLDER_MEET, "Investor Presentation" to Act.ANALYST_MEET, "Commencement of commercial production/operations" to Act.EXPANSION))
            assertEquals(subject, act, EventActs.classify(subject))
        assertEquals("non-convertible debenture", EventActs.why("allotment of 7000 Non-Convertible Debentures on a Private Placement basis", Act.DEBT_RAISE))
    }

    @Test fun rupeeSizesComeFromTheFilingNotFromTheCompany() {
        // NIIT Learning Systems, Buyback, 11 Dec 2026: the face value and the per-share price are not the size
        val buyback = "The Board approved buyback of up to 82,50,000 fully paid-up equity shares of the Company of face value Rs. 2 each, being approximately 5.99% of the total number of equity shares in the issued " +
            "and paid up equity share capital of the Company as per the audited financial statements as at and for the period ended March 31, 2026, at a price of Rs. 220/- per Equity Share payable in cash for an " +
            "aggregate consideration not exceeding Rs. 1,81,50,00,000 (Rupees One Hundred Eighty One Crore and Fifty Lacs only)."
        assertEquals(181.5, EventActs.amountCr(buyback)!!, 1e-9); assertEquals(181.5, EventActs.sizeCr(buyback)!!, 1e-9)
        assertEquals(159.0, EventActs.sizeCr("Vascon Engineers Limited has informed the Exchange about Bagging of Order from HDFC Bank Limited amounting to Rs.159.00 Crore")!!, 1e-9)
        assertEquals(650.0, EventActs.sizeCr("The agreement covers the procurement, installation, and integration of upgraded Electro Optical Infra-Red systems on 32 Indian Coast Guard Dornier aircraft. The total contract value is Rs 650 crore.")!!, 1e-9)
        // NSE's summaries also quote the company's own size: a turnover or a share capital is not the size of the act
        val demerger = "The demerged undertaking had a turnover of approximately INR 157 Crores, representing 13.58% of the total turnover for the financial year ended 31 March 2026."
        assertEquals(157.0, EventActs.amountCr(demerger)!!, 1e-9); assertNull(EventActs.sizeCr(demerger))
        assertNull(EventActs.sizeCr("Consideration is 100% cash, not exceeding USD 18,500. Target entity turnover was INR 318 Million for FY 2025-26."))
        val allotment = "The shares have a face value of Rs. 2 each. Post-allotment, the company's paid-up share capital is Rs. 1,65,07,84,068 divided into 82,53,92,034 equity shares. The total consideration for these shares is Rs. 17,04,59,697.65."
        assertEquals(17.045969765, EventActs.sizeCr(allotment)!!, 1e-9)
    }
}
