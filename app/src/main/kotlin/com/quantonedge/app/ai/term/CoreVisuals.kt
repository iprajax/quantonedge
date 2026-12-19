package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.ArtifactCatalog.Family

/**
 * Visuals drawn by the chat's built-in commands (Kite account reads, the price chart, calendars, IPOs and the money
 * calculators), which are not terminal [Feature]s. Same rule as everywhere: listed only if the command really draws it
 * — the on-phone audit asks the real card renderer what it draws for each one.
 */
object CoreVisuals {
    private fun v(cmd: String, renderer: String, name: String, family: Family, whenToUse: String, decision: String, arg: String = "", vararg keywords: String) =
        cmd to Visual(renderer, name, family, whenToUse, decision, arg, keywords.toList())

    val ALL: List<Pair<String, Visual>> = listOf(
        v("holdings", "holdings", "Holdings by size and profit", Family.PORTFOLIO, "See every Kite holding sized by value and coloured by profit or loss", "Which holdings drive the portfolio", "", "holdings", "portfolio", "kite", "pnl"),
        v("holdings", "allocation", "Portfolio allocation ring", Family.PORTFOLIO, "Check how concentrated the portfolio is across its stocks", "Whether one stock is too large a share", "", "allocation", "weights", "concentration"),
        v("positions", "positions", "Open positions P&L bars", Family.PORTFOLIO, "See today's open positions ranked by profit or loss", "Which open position needs attention", "", "positions", "intraday", "pnl"),
        v("margins", "margins", "Margin used vs available", Family.PORTFOLIO, "See how much trading margin is used and how much is free", "How much room is left before adding exposure", "", "margin", "funds", "cash"),
        v("mf", "mutual_funds", "Mutual fund holdings bars", Family.FUNDS, "See Coin mutual fund holdings by current value and gain", "Which funds carry the portfolio", "", "mutual funds", "coin", "sip"),
        v("orders", "orders", "Today's orders timeline", Family.PORTFOLIO, "Review today's orders in time order with side, price and status", "Whether every order did what was intended", "", "orders", "trades", "executed"),
        v("chart", "history", "Price history line", Family.TECHNICAL, "See a stock's price over 6 months to 5 years with volume", "Where the price sits in its longer trend", "INFY 1y", "chart", "price", "history", "trend"),
        v("chart", "candles", "Daily candlestick chart", Family.TECHNICAL, "Read daily open, high, low and close over one to three months", "Whether recent sessions show buying or selling pressure", "INFY 3m", "candles", "candlestick", "ohlc"),
        v("calendar", "agenda", "Market calendar agenda", Family.CALENDAR, "See the next 7 days of results, dividends, splits, AGMs, IPOs and holidays", "Which upcoming events touch the stocks you follow", "", "calendar", "events", "week", "upcoming"),
        v("events", "calendar", "One company's event calendar", Family.CALENDAR, "See a company's results, dividend, split and AGM dates on a calendar", "What is coming up for this company and when", "INFY", "events", "results date", "agm", "ex-date"),
        v("ipo", "ipo", "IPO timeline with premium", Family.PRIMARY, "See open and upcoming IPOs on a timeline with grey-market premium", "Which issues are open now and how they are priced", "", "ipo", "gmp", "listing", "subscription"),
        v("gmp", "percentbars", "Grey-market premium by IPO", Family.PRIMARY, "Compare the unofficial grey-market premium across current IPOs", "Which issues the grey market expects to list higher", "", "gmp", "grey market", "premium"),
        v("grow", "growth", "Compounding growth curve", Family.WEALTH, "See how an amount compounds at a rate over years, with inflation's bite", "Whether the rate and time are enough for the goal", "1 lakh 12% 10y", "compound", "cagr", "growth", "sip"),
        v("goal", "goal", "Goal progress and time", Family.WEALTH, "See how far the portfolio is from a target amount and the years it needs", "Whether the goal is on track at a realistic return", "50 lakh", "goal", "target", "years"),
        v("move", "scenario", "What-if portfolio move", Family.PORTFOLIO, "See the portfolio's value and profit if the market moves by a percentage", "How much a fall or rise would change what you hold", "15", "what if", "scenario", "stress"),
        v("fd", "versus", "Portfolio vs fixed deposit", Family.WEALTH, "Compare what the portfolio earned with what an FD would have paid", "Whether the risk taken has paid more than a deposit", "3", "fd", "fixed deposit", "compare"),
        v("tax", "waterfall", "Gain to in-hand waterfall", Family.WEALTH, "See how gains shrink to in-hand money after tax and charges on selling", "What selling today would really leave in hand", "", "tax", "ltcg", "stcg", "in hand"),
    )
}
