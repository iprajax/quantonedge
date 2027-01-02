import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const srcViz = path.resolve(webDir, '../app/src/main/assets/viz');
const dstViz = path.resolve(webDir, 'public/viz');

if (!fs.existsSync(srcViz)) {
  console.error('Missing single-source D3 viz directory:', srcViz);
  process.exit(1);
}
fs.rmSync(dstViz, { recursive: true, force: true });
fs.mkdirSync(dstViz, { recursive: true });

// Places where the website's palette or its narrow screens need another line than the app. White numbers vanish on this palette's pale
// and lime cells, so each number takes the colour that reads on its own cell. The build stops when the app's line is no longer there.
const WEB_EDITS = {
  // A scale that starts at zero counts something, so its top carries no plus sign.
  'r_scatter.js': ['c.r === c.c ? C.dim : "#fff"', 'c.r === c.c ? C.dim : inkOn(colour(c.v))', '.text((hi > 0 ? "+" : "") + f(hi))', '.text((lo < 0 && hi > 0 ? "+" : "") + f(hi))',
    // The name of a level line stands where the fewest bubbles are, and the names of bubbles keep clear of it.
    '.attr("x", v ? Math.min(p + 4, W() - M.r - r.label.length * 5.6) : W() - M.r - 2).attr("y", v ? top + 2 : p - 4).attr("text-anchor", v ? "start" : "end").text(r.label); });',
    '.attr("x", v ? Math.min(p + 4, W() - M.r - r.label.length * 5.6) : clear(r, p)[0]).attr("y", v ? top + 2 : clear(r, p)[1]).attr("text-anchor", "start").text(r.label); });',
    '  refs.forEach(r => { const v = r.axis === "x", p = v ? x(r.value) : y(r.value);',
    '  const taken = [], clear = (r, p) => { const w = r.label.length * 6.2, [far, near] = [W() - M.r - 2 - w, M.l + 4], over = ([a, b]) => pts.filter(q => x(q.x) > a - 10 && x(q.x) < a + w + 10 && y(q.y) > b - 19 && y(q.y) < b + 9).length, spot = d3.least([[far, p - 4], [near, p - 4], [far, p + 12], [near, p + 12]], over); taken.push([spot[0] - 2, spot[1] - 11, spot[0] + w + 2, spot[1] + 3, null]); return spot; };\n  refs.forEach(r => { const v = r.axis === "x", p = v ? x(r.value) : y(r.value);',
    'y(p.y) + r, p]; }), hit =', 'y(p.y) + r, p]; }).concat(taken), hit ='],
  'r_corrgrid.js': ['.style("fill", "#fff")', '.style("fill", c => inkOn(colour(c.v || 0)))'],
  // The second pair leaves room for the words at both ends of its colour scale.
  'r_matrix.js': ['.style("fill", "#fff")', '.style("fill", c => inkOn(colour(c.v || 0)))', 'W() - 150', 'W() - 170'],
  'r_icicle.js': ['.style("fill", "#fff")', '.style("fill", n => inkOn(colour(n.depth === 1 ? n.change : +n.data.change)))'],
  'r_quilt.js': ['const tc = neg ? C.text : "#fff";', 'const tc = neg ? C.text : inkOn(col(c.k), 0.92);'],
  'r_surface.js': ['c => strength(c.v, c.j) >= .5 ? "#fff" : C.text', 'c => inkOn(hue(c.v, c.k), .07 + .93 * strength(c.v, c.j))'],
  'r_weekstrip.js': ['dark ? "#FFFFFF"', 'dark ? inkOn(lead.k.col, op(v.total) * fade)'],
  'r_calheat.js': ['strength(c) > .55 ? "#fff"', 'strength(c) > .55 ? inkOn(hue, .25 + .75 * strength(c))'],
  'r_monthgrid.js': ['dark(x) ? "#fff"', 'dark(x) ? inkOn(C.blue, shade(x.v.n))'],
  'r_bubbles.js': ['.style("fill", "#fff")', '.style("fill", n => inkOn(fill(n), .88))'],
  // Whole numbers of stories are not "1.0".
  'r_sankey.js': ['v.toFixed(v < 10 ? 1 : 0)', '(Number.isInteger(v) ? String(v) : v.toFixed(v < 10 ? 1 : 0))'],
  'r_flowriver.js': ['.style("fill", "#fff")', '.style("fill", p => inkOn(col(p), .82))'],
  'r_ladder.js': ['"9px").attr("fill", C.text)', '"9px").attr("fill", inkOn(sd === "left" ? cL : cR))'],
  // On a phone every second mark of a crowded scale is left out, so its labels do not run together.
  'r_dotplot.js': ['ticks = x.ticks(w < 400 ? 4 : 5);', 'ticks = x.ticks(w < 400 ? 4 : 5); while (ticks.length > 3 && x(ticks[1]) - x(ticks[0]) < 36) ticks = ticks.filter(t => Math.round(t / (ticks[1] - ticks[0])) % 2 === 0);'],
  // This palette's "blue" is nearly the colour of the price line, so a second line in blue takes the theme's sky blue (.kp-mode-online).
  // A line with `gaps` stops where it has no value, where others run straight on to the next one: Supertrend changes sides there.
  'r_overlay.js': [
    'const col = k => C[k] || k || C.blue;', 'const col = k => k === "blue" ? (document.body.classList.contains("light") ? "#0284C7" : "#5CC8FF") : C[k] || k || C.blue;',
    'c: col(l.color), v: l.v || [] }))', 'c: col(l.color), v: l.v || [], gaps: l.gaps }))',
    'datum(pts.filter(p => l.v[p.i] != null))', 'datum(l.gaps ? pts : pts.filter(p => l.v[p.i] != null))',
    'd3.line().x(p => x(p.t)).y(p => y(l.v[p.i]))', 'd3.line().defined(p => l.v[p.i] != null).x(p => x(p.t)).y(p => y(l.v[p.i]))',
  ],
  // The label under the lowest spoke sits one pixel past the edge of the chart, so the circle is drawn 10 px smaller.
  'r_duel.js': ['(h - topPad) / 2 - 36', '(h - topPad) / 2 - 46'],
  // The low and the high are written inside the bar only when both fit there without touching.
  'r_football.js': ['if (bw > 48)', 'if (bw > 14 + 5.6 * (fmt(+r.low) + fmt(+r.high)).length)'],
  // A name that is too long for its tile is written smaller, and only then cut, with a mark that it was. Fewer than four letters say nothing.
  'r_treemap.js': [
    // Tiles wider than they are tall have room for a name on one line.
    'd3.treemap().size([W(), h - lh]).paddingInner(2).round(true)(root);',
    'const wide = 1.7; d3.treemap().size([W() / wide, h - lh]).paddingInner(1.5)(root); root.each(n => { n.x0 = Math.round(n.x0 * wide); n.x1 = Math.round(n.x1 * wide); n.y0 = Math.round(n.y0); n.y1 = Math.round(n.y1); });',
    '.text(n => { const w = n.x1 - n.x0, hh = n.y1 - n.y0, t = (n.data.mine ? "★" : "") + n.data.label; return hh > 17 && w > 30 ? t.slice(0, Math.max(2, Math.floor((w - 8) / 6.4))) : ""; });',
    '.each(function (n) { const el = d3.select(this), w = n.x1 - n.x0 - 9, t = (n.data.mine ? "★" : "") + n.data.label, long = (text, px) => el.style("font-size", px + "px").text(text).node().getComputedTextLength() > w; if (n.y1 - n.y0 <= 17) return; let px = 10.5; while (px > 8 && long(t, px)) px -= 0.5; if (!long(t, px)) return; let k = t.length - 1; while (k > 3 && long(t.slice(0, k) + "…", px)) k--; if (k < 4 + (n.data.mine ? 1 : 0)) el.text(""); });',
  ],
};

