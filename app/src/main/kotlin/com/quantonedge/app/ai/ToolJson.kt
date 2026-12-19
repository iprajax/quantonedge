package com.quantonedge.app.ai

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * What a tool returns goes two ways: the full JSON draws the card, and a COMPACT copy goes back
 * to the model. A small on-device model has a small context, so chart points, links and long
 * lists are left out of its copy — the card already shows them.
 */
object ToolJson {
    private val DROP = setOf("points", "url", "token", "exchange", "instructions_for_ui", "day_change_percent", "today")
    private val PRIORITY = listOf("error", "summary", "title", "symbol", "name", "price", "ltp", "change", "as_of", "from", "to", "count", "actions")
    const val MAX_ROWS = 10
    /** Hard total cap on the JSON returned to the 4096-token on-device model. */
    const val MAX_CHARS = 2000

    fun compact(json: String, maxRows: Int = MAX_ROWS, maxChars: Int = MAX_CHARS): String {
        val el = runCatching { JsonParser.parseString(json) }.getOrNull() ?: return json.take(maxChars.coerceAtMost(1500))
        val first = shrink(el, maxRows, 400).toString()
        if (first.length <= maxChars) return first
        val medium = shrink(el, minOf(maxRows, 5), 220).toString()
        if (medium.length <= maxChars) return medium
        val tight = shrink(el, minOf(maxRows, 3), 140)
        val tightStr = tight.toString()
        if (tightStr.length <= maxChars) return tightStr
        if (!tight.isJsonObject) return tightStr.take(maxChars)
        return budgetObject(tight.asJsonObject, maxChars)
    }

    private fun shrink(e: JsonElement, maxRows: Int, maxStr: Int): JsonElement = when {
        e.isJsonObject -> JsonObject().also { o ->
            for ((k, v) in e.asJsonObject.entrySet()) {
                if (k in DROP) continue
                if (v.isJsonArray && v.asJsonArray.size() > maxRows) o.addProperty("${k}_shown", "$maxRows of ${v.asJsonArray.size()}")
                o.add(k, shrink(v, maxRows, maxStr))
            }
        }
        e.isJsonArray -> JsonArray().also { a -> e.asJsonArray.take(maxRows).forEach { a.add(shrink(it, maxRows, maxStr)) } }
        e.isJsonPrimitive && e.asJsonPrimitive.isString && e.asString.length > maxStr -> com.google.gson.JsonPrimitive(e.asString.take(maxStr))
        else -> e
    }

    /** Preserves error/summary and top-level scalars within [maxChars] when a nested payload is still oversized. */
    private fun budgetObject(src: JsonObject, maxChars: Int): String {
        val out = JsonObject()
        val ordered = PRIORITY.filter { src.has(it) } + src.keySet().filter { it !in PRIORITY }
        var truncated = false
        for (k in ordered) {
            val v = src[k]
            out.add(k, v)
            if (out.toString().length > maxChars) {
                out.remove(k)
                if ((k == "summary" || k == "error") && v.isJsonPrimitive && v.asJsonPrimitive.isString) {
                    val room = (maxChars - out.toString().length - k.length - 20).coerceAtLeast(40)
                    out.addProperty(k, v.asString.take(room))
                } else {
                    truncated = true
                }
            }
        }
        if (truncated && out.toString().length + 20 <= maxChars) out.addProperty("truncated", true)
        return out.toString()
    }

    /** A terminal result without its drawing instructions — the model needs the summary, not the chart data. */
    fun withoutCard(json: String): String = runCatching { JsonParser.parseString(json).asJsonObject.apply { remove("card"); remove("pills") }.toString() }.getOrDefault(json)

    fun summary(json: String): String? = runCatching { JsonParser.parseString(json).asJsonObject["summary"]?.asString }.getOrNull()
    /** Commands that fix an error ("/data 3y", "/learn momentum"), if the tool offered any. */
    fun actions(json: String): List<String> = runCatching { JsonParser.parseString(json).asJsonObject.getAsJsonArray("actions")?.map { it.asString } }.getOrNull().orEmpty()
    fun error(json: String): String? = runCatching { JsonParser.parseString(json).asJsonObject["error"]?.asString }.getOrNull()
    fun ok(json: String) = error(json) == null
}
