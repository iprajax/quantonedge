package com.quantonedge.app.ai.term

import com.google.gson.JsonParser
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.Commands
import com.quantonedge.app.ai.Planner
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.packs.PackRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

/** The catalog is derived from what commands declare they draw; these tests keep the declarations honest and well-formed. */
class ArtifactCatalogTest {

    private fun fakeFetch() = object : Fetch {
        override val today: LocalDate = LocalDate.of(2026, 12, 12)
        override val holdings: List<Stock.Holding> = emptyList()
        override suspend fun nse(path: String) = ""
        override suspend fun chart(symbol: String, range: String, interval: String) = ""
        override suspend fun get(url: String) = ""
        override suspend fun search(query: String) = emptyList<WebData.Result>()
        override suspend fun symbol(query: String) = query.uppercase()
    }

    private val vizDir = File("src/main/assets/viz")
    private val vizHtml by lazy { File(vizDir, "viz.html").readText() }
    /** Every D3 chart type the page can draw: the built-ins in viz.html plus one or more per r_*.js plug-in. */
    private val d3Types: Set<String> by lazy {
        val core = Regex("""(?m)^  ([a-z_]+)\((?:d|rows)(?:, h)?\) \{""").findAll(vizHtml).map { it.groupValues[1] }.toSet()
        val plugins = vizDir.listFiles { f -> f.name.startsWith("r_") && f.name.endsWith(".js") }.orEmpty()
            .flatMap { f -> Regex("""\bR\.(\w+)\s*=\s*function""").findAll(f.readText()).map { it.groupValues[1] }.toList() }
        core + plugins
    }

    @Test fun catalogIsBuiltOnlyFromDeclaredVisuals() {
        val all = ArtifactCatalog.ALL
        assertEquals(all.size, Terminal.FEATURES.sumOf { it.visuals.size } + CoreVisuals.ALL.size)
        assertEquals("artifact ids must be unique", all.size, all.map { it.id }.toSet().size)
        assertEquals((1..all.size).toList(), all.map { it.num })
        val commands = (Terminal.FEATURES.map { it.id } + Commands.ALL.map { it.name.removePrefix("/") }).toSet()
        for (s in all) {
            val what = "#${s.num} ${s.id}"
            if (s.d3) assertTrue("$what: no D3 chart type '${s.renderer}' in assets/viz (declare native blocks as block:table etc.)", s.renderer in d3Types)
            else assertTrue("$what: unknown native block ${s.renderer}", s.renderer.removePrefix(ArtifactCatalog.BLOCK) in ArtifactCatalog.NATIVE_BLOCKS)
            assertTrue("$what: command ${s.command} is not registered", s.command.removePrefix("/").substringBefore(' ').lowercase() in commands)
            assertTrue("$what: name must be 6..60 chars", s.name.length in 6..60)
            assertTrue("$what: whenToUse must say when (16..140 chars)", s.whenToUse.length in 16..140)
            assertTrue("$what: decision must say what it helps decide (12..120 chars)", s.decision.length in 12..120)
        }
    }

    /** A cheap static guard: the file that defines a command must contain the call that emits each visual it declares. */
    @Test fun declaredVisualsAreEmittedByTheirSource() {
        val files = File("src/main/kotlin/com/quantonedge/app/ai/term").walkTopDown().filter { it.extension == "kt" }.map { it.name to it.readText() }.toList()
        /** "FolioCore.kt" and "FolioLocalFeatures.kt" are one unit: helpers a command calls may live in a sibling file. */
        fun unit(name: String) = Regex("^[A-Z][a-z0-9]+").find(name)?.value ?: name
        for (f in Terminal.FEATURES) {
            if (f.visuals.isEmpty()) continue
            val units = files.filter { it.second.contains("\"${f.id}\"") }.map { unit(it.first) }.toSet()
            assertTrue("/${f.id}: source not found", units.isNotEmpty())
            val mine = files.filter { unit(it.first) in units }.map { it.second }
            for (v in f.visuals) {
                val call = if (v.renderer.startsWith(ArtifactCatalog.BLOCK)) ".${v.renderer.removePrefix(ArtifactCatalog.BLOCK)}(" else "\"${v.renderer}\""
                assertTrue("/${f.id} declares ${v.renderer} but the files that define it never emit $call", mine.any { it.contains(call) })
            }
        }
    }

    @Test fun visualCheckTellsRealFromMissingAndEmpty() {
        val card = Card("k").headline("h")
            .viz("quadrant", 200, mapOf("points" to listOf(mapOf("x" to 1, "y" to 2))))
            .viz("fan", 200, mapOf("paths" to emptyList<Any>()))
            .table("t", listOf("a", "b"), listOf(Card.TableRow(listOf("x", "y"))))
            .json("s")
        assertNull(VisualCheck.missing(card, "quadrant"))
        assertNull(VisualCheck.missing(card, "block:table"))
        assertEquals("fan chart has no data", VisualCheck.missing(card, "fan"))
        assertTrue(VisualCheck.missing(card, "sankey")!!.startsWith("no sankey chart"))
        assertTrue(VisualCheck.missing(card, "block:verdict")!!.startsWith("no verdict block"))
        assertTrue(VisualCheck.missing(Card.error("No data"), "quadrant")!!.startsWith("error:"))
    }

