import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Generate ultra-light krera-style Stage-1 boot bundle (`landing_core.json` ~30 KB raw / ~8 KB Brotli)
// so Landing Page renders Hero, Nifty/Bank & top-6 NSE/BSE candles in <150 ms without fetching 7.6 MB market_panel.json!
const panelPath = path.resolve(webDir, 'public/data/market_panel.json');
const landingCorePath = path.resolve(webDir, 'public/data/landing_core.json');
if (fs.existsSync(panelPath)) {
  const fullPanel = JSON.parse(fs.readFileSync(panelPath, 'utf8'));
  const dates = Array.isArray(fullPanel.dates) ? fullPanel.dates : [];
  const sliceLen = Math.min(260, dates.length);
  const offset = Math.max(0, dates.length - sliceLen);
  const SHOWCASE = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'];
  const stocks = {};
  const names = {};
  for (const sym of SHOWCASE) {
    const st = fullPanel.stocks?.[sym];
    if (!st) continue;
    stocks[sym] = {
      close: (st.close || []).slice(offset).map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : null)),
      vol: (st.vol || []).slice(offset),
    };
    if (fullPanel.names?.[sym]) names[sym] = fullPanel.names[sym];
  }
  const indices = {};
  for (const k of ['Nifty 50', 'Nifty Bank', 'Nifty Midcap 150', 'India VIX']) {
    const idx = fullPanel.indices?.[k];
    if (idx) indices[k] = idx.series ? { ...idx, series: idx.series.slice(offset) } : idx;
  }
  const core = {
    asOf: fullPanel.asOf,
    days: fullPanel.days || dates.length,
    universeCount: fullPanel.universeCount,
    dates: dates.slice(offset),
    indices,
    stocks,
    names,
    _isLandingCore: true,
  };
  fs.writeFileSync(landingCorePath, JSON.stringify(core));
  console.log(
    `Generated Stage-1 landing_core.json (${Math.round(fs.statSync(landingCorePath).size / 1024)} KB) -> web/public/data/landing_core.json`,
  );
}
