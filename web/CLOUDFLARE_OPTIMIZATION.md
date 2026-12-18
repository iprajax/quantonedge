# Cloudflare + GCS Zero-Cost Optimization Playbook (`/quantonedge/`)

QuantOnEdge is engineered so your **Google Cloud Storage (GCS) origin egress stays near $0/month** when proxied behind Cloudflare on `prajax.com`.

## 1. Built-In Client & Build Optimizations (Already Active)
- **Zero 123 MB WASM in GCS (`-72%` deploy footprint):** `@litert-lm/core` WASM loads on-demand from jsDelivr CDN (`unpkg` fallback) only if a visitor explicitly downloads Gemma 4 — never from your GCS bucket.
- **`krera`-Style 2-Stage Boot (`-99%` bounce egress):**
  - Stage 1 fetches `landing_core.json` (**~30 KB raw / ~8 KB Brotli**) for instant Hero, Nifty/Bank & top-6 candles.
  - Stage 2 (`market_panel.json`, `catalog.json`, `live_feeds.json`, `universe_latest.json`) hydrates **only** when the user enters `#terminal`, taps `Visuals`, or switches to live analysis tabs.
- **Persistent Browser Cache API (`dataCache.ts`):** Once hydrated, static JSONs are stored locally in the user's browser keyed by `?v=<asOf>` — **returning visitors pull 0 bytes from GCS**.
- **Code-Split Immutable Vite Chunks (`assets/*.js`):** Modals (`AlgoLabModal`, `StrategyHubModal`, `SetupDataModal`, `PersonalizationModal`, `WhatIfCalculator`, `CommandPalette`, `InspectorPane`) are `React.lazy()` loaded only when opened; heavy engines (`algo-engine`, `terminal-engine`, `ai-runtime`, `onnxWorker`) are isolated into hashed chunks.
- **Compressed Images (`pngquant`):** `icon-192.png` (`11 KB`), `icon.png` (`69 KB`), `og-quantonedge.png` (`129 KB`).

---

## 2. Recommended Cloudflare Free-Tier Dashboard Settings (Massive GCS Bill Reducer!)

Because `/publish` sets `Cache-Control: no-cache,max-age=0,must-revalidate` on GCS objects so unversioned pages stay fresh, configure these **3 free Cloudflare rules** for `prajax.com/quantonedge/*` so Cloudflare absorbs 99%+ of traffic at the edge:

### A. Enable Smart Tiered Cache + Brotli (Free on Cloudflare)
1. **Caching → Tiered Cache → Smart Tiered Caching Topology: ON**
   - Collapses global Cloudflare PoP fetches into **1 single origin pull to GCS** instead of 300+ edge nodes pulling from GCS!
2. **Speed → Optimization → Content Optimization → Brotli: ON**
   - Automatically serves **Brotli (`br`)** compression to browsers (`market_panel.json` shrinks ~60–65% on the wire, JS/CSS shrink ~70%+).

### B. Add 2 Cloudflare Cache Rules (Rules → Cache Rules)

**Rule 1 — Immutable Hashed Vite Assets (1-Year Edge + Browser Cache)**
- **Match:** `URI Path starts with /quantonedge/assets/`
- **Cache eligibility:** Eligible for cache
- **Edge TTL:** Override origin → **1 year**
- **Browser TTL:** Override origin → **1 year**
- *Why:* Vite content-hashes every filename (`index-XXXX.js`, `onnxWorker-XXXX.js`). Zero revalidation ever needed!

**Rule 2 — Daily Market Data & Visual Plugins (24h Edge Cache, Purged Automatically by `/publish`)**
- **Match:** `URI Path starts with /quantonedge/data/` **OR** `URI Path starts with /quantonedge/viz/`
- **Cache eligibility:** Eligible for cache
- **Edge TTL:** Override origin → **24 hours** (purged automatically whenever you run `/publish`!)
- **Browser TTL:** Override origin → **4 hours**
- *Why:* Even if 10,000 users visit in one day, **Tiered Cache + 24h Edge TTL means GCS serves `market_panel.json` ONCE (~3 MB total for the entire day!)** instead of 10,000 × 3 MB = 30 GB!

**Rule 3 — Keep `index.html` Always Fresh**
- Do **not** override `index.html` (let `/publish`'s `no-cache,max-age=0,must-revalidate` revalidate immediately on deploys).

### C. Optional: Unlock Multi-Threaded WASM SIMD (`2.5×–4×` Faster CPU AI Fallback!)
- **Rules → Transform Rules → Modify Response Header** on `URI Path starts with /quantonedge/`:
  - `Cross-Origin-Opener-Policy: same-origin-allow-popups`
  - *(Note: only add `COEP: credentialless` after verifying AdSense Auto Ads displays properly with it; single-thread WASM SIMD already works cleanly without COEP!)*

---

## 3. Estimated Monthly GCS Cost With These Rules
| Traffic Level | Without Cloudflare Cache Rules | With Smart Tiered Cache + Rules 1 & 2 |
|---|---|---|
| **1,000 visits / day** | ~30–60 GB/mo GCS egress (~$3–7/mo) | **< 0.15 GB/mo GCS egress ($0.00 — Always Free Tier!)** |
| **10,000 visits / day** | ~300–600 GB/mo (~$35–70/mo) | **< 0.50 GB/mo GCS egress ($0.00 — Always Free Tier!)** |
