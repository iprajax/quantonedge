package com.quantonedge.app

import com.google.gson.Gson
import com.quantonedge.app.ai.Commands
import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.term.PackTesting
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.round

/**
 * Exports the authoritative 429-command + 1,012-visual catalog, real 3-year NSE market panel,
 * and pre-verified pack cards to `web/public/data/` when `KP_EXPORT_WEB=1`.
 * Normal test runs skip exporting (zero side effects during CI).
 */
class ExportWebBundleTest {
    private val gson = Gson()
    private fun r2(v: Double) = round(v * 100.0) / 100.0
    private fun r4(v: Double) = round(v * 10000.0) / 10000.0

    @Test fun exportWebDataWhenRequested() {
        if (System.getenv("KP_EXPORT_WEB") != "1") return
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "settings.gradle.kts").exists() }
        val outDir = File(root, "web/public/data").apply { mkdirs() }
        val packsDir = File(outDir, "packs").apply { mkdirs() }

        // 1. Authoritative Catalog (429 commands, 26 families, 1,012 visuals, sibling maps, ontology)
        val allVisuals = ArtifactCatalog.ALL
        val features = Terminal.FEATURES.map { f ->
            mapOf(
                "id" to f.id,
                "usage" to f.usage,
                "help" to f.help,
                "group" to f.group.name,
                "groupTitle" to f.group.title,
                "needsWeb" to f.needsWeb,
                "method" to f.method,
                "visualCount" to f.visuals.size,
                "renderers" to f.visuals.map { it.renderer }.distinct(),
            )
        }
        val chatCmds = Commands.ALL.filter { Terminal.find(it.name) == null }.map { c ->
            mapOf(
                "id" to c.name,
                "usage" to c.usage,
                "help" to c.help,
                "group" to "CHAT",
                "groupTitle" to "Chat",
                "needsWeb" to false,
                "method" to "",
                "visualCount" to 0,
                "renderers" to emptyList<String>(),
            )
        }
        val families = ArtifactCatalog.Family.entries.map { fam ->
            val items = allVisuals.filter { it.family == fam }
            mapOf(
                "id" to fam.name,
                "label" to fam.label,
                "short" to fam.short,
                "whenSummary" to fam.whenSummary,
                "total" to items.size,
                "d3" to items.count { it.d3 },
            )
        }
        val visuals = allVisuals.map { v ->
            mapOf(
                "num" to v.num,
                "id" to v.id,
                "name" to v.name,
                "family" to v.family.name,
                "familyShort" to v.family.short,
                "renderer" to v.renderer,
                "d3" to v.d3,
                "whenToUse" to v.whenToUse,
                "decision" to v.decision,
                "command" to v.command,
                "cmd" to v.cmd,
                "scope" to v.scope.name,
                "keywords" to v.keywords,
            )
        }
        StockOntology.ensureSeeded()
        val ontology = StockOntology.all().map { e ->
            mapOf(
                "id" to e.id, "type" to e.type.name, "name" to e.name, "shortName" to e.shortName,
                "symbol" to e.symbol, "aliases" to e.aliases, "sector" to e.sector,
                "peers" to e.peers, "status" to e.status,
            )
        }
        val catalogObj = mapOf(
            "version" to "0.12.0",
            "counts" to mapOf(
                "commands" to (features.size + chatCmds.size),
                "terminalFeatures" to features.size,
                "visuals" to visuals.size,
                "d3Visuals" to allVisuals.count { it.d3 },
                "chartTypes" to allVisuals.filter { it.d3 }.map { it.renderer }.distinct().size,
                "families" to families.size,
            ),
            "commands" to (chatCmds + features),
            "families" to families,
            "visuals" to visuals,
            "sameSubject" to Terminal.SAME_SUBJECT,
            "sameMarket" to Terminal.SAME_MARKET,
            "aliases" to Commands.ALIASES,
            "ontology" to ontology,
        )
        File(outDir, "catalog.json").writeText(gson.toJson(catalogObj))

        // 2. Real 3-year NSE Market Panel (740 trading days × 97 liquid NSE stocks + 169 NSE indices + sector members)
        val p = PackTesting.panel
        val dates = p.dates.map { it.toString() }
        val stocks = LinkedHashMap<String, Map<String, Any?>>()
        for (i in p.symbols.indices) {
            val sym = p.symbols[i]
            val adj = p.adj[i].map { if (it.isNaN()) null else r2(it.toDouble()) }
            val vol = p.volume[i].map { if (it.isNaN()) 0L else it.toLong() }
            val valCr = p.value[i].map { if (it.isNaN()) 0.0 else r2(it.toDouble() / 1e7) }
            stocks[sym] = mapOf(
                "name" to (PackTesting.names[sym] ?: sym),
                "close" to adj,
                "vol" to vol,
                "valCr" to valCr,
            )
        }
        val indices = LinkedHashMap<String, Any>()
        PackTesting.indexHistory.forEach { (idxName, rows) ->
            val last = rows.last()
            val prev = if (rows.size >= 2) rows[rows.size - 2] else last
            val chg = if (prev.close > 0) r2((last.close / prev.close - 1.0) * 100.0) else 0.0
            val entry = mutableMapOf<String, Any?>(
                "date" to last.date.toString(),
                "close" to r2(last.close),
                "chg" to chg,
                "pe" to last.pe?.let(::r2),
                "pb" to last.pb?.let(::r2),
                "dy" to last.dy?.let(::r2),
            )
            if (rows.size > 10) {
                // Keep 120 sampled points for full index sparklines / sector rotation / breadth
                val step = (rows.size / 150).coerceAtLeast(1)
                val sampled = rows.filterIndexed { k, _ -> k % step == 0 || k == rows.lastIndex }
                entry["dates"] = sampled.map { it.date.toString() }
                entry["series"] = sampled.map { r2(it.close) }
            }
            indices[idxName] = entry
        }
        val panelObj = mapOf(
            "asOf" to dates.last(),
            "days" to dates.size,
            "dates" to dates,
            "stocks" to stocks,
            "names" to PackTesting.names,
            "indices" to indices,
            "sectorMembers" to PackTesting.sectorBook.members,
        )
        File(outDir, "market_panel.json").writeText(gson.toJson(panelObj))

        // 3. Copy all real-data pack cards generated by PackTesting (build/kp-cards/*.json) into web/public/data/packs/
        //    and build a compact index mapping command -> available real-data card files
        val kpCardsDir = File(root, "app/build/kp-cards")
        val cardIndex = LinkedHashMap<String, MutableList<String>>()
        if (kpCardsDir.isDirectory) {
            kpCardsDir.listFiles { f -> f.extension == "json" }?.sortedBy { it.name }?.forEach { f ->
                val text = f.readText()
                if (text.contains("\"card\"")) {
                    File(packsDir, f.name).writeText(text)
                    val base = f.nameWithoutExtension
                    val cmd = base.substringBefore('_').lowercase()
                    cardIndex.getOrPut(cmd) { mutableListOf() } += f.name
                }
            }
        }
        File(outDir, "pack_index.json").writeText(gson.toJson(cardIndex))
        assertTrue("Expected >= 400 commands", features.size >= 400)
        assertTrue("Expected >= 1000 visuals", visuals.size >= 1000)
    }
}