let count = 0;
for (const entry of fs.readdirSync(srcViz, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const srcFile = path.join(srcViz, entry.name);
  const dstFile = path.join(dstViz, entry.name);
  if (entry.name === 'viz.html') {
    let html = fs.readFileSync(srcFile, 'utf8');
    // Replace Android custom-scheme ticker redirect with clean parent postMessage bridge (with exact click coords!)
    html = html.replace(
      'location.href = "kp://ticker/" + encodeURIComponent(t);',
      'try { parent.postMessage({ __kpTicker: t, x: e.clientX, y: e.clientY }, "*"); } catch (err) {}',
    );

    // The calendar counts events a day: with one or two on the busiest day the axis read 0, 1, 1, 2, 2.
    html = html.replace('d3.axisLeft(y).ticks(3).tickFormat(d3.format("d"))', 'd3.axisLeft(y).tickValues(y.ticks(3).filter(Number.isInteger)).tickFormat(d3.format("d"))');

    // The build stops when one of these lines is no longer in the app's file.
    for (const [from, to] of [
      // A share or a count is not a change: "56%", not "+56.0%".
      ['.text(it => (it.value > 0 ? "+" : "") + it.value.toFixed(1) + "%");', '.text(it => (it.value > 0 && d.signed !== false ? "+" : "") + it.value.toFixed(d.digits == null ? 1 : d.digits) + "%");'],
      // TODAY near the left end was printed over the name of the axis, which then moves to the right end.
      ['.attr("x", 2).attr("y", 9).text("Timeline · month and year");', '.attr("x", x(today) < W() / 2 ? W() - 2 : 2).attr("y", 9).attr("text-anchor", x(today) < W() / 2 ? "end" : "start").text("Timeline · month and year");'],
      // Kinds that did not fit on one line were left out of the key. They go on a second one.
      ['const top = 30, x = d3.scaleBand().domain(days)', 'const named = kinds.map(k => `${k} ${d3.sum(rows, r => r[k])}`); let wide = 2, lines = 1; named.forEach(t => { const w = t.length * 5.6 + 18; if (wide + w > W()) { lines++; wide = 2; } wide += w; });\n    const top = 30 + 15 * (lines - 1), x = d3.scaleBand().domain(days)'],
      ['let lx = 2; kinds.map(k => [k, d3.sum(rows, r => r[k])]).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => {', 'let lx = 2, ly = 19; kinds.map(k => [k, d3.sum(rows, r => r[k])]).forEach(([k, n]) => {'],
      ['if (lx + w > W()) return;\n      s.append("circle").attr("cx", lx + 4).attr("cy", 19)', 'if (lx + w > W()) { lx = 2; ly += 15; }\n      s.append("circle").attr("cx", lx + 4).attr("cy", ly)'],
      ['.attr("fill", kc(k)); s.append("text").attr("class", "lbl").attr("x", lx + 11).attr("y", 23).text(label); lx += w; });', '.attr("fill", kc(k)); s.append("text").attr("class", "lbl").attr("x", lx + 11).attr("y", ly + 4).text(label); lx += w; });'],
    ]) {
      if (!html.includes(from)) throw new Error(`viz.html no longer has: ${from.slice(0, 80)}`);
      html = html.replace(from, () => to);
    }

    // HyperLend Smoked-Sage / Ice-Mint (#DDF2EE) / Chartreuse-Lime (#E6FA94) Chart Overhaul
    // Applied cleanly to web/public/viz/viz.html only (Android assets stay 100% untouched).
    const hyperlendSkin = `
<style>
  :root {
    --text: #EFF5F3;
    --muted: #8C9B97;
    --dim: #5F6F6B;
    --line: rgba(255, 255, 255, 0.075);
    --blue: #DDF2EE;
    --green: #4ADE9B;
    --red: #E57A7A;
    --saffron: #E6FA94;
    --violet: #95B0A8;
    --tipbg: rgba(34, 41, 39, 0.94);
  }
  body.light {
    --text: #131B18;
    --muted: #52635D;
    --dim: #798A84;
    --line: rgba(19, 27, 24, 0.09);
    --blue: #1C2D27;
    --green: #0F8A5F;
    --red: #CC4B4B;
    --saffron: #6B8E1C;
    --violet: #4D6860;
    --tipbg: rgba(255, 255, 255, 0.96);
  }
  html, body {
    background: transparent !important;
    color-scheme: dark;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif !important;
  }
  body.light { color-scheme: light; }
  .lbl { fill: var(--muted); font-size: 11px; font-weight: 500; }
  .val { fill: var(--text); font-size: 12px; font-weight: 600; }
  .axl { fill: var(--dim); font-size: 9.5px; letter-spacing: .07em; text-transform: uppercase; font-weight: 600; }
  .tip {
    background: var(--tipbg);
    color: var(--text);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 10px;
    padding: 7px 12px;
    font-size: 11.5px;
    font-weight: 600;
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    pointer-events: auto;
    cursor: pointer;
  }
  svg g.t rect, svg circle.p, svg rect[rx], svg g text.val { cursor: pointer; }
  body.light .tip {
    border-color: rgba(19, 27, 24, 0.12);
    box-shadow: 0 10px 26px rgba(19, 27, 24, 0.12);
  }
</style>
<script>
// Dark or white text, whichever can be read on this colour at this opacity (fully opaque when left out).
window.inkOn = function (color, opacity) {
  if (opacity === undefined) opacity = 1;
  var light = document.body.classList.contains("light");
  return d3.lab(color).l * opacity + (light ? 96 : 12) * (1 - opacity) > 58 ? "#131B18" : "#FFFFFF";
};
// HyperLend Web Chart Theme + Bespoke Capsule Candlestick & Pill Tooltip Overhaul
(function () {
  var DARK_PAL = {
    text: "#EFF5F3",
    muted: "#8C9B97",
    dim: "#5F6F6B",
    line: "rgba(255,255,255,0.08)",
    blue: "#DDF2EE",
    green: "#4ADE9B",
    red: "#E27878",
    saffron: "#E6FA94",
    violet: "#91ACA4",
    pink: "#BFE89C",
    bg: "#1D2321",
    mid: "#4D5C58",
    onMid: "#EFF5F3"
  };
  var LIGHT_PAL = {
    text: "#141D1A",
    muted: "#54655F",
    dim: "#7D8E88",
    line: "rgba(20,29,26,0.09)",
    blue: "#1E322B",
    green: "#0E8A5E",
    red: "#C94A4A",
    saffron: "#6E9118",
    violet: "#4B685F",
    pink: "#3B8B6C",
    bg: "#FFFFFF",
    mid: "#C7D3CE",
    onMid: "#141D1A"
  };

  // Override applyTheme so ALL 119 D3 chart plugins automatically inherit the HyperLend Obsidian-Sage/Ice-Mint/Lime palette
  var origApply = window.applyTheme;
  window.applyTheme = function (t) {
    if (typeof origApply === "function") origApply(t);
    var light = t === "light";
    document.body.classList.toggle("light", light);
    document.documentElement.style.colorScheme = light ? "light" : "dark";
    if (typeof C === "object") Object.assign(C, light ? LIGHT_PAL : DARK_PAL);
  };

  // Candles — data: { points: [{ t, o, h, l, c }], unit?: "₹" | "" (index levels), labelPrefix?: "Week to" }. Filled light where the close is at or above the open, grey where it is below.
  if (typeof R === "object") {
    R.candles = function (d, h) {
      var pts = (d.points || []).map(function (p) {
        return { t: new Date(p.t), o: +p.o, h: +p.h, l: +p.l, c: +p.c, v: +p.v || 0 };
      }).filter(function (p) { return !isNaN(p.c) && !isNaN(p.t); });
      var s = svg(h);
      if (pts.length < 2) return R.history(d, h);
      var light = document.body.classList.contains("light");
      var upCol = light ? "#192B25" : "#E2F6F2";
      var dnCol = light ? "#8EA19B" : "#62736F";
      var wickCol = light ? "rgba(25,43,37,0.34)" : "rgba(226,246,242,0.38)";
      var lime = light ? "#6D9414" : "#E6FA94";
      var unit = d.unit == null ? "₹" : d.unit;
      var money = function (v) { var dg = Math.abs(v) >= 100000 ? 0 : 2; return unit + (+v).toLocaleString("en-IN", { minimumFractionDigits: dg, maximumFractionDigits: dg }); };
      var ml = 54, mr = 8, mt = 46, mb = 30;
      var x = d3.scaleBand().domain(pts.map(function (_, i) { return i; })).range([ml, W() - mr]).padding(pts.length > 45 ? 0.24 : 0.38);
      var lo = d3.min(pts, function (p) { return p.l; });
      var hi = d3.max(pts, function (p) { return p.h; });
      var pad = (hi - lo) * 0.06 || 1;
      var y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([h - mb, mt]);
      var bw = Math.max(2, Math.min(10, x.bandwidth()));
      var mid = function (i) { return x(i) + x.bandwidth() / 2; };

      // Minimal dot-marked axes (no spine or box grid)
      var yTicks = y.ticks(5), step = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1;
      yTicks.forEach(function (tv) {
        s.append("text").attr("class", "lbl").attr("x", ml - 14).attr("y", y(tv) + 3.5).attr("text-anchor", "end").text(unit + tv.toLocaleString("en-IN", { minimumFractionDigits: step < 1 ? Math.min(2, -Math.floor(Math.log10(step) + 1e-9)) : 0 }));
        s.append("circle").attr("cx", ml - 7).attr("cy", y(tv)).attr("r", 1.6).attr("fill", C.muted).attr("opacity", 0.75);
      });
      var fmt = d3.timeFormat((pts[pts.length - 1].t - pts[0].t) / 864e5 > 300 ? "%b '%y" : "%d %b");
      var xCount = Math.min(5, pts.length, Math.max(2, Math.floor((W() - ml) / 78)));
      for (var k = 0; k < xCount; k++) {
        var idx = Math.round((k + 0.5) * pts.length / xCount - 0.5);
        s.append("circle").attr("cx", mid(idx)).attr("cy", h - mb + 8).attr("r", 1.6).attr("fill", C.muted).attr("opacity", 0.75);
        s.append("text").attr("class", "lbl").attr("x", mid(idx)).attr("y", h - 5).attr("text-anchor", "middle").text(fmt(pts[idx].t));
      }

      var g = s.selectAll("g.hc").data(pts).join("g").attr("class", "hc")
        .attr("transform", function (p, i) { return "translate(" + (mid(i) - bw / 2) + ",0)"; })
        .style("opacity", 0);
      g.transition().duration(360).delay(function (_, i) { return Math.min(360, i * 8); }).style("opacity", 1);
      g.append("line")
        .attr("x1", bw / 2).attr("x2", bw / 2)
        .attr("y1", function (p) { return y(p.h); })
        .attr("y2", function (p) { return y(p.l); })
        .attr("stroke", wickCol).attr("stroke-width", 1.15);
      // The body is as tall as the distance from open to close, so a day that ended where it began is a thin bar.
      var tall = function (p) { return Math.max(1.5, Math.abs(y(p.o) - y(p.c))); };
      g.append("rect")
        .attr("width", bw).attr("rx", function (p) { return Math.min(bw, tall(p)) / 2; })
        .attr("y", function (p) { return Math.min(y(p.o), y(p.c)); })
        .attr("height", tall)
        .attr("fill", function (p) { return p.c >= p.o ? upCol : dnCol; });

      // The four prices of the last candle, or of the one pointed at, stand above the chart.
      var day = d3.timeFormat("%d %b %Y");
      var vline = s.append("line").attr("y1", mt).attr("y2", h - mb).attr("stroke", lime).attr("stroke-opacity", 0.7).attr("stroke-dasharray", "3 4").style("opacity", 0);
      var head = s.append("text").attr("class", "val").attr("x", 2).attr("y", 13);
      var line = s.append("text").attr("class", "lbl").attr("x", 2).attr("y", 30);
      function show(i, on) {
        var p = pts[i], v = [["Open", p.o], ["High", p.h], ["Low", p.l], ["Close", p.c]];
        vline.attr("x1", mid(i)).attr("x2", mid(i)).style("opacity", on ? 1 : 0);
        head.text((d.labelPrefix ? d.labelPrefix + " " : "") + day(p.t).replace(/^0/, ""));
        for (var size = 12; size >= 9; size -= 1) {
          line.style("font-size", size + "px").text(v.map(function (q) { return q[0] + " " + money(q[1]); }).join("  "));
          if (line.node().getComputedTextLength() <= W() - 4) return;
        }
        line.style("font-size", "10.5px").text(v.map(function (q) { return q[0][0] + " " + money(q[1]); }).join("  "));
      }
      show(pts.length - 1, false);
      s.append("rect").attr("width", W()).attr("height", h).attr("fill", "transparent")
        .on("pointermove pointerdown", function (e) { show(Math.max(0, Math.min(pts.length - 1, Math.floor((d3.pointer(e)[0] - ml) / x.step()))), true); })
        .on("pointerleave", function () { show(pts.length - 1, false); });
    };
  }

  // Web iframe bridge: allows parent app to push render(spec), keep transparent theme, responsive resize,
  // AND forward any clicked chart ticker (treemap tiles, scatter dots, quadrant points, bars, heatgrids)
  // to the parent's 360° Radial TickerWheel with exact click coordinates!
  var __kpLastSpec = null;
  var __kpLastId = null;
  var __kpLastClick = { x: 0, y: 0, ts: 0 };
  var __kpLastTipSentTs = 0;

  function __kpEmitChartTicker(raw, cx, cy) {
    if (!raw) return;
    var clean = String(raw).replace(/<[^>]+>/g, " ").replace(/[★•]/g, " ").trim();
    if (!clean || clean.length > 42) return;
    try {
      parent.postMessage({
        __kpChartTicker: clean,
        x: typeof cx === "number" && isFinite(cx) ? cx : __kpLastClick.x,
        y: typeof cy === "number" && isFinite(cy) ? cy : __kpLastClick.y,
        id: __kpLastId
      }, "*");
    } catch (e) {}
  }

  document.addEventListener("pointerdown", function (ev) {
    __kpLastClick = { x: ev.clientX, y: ev.clientY, ts: Date.now() };
  }, true);

  // Forward wheel/trackpad scrolling to parent container so hovering over any D3 iframe NEVER traps scrolling!
  window.addEventListener("wheel", function (ev) {
    if (Math.abs(ev.deltaY) > 0.5 || Math.abs(ev.deltaX) > 0.5) {
      try {
        parent.postMessage({
          __kpVizWheel: { dx: ev.deltaX, dy: ev.deltaY, mode: ev.deltaMode },
          id: __kpLastId
        }, "*");
      } catch (e) {}
    }
  }, { passive: true });

  function __kpExtractFromDatum(d) {
    if (!d || typeof d !== "object") return "";
    if (typeof d.symbol === "string" && d.symbol) return d.symbol;
    if (typeof d.ticker === "string" && d.ticker) return d.ticker;
    if (typeof d.label === "string" && d.label) return d.label;
    if (d.data && typeof d.data === "object") {
      if (typeof d.data.symbol === "string" && d.data.symbol) return d.data.symbol;
      if (typeof d.data.ticker === "string" && d.data.ticker) return d.data.ticker;
      if (typeof d.data.label === "string" && d.data.label) return d.data.label;
      if (typeof d.data.name === "string" && d.data.name) return d.data.name;
    }
    if (typeof d.r === "string" && d.r) return d.r;
    return "";
  }

  // Intercept showTip across ALL 119 D3 chart plugins so clicking a treemap tile, scatter bubble,
  // quadrant point, heatgrid cell, or bar sends the bolded entity label straight to the 360° Radial Wheel!
  var __kpOrigShowTip = window.showTip;
  if (typeof __kpOrigShowTip === "function") {
    window.showTip = function (html, x, y) {
      __kpOrigShowTip.apply(this, arguments);
      var rawHtml = String(html || "");
      var m = new RegExp("<b>([^<]+)</b>", "i").exec(rawHtml);
      var cand = m ? m[1] : rawHtml.split(new RegExp("<br|·|₹|\\\\s{2,}", "i"))[0];
      if (cand) {
        __kpLastTipSentTs = Date.now();
        var px = (Date.now() - __kpLastClick.ts < 1200 && __kpLastClick.x) ? __kpLastClick.x : x;
        var py = (Date.now() - __kpLastClick.ts < 1200 && __kpLastClick.y) ? __kpLastClick.y : y;
        __kpEmitChartTicker(cand, px, py);
      }
    };
  }

  // Universal D3 datum + label click interceptor across all 119 chart types (handles truncated tiles like ADANIPOW -> ADANIPOWER!)
  document.addEventListener("click", function (ev) {
    if (Date.now() - __kpLastTipSentTs < 120) return;
    var el = ev.target;
    if (!el) return;
    if (el.closest && el.closest("#tip")) {
      var tipEl = el.closest("#tip");
      var bEl = tipEl.querySelector("b");
      var txt = bEl ? bEl.textContent : tipEl.textContent;
      if (txt) __kpEmitChartTicker(txt, ev.clientX, ev.clientY);
      return;
    }
    // Walk up 3 ancestors looking for D3's bound __data__ (exact full symbol/label even when clipped!)
    var cur = el;
    for (var depth = 0; depth < 4 && cur; depth++, cur = cur.parentNode) {
      if (cur.__data__) {
        var fromDatum = __kpExtractFromDatum(cur.__data__);
        if (fromDatum) {
          __kpEmitChartTicker(fromDatum, ev.clientX, ev.clientY);
          return;
        }
      }
    }
    var txtCand = "";
    if (el.tagName && el.tagName.toLowerCase() === "text") {
      txtCand = el.textContent || "";
    } else if (el.closest) {
      var g = el.closest("g");
      if (g) {
        var firstTxt = g.querySelector("text.val, text.lbl, text");
        if (firstTxt) txtCand = firstTxt.textContent || "";
      }
    }
    if (txtCand) __kpEmitChartTicker(txtCand, ev.clientX, ev.clientY);
  }, false);

  function __kpNotifyHeight() {
    if (!__kpLastSpec) return;
    var svgEl = document.querySelector("#c svg");
    var h = Math.max(svgEl ? Math.ceil(svgEl.getBoundingClientRect().height) : 0, __kpLastSpec.height || 180) + 12;
    try { parent.postMessage({ __kpVizHeight: h, id: __kpLastId }, "*"); } catch (e) {}
  }
  window.addEventListener("message", function (ev) {
    if (ev.data && ev.data.__kpHideTip && typeof window.hideTip === "function") {
      window.hideTip();
      return;
    }
    if (ev.data && ev.data.__kpViz && ev.data.spec) {
      __kpLastSpec = ev.data.spec;
      __kpLastId = ev.data.id;
      document.documentElement.style.colorScheme = ev.data.spec.theme === "light" ? "light" : "dark";
      window.render(ev.data.spec);
      setTimeout(__kpNotifyHeight, 80);
      setTimeout(__kpNotifyHeight, 320);
    }
  });
  var __kpResizeTimer = null;
  window.addEventListener("resize", function () {
    if (!__kpLastSpec) return;
    clearTimeout(__kpResizeTimer);
    __kpResizeTimer = setTimeout(function () {
      window.render(__kpLastSpec);
      setTimeout(__kpNotifyHeight, 120);
    }, 120);
  });
})();
</script>`;
    html = html.replace('</body>', hyperlendSkin + '\n</body>');
    fs.writeFileSync(dstFile, html, 'utf8');
  } else if (WEB_EDITS[entry.name]) {
    const edits = WEB_EDITS[entry.name];
    let code = fs.readFileSync(srcFile, 'utf8');
    for (let i = 0; i < edits.length; i += 2) {
      if (!code.includes(edits[i])) throw new Error(`${entry.name} changed: update WEB_EDITS in sync-viz.mjs`);
      code = code.replaceAll(edits[i], edits[i + 1]);
    }
    fs.writeFileSync(dstFile, code, 'utf8');
  } else {
    fs.copyFileSync(srcFile, dstFile);
  }
  count++;
}
// Each chart file is asked for by what is in it, so a browser or Cloudflare that holds an older copy never mixes it with a newer page.
const page = path.join(dstViz, 'viz.html');
const tagged = fs.readFileSync(page, 'utf8').replace(/"((?:r_\w+|d3\.min)\.js)"/g, (_, file) => `"${file}?v=${createHash('sha256').update(fs.readFileSync(path.join(dstViz, file))).digest('hex').slice(0, 10)}"`);
if (/"[\w.]+\.js"/.test(tagged)) throw new Error('viz.html asks for a chart file without its version');
fs.writeFileSync(page, tagged, 'utf8');
console.log(`Synced ${count} single-source D3 chart assets (HyperLend skin) -> web/public/viz`);

// DO NOT copy 123 MB of @litert-lm/core WASM into GCS static deploy!
// LiteRT-LM WASM loads on-demand from jsDelivr CDN only if a user opts into Gemma 4,
// saving 123 MB per deploy (-72% GCS footprint & zero 36 MB WASM egress bills).
const dstWasm = path.resolve(webDir, 'public/wasm');
if (fs.existsSync(dstWasm)) {
  fs.rmSync(dstWasm, { recursive: true, force: true });
  console.log('Removed legacy 123 MB web/public/wasm (LiteRT-LM loads from jsDelivr CDN on demand)');
}

// landing_core.json, the landing page's first-paint prices.
await import('./landing-core.mjs');

// Preserve bespoke QuantOnEdge Nano Banana app icon in web/public/icon.png (do not overwrite with Android icon).

// Extract 500+ public screener.in Knowledge Bank rules
const kbPath = path.resolve(webDir, '../docs/knowledge/screens-v1.kb');
const dstKb = path.resolve(webDir, 'public/data/knowledge_bank.json');
if (fs.existsSync(kbPath)) {
  const raw = fs.readFileSync(kbPath);
  const start = raw.indexOf(Buffer.from('{"model"'));
  if (start >= 0) {
    let depth = 0, inStr = false, esc = false, end = start;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === 92) esc = true;
        else if (ch === 34) inStr = false;
      } else {
        if (ch === 34) inStr = true;
        else if (ch === 123) depth++;
        else if (ch === 125) {
          depth--;
          if (depth === 0) { end = i + 1; break; }
        }
      }
    }
    const parsed = JSON.parse(raw.subarray(start, end).toString('utf8'));
    fs.mkdirSync(path.dirname(dstKb), { recursive: true });
    fs.writeFileSync(dstKb, JSON.stringify({ source: parsed.source, count: parsed.screens?.length || 0, screens: parsed.screens || [] }));
    console.log(`Extracted ${parsed.screens?.length || 0} Knowledge Bank screens -> web/public/data/knowledge_bank.json`);
  }
}
