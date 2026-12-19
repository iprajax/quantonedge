package com.quantonedge.app

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * MainActivity is the launcher, so any installed app can start it. A request that runs a command, opens a chat or
 * turns on the microphone must come from the app itself (or adb on a debug build), never from another app.
 */
class LaunchRequestsTest {
    private val src = File("src/main/kotlin/com/quantonedge/app/MainActivity.kt").readText()

    @Test fun commandsChatsAndVoiceAreOpenedOnlyForTheAppsOwnRequests() {
        assertTrue(src.contains("val trusted = BuildConfig.DEBUG || isOwnRequest(intent)"))
        listOf("EXTRA_CHAT_ID", "EXTRA_PROMPT", "EXTRA_VOICE").forEach { x ->
            val reads = Regex("""get\w+Extra\($x\b""").findAll(src).map { m -> src.substring(src.lastIndexOf('\n', m.range.first) + 1, m.range.first) }.toList()
            assertTrue("$x is read", reads.isNotEmpty())
            reads.forEach { line -> assertTrue("$x is read without the trust check: $line", line.contains("trusted")) }
        }
    }

    @Test fun debugOnlyRequestsStayDebugOnly() {
        listOf("EXTRA_EVAL_200", "EXTRA_EVAL_COUNT", "EXTRA_EVAL_WEB", "EXTRA_AUDIT").forEach { x ->
            Regex("""get\w+Extra\($x\b""").findAll(src).forEach { m ->
                val line = src.substring(src.lastIndexOf('\n', m.range.first) + 1, m.range.first)
                assertTrue("$x is read outside a debug build: $line", line.contains("BuildConfig.DEBUG"))
            }
        }
    }

    @Test fun theAppMarksItsOwnRequests() {
        val senders = File("src/main/kotlin").walk().filter { it.extension == "kt" && it.name != "MainActivity.kt" }
            .filter { f -> f.readText().let { it.contains("MainActivity.EXTRA_PROMPT") || it.contains("MainActivity.EXTRA_CHAT_ID") || it.contains("MainActivity.EXTRA_VOICE") } }
            .filter { it.name != "ChatActivity.kt" }.toList()
        senders.forEach { f -> assertTrue("${f.name} sends a launch request without MainActivity.own(…)", f.readText().contains("MainActivity.own(")) }
    }
}
