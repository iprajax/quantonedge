# Caching in front of the bucket

The browser app is static files in a Google Cloud Storage bucket, served at `prajax.com/quantonedge/` through Cloudflare. This page describes what the app and the uploader do to keep downloads small, and the Cloudflare rules that fit them. The Cloudflare settings live in the Cloudflare dashboard, not in this repository.

## What the app does

- **Two stages.** The landing page needs one data file, `landing_core.json` (about 40 KB, 13 KB with Brotli). The price panel (about 8 MB, 3 MB with Brotli), the catalogue, the feeds and the stock directory load when a visitor opens the chat or the gallery, or scrolls to a part that needs them.
- **A small check first.** `data_version.json` is under 1 KB. The app reads it before anything else and downloads the large files only when it names newer ones.
- **Kept in the browser.** `src/core/dataCache.ts` stores the data files in the browser's cache, keyed by their date. A returning visitor downloads them again only when the site has newer files.
- **Code on demand.** Dialogs, the command engine, the detectors and the AI runtime are separate files with a hash in their names, loaded when they are first used.
- **Large programs from elsewhere.** The WebAssembly files of the model runtimes come from jsDelivr (unpkg in reserve), and models from Hugging Face, never from the bucket.

## What the uploader sets

`scripts/publish-gcs.mjs` stores text files Brotli-compressed, because the bucket serves what it stores and never compresses by itself. It sets these headers:

| Files | `Cache-Control` |
|---|---|
| `assets/*` with a hash in the name | `public,max-age=31536000,immutable` |
| `index.html`, the manifest, `landing_core.json`, `data_version.json` | `no-cache`: kept, but rechecked on every use |
| Other data, chart plug-ins and other text | `public,max-age=14400,s-maxage=86400,stale-while-revalidate=86400`: four hours in the browser, a day at Cloudflare |
| Images and fonts without a hash | `public,max-age=604800` |

Pages and the two files that name the newest data are uploaded last, once everything they point to is there. `node scripts/publish-gcs.mjs dist --bucket <bucket> --path /quantonedge` prints the plan with the size of each group and uploads nothing.

The app adds the date of the data to the address of each large file (`?v=…`), so a copy of an older day at Cloudflare is not served for a newer one. Chart files carry a short fingerprint of their contents in the same way, so a new version of the site never draws with an old chart file.

## Cloudflare settings that fit

| Setting | Value | Why |
|---|---|---|
| Caching → Tiered Cache → Smart Tiered Caching | On | Cloudflare's locations fetch through one of them, so the bucket answers fewer requests |
| Cache rule for `/quantonedge/assets/` | Eligible for cache, origin headers respected | The names change with the content |
| Cache rule for `/quantonedge/data/` and `/quantonedge/viz/` | Eligible for cache, origin headers respected | Cloudflare does not cache JSON or HTML unless a rule says so |
| `index.html`, `landing_core.json`, `data_version.json` | No longer edge or browser time than the origin gives | Otherwise visitors see an old page or an old date |

Two cautions:

- An edge time that overrides the origin's for all of `/data/` would also hold `landing_core.json` and `data_version.json`, and the site would then show the previous refresh.
- Multi-threaded WebAssembly needs the headers `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`. The second can stop ads and other outside content from loading. The app works without both, on one thread.

What the bucket really sends is shown by its own metrics in Google Cloud (sent bytes), and the share answered by Cloudflare under Caching → Overview.
