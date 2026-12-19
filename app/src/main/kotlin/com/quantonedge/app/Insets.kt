package com.quantonedge.app

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController

/** System-bar and keyboard padding that also works on Android 9 and 10 (the typed insets API is 30+). */
object Insets {
    /** Applies the active Dark / Light / System palette and matching system bar icons across every screen. */
    @Suppress("DEPRECATION")
    fun style(a: Activity) {
        Pal.apply(a)
        a.window.decorView.setBackgroundColor(Pal.BG)
        if (Build.VERSION.SDK_INT >= 30) {
            val lightFlags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            a.window.insetsController?.setSystemBarsAppearance(if (Pal.isLight) lightFlags else 0, lightFlags)
        }
        if (Build.VERSION.SDK_INT < 35) {
            a.window.statusBarColor = Pal.BG
            a.window.navigationBarColor = Pal.BG
        }
    }

    /** Edge-to-edge transparent system bars so full-bleed ambient gradients flow behind status & nav bars. */
    @Suppress("DEPRECATION")
    fun edgeToEdge(a: Activity) {
        style(a)
        if (Build.VERSION.SDK_INT >= 30) {
            a.window.setDecorFitsSystemWindows(false)
        }
        if (Build.VERSION.SDK_INT < 35) {
            a.window.statusBarColor = android.graphics.Color.TRANSPARENT
            a.window.navigationBarColor = android.graphics.Color.TRANSPARENT
        }
    }

    /**
     * Pads a root view on all four sides so content clears the status bar, the navigation bar
     * (which sits on the side in landscape), display cut-outs and the keyboard.
     */
    @Suppress("DEPRECATION")
    fun pad(v: View, insets: WindowInsets) {
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            val ime = insets.getInsets(WindowInsets.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
        } else v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
    }
}