    @Test fun packsFollowTheDeskRules() {
        val core = Terminal.CORE.map { it.id }.toSet()
        val builtIn = Commands.ALL.map { it.name.removePrefix("/") }.toSet()
        for (p in PackRegistry.PACKS) {
            assertTrue("${p.name}: a pack needs a name and features", p.name.isNotBlank() && p.features.isNotEmpty())
            for (h in p.hosts) assertTrue("${p.name}: '$h' must be a bare host name", Regex("""[a-z0-9-]+(\.[a-z0-9-]+)+""").matches(h))
            for (f in p.features) {
                assertFalse("/${f.id} (${p.name}) clashes with a core feature", f.id in core)
                assertFalse("/${f.id} (${p.name}) clashes with a built-in command", f.id in builtIn)
                assertFalse("/${f.id} (${p.name}) clashes with an alias of /${Commands.ALIASES[f.id]}", f.id in Commands.ALIASES)
                assertTrue("/${f.id} (${p.name}) must declare the visuals it draws", f.visuals.isNotEmpty())
                assertTrue("/${f.id} (${p.name}) must say how it is made (method)", f.method.length >= 20)
            }
        }
    }

    @Test fun routerOnlyReturnsCatalogued() {
        for (q in listOf("compare Infosys vs TCS long term", "dcf intrinsic fair value", "option chain oi", "fii dii positioning", "acquisition merger stake sale")) {
            val hits = ArtifactCatalog.recommend(q)
            assertTrue(hits.all { it in ArtifactCatalog.ALL })
        }
        ArtifactCatalog.Family.entries.firstOrNull { f -> ArtifactCatalog.ALL.any { it.family == f } }?.let { fam ->
            assertTrue(ArtifactCatalog.recommend(fam.short).all { it.family == fam })
        }
    }

    @Test fun exploreOffersChartsThatFitTheSubjectAndRotates() {
        val stock = ArtifactCatalog.ALL.filter { it.d3 && it.scope == ArtifactCatalog.Scope.STOCK }
        assertTrue("the catalog has stock-level charts", stock.isNotEmpty())
        val first = ArtifactCatalog.explore(ArtifactCatalog.Scope.STOCK, "TCS", emptySet(), 0, 2)
        assertTrue(first.isNotEmpty() && first.all { it.startsWith("/") && it.split(' ')[1] == "TCS" })
        assertTrue("no family twice", first.map { c -> stock.first { it.cmd == c.removePrefix("/").substringBefore(' ') }.family }.let { it.size == it.toSet().size })
        val seen = first.map { it.removePrefix("/").substringBefore(' ') }.toSet()
        assertTrue(ArtifactCatalog.explore(ArtifactCatalog.Scope.STOCK, "TCS", seen, 0, 2).none { it.removePrefix("/").substringBefore(' ') in seen })
        assertTrue(ArtifactCatalog.explore(ArtifactCatalog.Scope.MARKET, "", emptySet(), 3, 2).all { !it.contains(' ') })
        assertTrue(ArtifactCatalog.explore(ArtifactCatalog.Scope.MARKET, "", emptySet(), 0, 2) { it.family != ArtifactCatalog.Family.PORTFOLIO }.none { it == "/holdings" })
        assertEquals(ArtifactCatalog.Scope.OTHER, ArtifactCatalog.ALL.first { it.cmd == "grow" }.scope)
    }

    @Test fun artifactsCommandAndPlanWrapUpEmitDecisionBlocks() = runBlocking {
        val home = JsonParser.parseString(ArtifactCatalogFeature.run("", fakeFetch())).asJsonObject
        assertNull(home.get("error"))
        assertTrue(home["summary"].asString.contains("${ArtifactCatalog.ALL.size} real-data visuals"))

        val plan = Planner.plan("Compare Infosys vs TCS for a long-term investor")
        assertNotNull(plan)
        val done = listOf(Planner.Done(plan!!.steps[0], "/deepcompare INFY TCS", "TCS leads 4-2 on lower volatility and shallower drawdown.", null))
        val wrapCardJson = Planner.wrapUpCard(plan, done, listOf("""{"tally":"TCS leads 4–2"}"""), listOf("/dcf INFY"))
        val wrapBlocks = JsonParser.parseString(wrapCardJson).asJsonObject.getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject["type"].asString }
        assertTrue("Expected verdict block in wrapUpCard", "verdict" in wrapBlocks)
        assertTrue("Expected table block in wrapUpCard", "table" in wrapBlocks)
        assertTrue(wrapCardJson.contains("TCS leads 4–2"))
    }
}
