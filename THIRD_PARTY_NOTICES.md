# Third-party notices

Khayali Pulao is MIT-licensed ([LICENSE](LICENSE)). It ships or downloads the following, each under its own licence.

## Bundled in the app

| Component | Version | Licence | Use |
|---|---|---|---|
| [D3.js](https://d3js.org) | 7.9.0 | ISC | Draws the charts, offline, from `app/src/main/assets/viz/d3.min.js` |
| [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) | 0.19.1 | Apache-2.0 | Runs the AI model on the phone |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | 2.0.1 | Apache-2.0 | Runs the optional natural offline voice |
| [Gson](https://github.com/google/gson) | 2.14.0 | Apache-2.0 | JSON |
| [kotlinx.coroutines](https://github.com/Kotlin/kotlinx.coroutines) | 1.11.0 | Apache-2.0 | Concurrency |

## Downloaded only when you ask

| Component | Licence | Source |
|---|---|---|
| Gemma 4 E2B (LiteRT-LM build) | See the model card on Hugging Face | `huggingface.co`, pinned file and SHA-256 |
| Kokoro-82M voice | Apache-2.0 | `huggingface.co`, pinned size and SHA-256 |
| Strategy knowledge bank | Rules counted from public screens on screener.in, each credited by link | This project's site |

## Data

Market data is fetched by your phone from its public source each time (NSE, NSE Indices, BSE, SEBI, AMFI, World Bank, mfapi.in, the public quote feed and news outlets' RSS feeds) and is never redistributed by this project. Each source's own terms apply.

Zerodha and Kite are trademarks of Zerodha Broking Ltd., used only to describe compatibility; this project is not affiliated with or endorsed by Zerodha.
