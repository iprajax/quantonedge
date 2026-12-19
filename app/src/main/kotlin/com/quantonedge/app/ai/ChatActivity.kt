package com.quantonedge.app.ai

import com.quantonedge.app.MainActivity

/** Backwards-compatible entry point for callers targeting ChatActivity; shares the unified Gemini chat UI. */
class ChatActivity : MainActivity() {
    companion object {
        const val EXTRA_DEMO = MainActivity.EXTRA_DEMO
        const val EXTRA_PROMPT = MainActivity.EXTRA_PROMPT
        const val EXTRA_CHAT_ID = MainActivity.EXTRA_CHAT_ID
        const val EXTRA_VOICE = MainActivity.EXTRA_VOICE
    }
}
