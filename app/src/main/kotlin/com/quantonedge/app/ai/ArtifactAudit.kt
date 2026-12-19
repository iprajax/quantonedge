package com.quantonedge.app.ai

import android.content.Context
import com.google.gson.GsonBuilder
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.VisualCheck
import kotlinx.coroutines.delay
import java.io.File

/**
 * Debug-only proof that the visual catalog is real: runs every catalogued command live on this phone and checks,
 * with the same [VisualCheck] the unit tests use, that each declared visual is in the card with data in it.
 * Writes `files/artifact_audit.json` (pulled over adb) and returns a short scorecard for the chat.
 */
object ArtifactAudit {
    private val gson = GsonBuilder().serializeNulls().create()

    /** The command worked but its source is empty right now (no orders today, no open positions, a closed market): not a broken visual. */
    private fun nothingToDraw(json: String, chartWithoutData: Boolean): Boolean {
        if (chartWithoutData) return true
        val o = runCatching { com.google.gson.JsonParser.parseString(json).asJsonObject }.getOrNull() ?: return false
        val lists = o.entrySet().filter { it.value.isJsonArray }
        return lists.isNotEmpty() && lists.all { it.value.asJsonArray.size() == 0 }
    }

    private fun save(ctx: Context, filter: String, rows: List<Map<String, Any?>>, commands: Int, finished: Boolean) {
        val fams = rows.groupBy { it["family"] as String }.map { (f, r) -> mapOf("family" to f, "total" to r.size, "ok" to r.count { it["ok"] == true }, "d3" to r.count { it["d3"] == true }, "d3_ok" to r.count { it["d3"] == true && it["ok"] == true }, "empty" to r.count { it["empty"] == true }) }
        val report = mapOf("filter" to filter.ifEmpty { "all" }, "at" to System.currentTimeMillis(), "finished" to finished, "total" to rows.size, "ok" to rows.count { it["ok"] == true },
            "d3" to rows.count { it["d3"] == true }, "d3_ok" to rows.count { it["d3"] == true && it["ok"] == true }, "empty" to rows.count { it["empty"] == true }, "commands" to commands, "families" to fams, "rows" to rows)
        runCatching { File(ctx.filesDir, "artifact_audit.json").let { f -> File(f.path + ".part").apply { writeText(gson.toJson(report)) }.renameTo(f) } }
    }

    /** [filter]: "all", a topic ("events", "funds"…), or a command prefix ("div"). */
    suspend fun run(ctx: Context, filter: String, runCmd: suspend (String) -> ToolEvent, drawn: (ToolEvent) -> Map<String, Boolean>, progress: (String) -> Unit): String {
        val want = filter.trim().lowercase()
        val fam = ArtifactCatalog.Family.entries.firstOrNull { want == it.short.lowercase() || want == it.name.lowercase() }
        val specs = ArtifactCatalog.ALL.filter { s ->
            want.isEmpty() || want == "all" || s.family == fam || (fam == null && s.command.removePrefix("/").startsWith(want))
        }
        val byCommand = specs.groupBy { it.command }
        val rows = ArrayList<Map<String, Any?>>(specs.size)
        // an audit cut short (cable, call, screen off) picks up where it stopped
        runCatching {
            val old = com.google.gson.JsonParser.parseString(File(ctx.filesDir, "artifact_audit.json").readText()).asJsonObject
            if (old["finished"]?.asBoolean == false && old["filter"]?.asString == want.ifEmpty { "all" })
                old.getAsJsonArray("rows").forEach { r -> @Suppress("UNCHECKED_CAST") (gson.fromJson(r, Map::class.java) as Map<String, Any?>).let { m -> if (m["command"] in byCommand.keys) rows += m } }
        }
        val already = rows.map { it["command"] }.toSet()
        var done = rows.size
        for ((command, group) in byCommand) {
            if (command in already) continue
            val t0 = System.currentTimeMillis()
            val ev = runCatching { kotlinx.coroutines.withTimeoutOrNull(75_000) { runCmd(command) } ?: ToolEvent("run_command", command, false, """{"error":"timed out after 75 s"}""") }
                .getOrElse { if (it is kotlinx.coroutines.CancellationException && it !is kotlinx.coroutines.TimeoutCancellationException) throw it; ToolEvent("run_command", command, false, """{"error":"${it.javaClass.simpleName}"}""") }
            val ms = System.currentTimeMillis() - t0
            // the real card renderer, asked what it would hand to the chart page for this result
            val charts = if (ev.ok) runCatching { drawn(ev) }.getOrDefault(emptyMap()) else emptyMap()
            for (s in group) {
                val reason = when {
                    !ev.ok -> "error: " + (ToolJson.error(ev.resultJson) ?: "command failed").take(140)
                    !s.d3 -> VisualCheck.missing(ev.resultJson, s.renderer)
                    charts[s.renderer] == true -> null
                    s.renderer in charts -> "${s.renderer} chart has no data"
                    else -> "no ${s.renderer} chart (card draws ${charts.keys.joinToString(",").ifEmpty { "no chart" }})"
                }
                rows += mapOf("num" to s.num, "id" to s.id, "family" to s.family.name, "command" to command, "renderer" to s.renderer, "d3" to s.d3, "ok" to (reason == null), "empty" to (reason != null && ev.ok && nothingToDraw(ev.resultJson, s.renderer in charts)), "reason" to reason, "ms" to ms)
            }
            done += group.size
            progress("Audited $done of ${specs.size} visuals · ${rows.count { it["ok"] == true }} real · last: $command")
            save(ctx, want, rows, byCommand.size, finished = false)       // after every command, so a dropped cable loses nothing
            if (ms > 30) delay(300)          // be polite to the exchanges between live commands
        }
        save(ctx, want, rows, byCommand.size, finished = true)
        val ok = rows.count { it["ok"] == true }
        val d3 = rows.count { it["d3"] == true }
        val d3ok = rows.count { it["d3"] == true && it["ok"] == true }
        return buildString {
            append("### Visual audit · ${want.ifEmpty { "all" }}\n")
            val empty = rows.count { it["empty"] == true }
            append("**$ok of ${rows.size}** declared visuals drew with real data ($d3ok of $d3 D3 charts) across ${byCommand.size} commands.")
            if (empty > 0) append(" $empty had nothing to draw right now (an empty account list or a closed market).")
            append("\n\n")
            rows.filter { it["ok"] != true }.sortedBy { it["empty"] == true }.take(25).forEach { append("- `${it["command"]}` → ${(it["renderer"] as String).removePrefix(ArtifactCatalog.BLOCK)}: ${it["reason"]}\n") }
        }
    }
}
