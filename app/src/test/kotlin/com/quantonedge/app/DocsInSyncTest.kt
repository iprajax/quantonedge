package com.quantonedge.app

import com.quantonedge.app.ai.Commands
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.Hosts
import com.quantonedge.app.ai.term.Terminal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The README's command list and the hosts named in SECURITY.md are generated from, or checked against, the code, so
 * the docs can't drift from what the app does. Run with KP_UPDATE_DOCS=1 to rewrite the README's generated parts.
 */
class DocsInSyncTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "settings.gradle.kts").exists() }
    private val update = System.getenv("KP_UPDATE_DOCS") == "1"

    private fun commandsSection(): String = buildString {
        val all = ArtifactCatalog.ALL
        append("Every command draws its card from public, no-login data — NSE, BSE, SEBI, AMFI, NSE Indices, World Bank, mfapi.in and the public quote feed — or from your own data on the phone. ")
        append("Commands marked *works offline* never touch the network. Your holdings and watch list are matched on the phone and never sent. ")
        append("Type `/` in the chat to browse, `/artifacts <topic>` to search the ${all.size} visuals, or just ask.\n")
        val chat = Commands.ALL.filter { Terminal.find(it.name) == null }.sortedBy { it.name }
        append("\n**Chat** (${chat.size})\n\n| Command | What you get |\n|---|---|\n")
        chat.forEach { append("| `${it.usage.replace("|", "\\|")}` | ${it.help.replace("|", "\\|")} |\n") }
        Group.entries.forEach { g ->
            val fs = Terminal.FEATURES.filter { it.group == g }.sortedBy { it.id }
            if (fs.isEmpty()) return@forEach
            append("\n**${g.title}** (${fs.size})\n\n| Command | What you get |\n|---|---|\n")
            fs.forEach { f ->
                val help = f.help.replace("|", "\\|") + if (!f.needsWeb) " · works offline" else ""
                append("| `${f.usage.replace("|", "\\|")}` | $help |\n")
            }
        }
    }

    private fun splice(text: String, tag: String, body: String, gap: String = "\n\n"): String {
        val open = "<!-- $tag -->"; val close = "<!-- /$tag -->"
        val a = text.indexOf(open); val b = text.indexOf(close)
        assertTrue("missing the $open … $close markers", a >= 0 && b > a)
        return text.substring(0, a + open.length) + gap + body.trimEnd() + "\n" + text.substring(b)
    }

    private fun esc(t: String) = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#x27;")

    /** The website's searchable command list (docs/index.html), from the same registry. */
    private fun websiteSection(): String = buildString {
        val all = ArtifactCatalog.ALL
        val chat = Commands.ALL.filter { Terminal.find(it.name) == null }.sortedBy { it.name }.map { it.usage to it.help }
        val groups = listOf("Chat" to chat) + Group.entries.map { g ->
            g.title to Terminal.FEATURES.filter { it.group == g }.sortedBy { it.id }.map { it.usage to (it.help + if (!it.needsWeb) " · works offline" else "") }
        }.filter { it.second.isNotEmpty() }
        val n = (Commands.ALL.map { it.name } + Terminal.FEATURES.map { it.id }).distinct().size
        append("    <section id=\"terminal\" class=\"reveal dots-host\">\n      <canvas class=\"dots\" aria-hidden=\"true\"></canvas>\n")
        append("      <h2>📟 A market terminal in the chat — $n commands, ${all.size} visuals</h2>\n")
        append("      <p class=\"sub\">Public, no-login data — NSE, BSE, SEBI, AMFI, NSE Indices, World Bank, mfapi.in and the public quote feed — turned into cards on your phone, ${all.count { it.d3 }} of them D3 charts drawn offline. Web access is opt-in; your holdings and watch list are matched on the phone and never sent. Type <code>/</code> to browse, or ask in plain words.</p>\n")
        append("      <input class=\"field\" id=\"term-q\" placeholder=\"Search $n commands — try “option”, “sip”, “sector”, “gold”\" aria-label=\"Search commands\" style=\"margin:6px 0 14px\">\n")
        append("      <div class=\"term-grid\">")
        groups.forEach { (title, items) ->
            append("<div class=\"card term-group\"><h3>${esc(title)} <small>${items.size}</small></h3><ul>")
            items.forEach { (u, h) -> append("<li data-q=\"${esc("$u $h".lowercase())}\"><code>${esc(u)}</code><span>${esc(h)}</span></li>") }
            append("</ul></div>")
        }
        append("</div>\n")
        append("      <p class=\"tiny\" style=\"text-align:left\">Data can be delayed or wrong; every card names its source. Educational only — no buy, sell or hold calls.</p>\n    </section>")
    }

    @Test fun theWebsiteListsEveryCommandAsTheCodeDefinesIt() {
        val site = File(root, "docs/index.html")
        val want = splice(site.readText(), "terminal", websiteSection(), gap = "\n")
        if (update) site.writeText(want)
        assertEquals("docs/index.html is out of date: run KP_UPDATE_DOCS=1 ./gradlew testDebugUnitTest --tests '*DocsInSyncTest*'", want, site.readText())
    }

    @Test fun theReadmeListsEveryCommandAsTheCodeDefinesIt() {
        val readme = File(root, "README.md")
        val cat = ArtifactCatalog.ALL
        val commands = (Commands.ALL.map { it.name } + Terminal.FEATURES.map { it.id }).distinct().size
        val counts = "**$commands commands · ${cat.size} real-data visuals · ${cat.count { it.d3 }} drawn with D3 · ${cat.filter { it.d3 }.map { it.renderer }.distinct().size} chart types**"
        val want = splice(splice(readme.readText(), "terminal-commands", commandsSection()), "counts", counts)
        if (update) readme.writeText(want)
        assertEquals("README is out of date: run KP_UPDATE_DOCS=1 ./gradlew testDebugUnitTest --tests '*DocsInSyncTest*'", want, readme.readText())
    }

    @Test fun securityMdNamesEveryHostTheAppCanReach() {
        val sec = File(root, "SECURITY.md").readText()
        val hosts = Hosts.ALLOWED + setOf(WebData.SEARCH_HOST, com.quantonedge.app.ai.KiteData.HOST, com.quantonedge.app.ai.ModelSpec.HOST, com.quantonedge.app.ai.data.KnowledgePack.HOST)
        val missing = hosts.filter { "`$it`" !in sec }.sorted()
        assertTrue("SECURITY.md doesn't name: $missing", missing.isEmpty())
    }
}
