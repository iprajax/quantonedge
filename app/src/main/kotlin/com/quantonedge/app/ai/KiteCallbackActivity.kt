package com.quantonedge.app.ai

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Receives quantonedge://kite/callback?code&state from the OAuth page and finishes the Kite login. */
class KiteCallbackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uri = intent?.data?.takeIf { it.isHierarchical }     // an opaque URI (mailto:x) would throw on getQueryParameter
        val kite = KiteMcpClient.get(this)
        CoroutineScope(Dispatchers.Main).launch {
            kite.complete(uri?.getQueryParameter("code"), uri?.getQueryParameter("state"),
                uri?.getQueryParameter("error_description") ?: uri?.getQueryParameter("error"))
        }
        startActivity(Intent(this, com.quantonedge.app.MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}
