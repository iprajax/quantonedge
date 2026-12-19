package com.quantonedge.app

import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout

/** All user controls. Writes straight to [Prefs]. */
object SettingsPanel {

    fun build(ctx: Context, prefs: Prefs, onChange: () -> Unit, onReset: () -> Unit): LinearLayout {
        val k = Kit(ctx)
        val col = k.column()
        fun gap() = col.addView(k.space(12))
        fun LinearLayout.label(s: String) {
            addView(k.text(s, 13f, Pal.MUTED, 500)); addView(k.space(8))
        }

        col.addView(k.section("Appearance") {
            label("Theme")
            val modes = listOf("system", "dark", "light")
            val idx = modes.indexOf(prefs.themeMode.lowercase()).let { if (it < 0) 1 else it }
            addView(k.segmented(listOf("System", "Dark", "Light"), idx) { i ->
                val chosen = modes[i]
                if (prefs.themeMode != chosen) {
                    prefs.themeMode = chosen
                    Pal.apply(ctx, chosen)
                    onReset()
                }
            })
            addView(k.text("Applies across chat, cards, charts, drawer and settings.", 11.5f, Pal.DIM).apply {
                setPadding(0, k.dp(8), 0, 0)
            })
        })
        gap()

        col.addView(k.section("Data sync & chats") {
            addView(k.button("Sync all data now", primary = true) {
                ctx.startActivity(MainActivity.own(
                    android.content.Intent(ctx, MainActivity::class.java)
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        .putExtra(MainActivity.EXTRA_PROMPT, "/sync"),
                ))
            }, k.lp(MATCH_PARENT))
            addView(k.space(8))
            addView(k.button("Models, 3-year NSE pack & knowledge bank", primary = false) {
                ctx.startActivity(android.content.Intent(ctx, com.quantonedge.app.ai.ArtifactsActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            }, k.lp(MATCH_PARENT))
            addView(k.space(8))
            addView(k.button("Clear all saved chats", primary = false) {
                android.app.AlertDialog.Builder(ctx, Pal.dialogTheme)
                    .setTitle("Clear all saved chats?")
                    .setMessage("Deletes every saved chat thread and working context on this phone. Your settings, memory notes, model and NSE pack stay intact.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Clear all") { _, _ ->
                        val lib = com.quantonedge.app.ai.ChatLibrary.get(ctx)
                        lib.all().forEach { m ->
                            lib.delete(m.id)
                            runCatching { java.io.File(ctx.filesDir, "ctx_${m.id}.json").delete() }
                        }
                        lib.startNew()
                        android.widget.Toast.makeText(ctx, "All saved chats cleared", android.widget.Toast.LENGTH_SHORT).show()
                        onChange()
                    }.show()
            }, k.lp(MATCH_PARENT))
        })
        gap()

        col.addView(k.section("AI chat") {
            addView(k.switchRow("Web access", "Live NSE/BSE feeds, Indian financial news RSS, Yahoo Finance prices and fallback web search. Only company names and search words are sent — never your holdings.", prefs.webOn) {
                prefs.webOn = it; onChange()
            })
            val memory = com.quantonedge.app.ai.MemoryStore.get(ctx)
            addView(k.switchRow("Memory", "Remembers your goals and preferences across chats, on this phone only", memory.enabled) { memory.enabled = it; onChange() })
            addView(k.space(6))
            addView(k.button("See what the chat remembers (${memory.playbook.bullets.size})", primary = false) {
                ctx.startActivity(android.content.Intent(ctx, com.quantonedge.app.ai.MemoryActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            }, k.lp(MATCH_PARENT))
        })
        gap()

        col.addView(k.section("Ladder steps") {
            label("Gains (%)")
            addView(k.input(prefs.gainsText, Levels.DEFAULT_GAINS, numeric = false) { prefs.gainsText = it; onChange() })
            addView(k.space(4))
            addView(k.switchRow("Show losses too", "Keep the daydream honest", prefs.showLosses) {
                prefs.showLosses = it; onChange()
            })
            label("Losses (%)")
            addView(k.input(prefs.lossesText, Levels.DEFAULT_LOSSES, numeric = false) { prefs.lossesText = it; onChange() })
            addView(k.text("Comma-separated. Decimals like 2.5 work.", 11f, Pal.DIM).apply { setPadding(0, k.dp(8), 0, 0) })
        })
        gap()

        col.addView(k.section("Holdings") {
            label("Start the daydream from")
            addView(k.segmented(listOf("My avg price", "Today's LTP"), prefs.base.ordinal) {
                prefs.base = Base.entries[it]; onChange()
            })
        })
        gap()

        col.addView(k.section("Watchlist") {
            label("Daydream by")
            addView(k.segmented(listOf("₹ Amount", "Shares"), prefs.watchMode.ordinal) {
                prefs.watchMode = QtyMode.entries[it]; onChange()
            })
            addView(k.space(12))
            val r = k.row()
            val a = k.column().apply {
                addView(k.text("Default ₹ amount", 12f, Pal.MUTED)); addView(k.space(6))
                addView(k.input(Fmt.qty(prefs.watchAmount), "10000") { t ->
                    Fmt.parse(t)?.takeIf { it > 0 }?.let { prefs.watchAmount = it; onChange() }
                })
            }
            val s = k.column().apply {
                addView(k.text("Default shares", 12f, Pal.MUTED)); addView(k.space(6))
                addView(k.input(Fmt.qty(prefs.watchShares), "10") { t ->
                    Fmt.parse(t)?.takeIf { it > 0 }?.let { prefs.watchShares = it; onChange() }
                })
            }
            r.addView(a, k.lp(0, WRAP_CONTENT, 1f)); r.addView(k.space(1, 12)); r.addView(s, k.lp(0, WRAP_CONTENT, 1f))
            addView(r, k.lp(MATCH_PARENT))
        })
        gap()

        col.addView(k.section("Numbers & slider") {
            label("Big numbers")
            addView(k.segmented(listOf("1,23,45,678", "1.23 Cr"), if (prefs.compact) 1 else 0) {
                prefs.compact = it == 1; onChange()
            })
            addView(k.space(14))
            label("Slider goes up to")
            val maxes = listOf(50, 100, 200, 500)
            addView(k.segmented(maxes.map { "+$it%" }, maxes.indexOf(prefs.sliderMax).coerceAtLeast(0)) {
                prefs.sliderMax = maxes[it]; onChange()
            })
            addView(k.space(10))
            addView(k.switchRow("Haptics", "Subtle feedback as you adjust sliders", prefs.haptics) { prefs.haptics = it; onChange() })
        })
        gap()

        col.addView(k.section("Tone & daydream extras") {
            addView(k.switchRow("Desi maths", "Gains in cutting chais, Bhrigu Express tickets, bhainses, plots in Ballia & Jhumri Telaiya (off in Serious)", prefs.funOn) {
                prefs.funOn = it; onChange()
            })
            label("Tone")
            addView(k.segmented(listOf("Serious", "Light", "Masala 🌶️"), prefs.tone.ordinal) {
                prefs.tone = Tone.entries[it]; onChange()
            })
            addView(k.text("Serious: numbers only.  Light: calm one-liners.  Masala: FD wale uncle & Sharma ji ka beta comment on your gains.",
                11f, Pal.DIM).apply { setPadding(0, k.dp(8), 0, k.dp(4)); setLineSpacing(0f, 1.3f) })
            addView(k.space(8))
            label("My own dream unit (e.g. Thar for the farm, Kedarnath trip)")
            val dr = k.row()
            dr.addView(k.input(prefs.customName, "name", numeric = false) { prefs.customName = it; onChange() },
                k.lp(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
            dr.addView(k.space(1, 8))
            dr.addView(k.input(if (prefs.customPrice > 0) Fmt.qty(prefs.customPrice) else "", "₹ price") { t ->
                prefs.customPrice = Fmt.parse(t)?.coerceAtLeast(0.0) ?: 0.0; onChange()
            }, k.lp(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(dr, k.lp(MATCH_PARENT))
            addView(k.space(10))
            addView(k.space(6))
            label("Default yearly return (Goal & Years tabs)")
            val rates = listOf(8.0, 12.0, 15.0, 20.0)
            addView(k.segmented(rates.map { Fmt.pct(it).removePrefix("+") }, rates.indexOf(prefs.cagr).let { if (it < 0) 1 else it }) {
                prefs.cagr = rates[it]; onChange()
            })
        })
        gap()

        col.addView(k.section("Book it? — in-hand after tax") {
            addView(k.switchRow("Show in-hand amount", "Gain after tax, STT & DP charges (approx.)", prefs.taxOn) {
                prefs.taxOn = it; onChange()
            })
            addView(k.space(6))
            label("If I haven't said how long I've held it, assume")
            addView(k.segmented(listOf("LTCG 12.5%\n₹1.25L free", "STCG 20%", "Slab 30%"), prefs.taxKind.ordinal) {
                prefs.taxKind = TaxKind.entries[it]; onChange()
            })
            addView(k.text("Held over a year (set in the vs FD tab) → LTCG automatically, under a year → STCG.", 11f, Pal.DIM).apply {
                setPadding(0, k.dp(8), 0, 0); setLineSpacing(0f, 1.3f)
            })
        })
        gap()

        col.addView(k.section("Compare against") {
            fun numRow(title: String, value: Double, positive: Boolean = false, set: (Double) -> Unit) {
                val r = k.row().apply { setPadding(0, k.dp(4), 0, k.dp(4)) }
                r.addView(k.text(title, 14f, Pal.TEXT), k.lp(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                r.addView(k.input(Fmt.qty(value), "") { t -> Fmt.parse(t)?.takeIf { if (positive) it > 0 else it >= 0 }?.let { set(it); onChange() } }, k.lp(k.dp(120)))
                addView(r, k.lp(MATCH_PARENT))
            }
            numRow("🧾 Bank FD (% / yr)", prefs.fdRate) { prefs.fdRate = it }
            numRow("🏦 Savings account (% / yr)", prefs.savingsRate) { prefs.savingsRate = it }
            numRow("📮 PPF (% / yr)", prefs.ppfRate) { prefs.ppfRate = it }
            numRow("🪙 Gold, assumed (% / yr)", prefs.goldRate) { prefs.goldRate = it }
            numRow("📈 Nifty 50, assumed (% / yr)", prefs.niftyRate) { prefs.niftyRate = it }
            numRow("🛒 Inflation (% / yr)", prefs.inflation) { prefs.inflation = it }
            numRow("🛋️ Monthly expenses (₹)", prefs.monthlyExpense, positive = true) { prefs.monthlyExpense = it }
            addView(k.space(8))
            addView(k.button("Reset to current rates (${Rates.AS_OF})", primary = false) { prefs.resetRates(); onReset() }, k.lp(MATCH_PARENT))
            addView(k.text(Rates.NOTE, 11f, Pal.DIM).apply {
                setPadding(0, k.dp(8), 0, 0); setLineSpacing(0f, 1.3f)
            })
        })
        gap()

        col.addView(k.section(Privacy.TITLE) {
            for (pt in Privacy.POINTS) addView(k.text("• $pt", 12f, Pal.MUTED).apply {
                setPadding(0, k.dp(3), 0, k.dp(3)); setLineSpacing(0f, 1.3f)
            })
        })
        gap()
        col.addView(k.button("Reset everything to defaults", primary = false) { prefs.reset(); onReset() })
        return col
    }
}
