// strike × expiry surface: a heat grid on a price axis — one row per strike (highest on top), one column per expiry — data:
// { cols: ["15 Dec", …], colNotes?: ["3d", …], rows: [{ label: "26,000", key: 26000, tip?: "26,000–26,150", values: [v | [left, right] | null, …] }],
//   split?: ["Puts", "Calls"]  (every cell is two halves and its value is [left, right]),
//   mode?: "size" (default: 0 → largest, darker = more) | "change" (green = added, red = removed),
//   norm?: "col" (shade within each column, so a thin expiry still shows its own peaks) | "all" (default),
//   unit, digits?, yLabel, xLabel, step?: row height in price (a row covers key … key + step), mark?: { value, label } }  (mark = dashed level line, e.g. spot; named in the header)
// The strongest cells print their value; tap any cell for the exact figures.
R.surface = function (d, h) {
  const s = svg(h), w = W(), cols = d.cols || [], split = Array.isArray(d.split) && d.split.length === 2 ? d.split : null, change = d.mode === "change";
  const rows = (d.rows || []).filter(r => r && Array.isArray(r.values)).slice().sort((a, b) => (+b.key || 0) - (+a.key || 0));
  const parts = v => v == null ? [] : (Array.isArray(v) ? v : [v]).map(x => x == null ? null : +x);
  const flat = rows.flatMap(r => r.values.flatMap(parts)).filter(v => v != null && isFinite(v));
  if (!cols.length || !rows.length || !flat.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show on the surface"); return; }
  // animate to the final attributes; a plain timer sets them outright if animation frames never arrive (a throttled or headless WebView)
  const settle = [], anim = (sel, attrs, dur, delay) => { let t = sel.transition().duration(dur).delay(delay || 0); for (const k in attrs) t = t.attr(k, attrs[k]);
    settle.push(() => { sel.interrupt(); for (const k in attrs) sel.attr(k, attrs[k]); }); return sel; };
  setTimeout(() => settle.forEach(f => f()), 1800);
  const dg = d.digits == null ? 0 : d.digits, unit = d.unit || "";
  const compact = v => { const a = Math.abs(v), f = (x, u) => x.toFixed(x < 10 && x % 1 ? 1 : 0).replace(/\.0$/, "") + u;
    return (v < 0 ? "−" : "") + (a >= 1e7 ? f(a / 1e7, "Cr") : a >= 1e5 ? f(a / 1e5, "L") : a >= 1e3 ? f(a / 1e3, "K") : dg ? a.toFixed(dg) : String(Math.round(a))); };
  const full = v => (v < 0 ? "−" : change && v > 0 ? "+" : "") + Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: dg, maximumFractionDigits: dg }) + (unit === "%" ? "%" : "");
  const probe = s.append("text").attr("class", "lbl"); let L = 0; rows.forEach(r => { probe.text(r.label); L = Math.max(L, probe.node().getComputedTextLength()); }); probe.remove();
  L = Math.min(L, w * 0.25) + 10;
  const top = d.colNotes ? 46 : 34, legH = 30, cw = (w - L - 2) / cols.length, ch = Math.max(9, Math.min(26, (h - top - legH) / rows.length)), gridH = ch * rows.length;
  // the size each column (or the whole grid) is shaded against
  const peak = j => { const vs = (d.norm === "col" ? rows.flatMap(r => parts(r.values[j])) : flat).filter(v => v != null && isFinite(v)).map(Math.abs); return d3.max(vs) || 1; };
  const lo = change || split ? 0 : d3.min(flat), peaks = cols.map((c, j) => peak(j));
  const hue = (v, k) => change ? (v >= 0 ? C.green : C.red) : split ? (k === 0 ? C.saffron : C.blue) : C.violet;
  const strength = (v, j) => { const p = peaks[j], t = split || change ? Math.abs(v) / p : (p > lo ? (v - lo) / (p - lo) : 1); return Math.sqrt(Math.max(0, Math.min(1, t))); };
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text((d.yLabel || "Strike") + " ↓");
  s.append("text").attr("class", "axl").attr("x", w - 1).attr("y", 9).attr("text-anchor", "end").text((d.xLabel || "Expiry") + " →");
  cols.forEach((c, j) => { const cx = L + (j + .5) * cw;
    s.append("text").attr("class", "val").style("font-size", cw < 50 ? "10px" : "11px").attr("x", cx).attr("y", 26).attr("text-anchor", "middle").text(c);
    if (d.colNotes) s.append("text").attr("class", "lbl").style("font-size", "9.5px").attr("x", cx).attr("y", 38).attr("text-anchor", "middle").text(d.colNotes[j] || ""); });
  const every = Math.max(1, Math.ceil(11 / ch));
  rows.forEach((r, i) => { if (i % every === 0) s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", L - 6).attr("y", top + i * ch + ch / 2 + 3.5).attr("text-anchor", "end").text(r.label); });
  const cells = [];
  rows.forEach((r, i) => cols.forEach((c, j) => { const p = parts(r.values[j]), n = split ? 2 : 1, pw = (cw - 2) / n;
    for (let k = 0; k < n; k++) cells.push({ r, i, j, k, v: p[k] == null || !isFinite(p[k]) ? null : p[k], x: L + j * cw + k * pw, w: pw - (split ? .5 : 0), all: p }); }));
  const tipOf = c => `<b>${c.r.tip || c.r.label} · ${cols[c.j]}</b><br>` + (split ? split.map((n, k) => `${n} ${c.all[k] == null ? "–" : full(c.all[k])}`).join(" · ") : (c.v == null ? "no quote" : full(c.v))) + (unit && unit !== "%" ? " " + unit : "");
  const g = s.selectAll("g.c").data(cells).join("g").attr("class", "c").attr("transform", c => `translate(${c.x},${top + c.i * ch})`);
  anim(g.append("rect").attr("width", c => c.w).attr("height", ch - 1.5).attr("rx", 2)
    .attr("fill", c => c.v == null ? "transparent" : hue(c.v, c.k)).attr("fill-opacity", c => c.v == null ? 0 : .07 + .93 * strength(c.v, c.j))
    .attr("stroke", c => c.v == null ? C.line : "none").attr("stroke-opacity", .5).attr("opacity", 0)
    .on("click", (e, c) => showTip(tipOf(c), Math.max(4, Math.min(e.pageX - 70, w - 205)), e.pageY - 10)), { opacity: 1 }, 350, c => c.i * 22 + c.j * 14);
  // the strongest cells print their value
  const tw = split ? 25 : 28, shown = ch >= 12 ? cells.filter(c => c.v != null && c.w >= tw && strength(c.v, c.j) >= (split || change ? .55 : 0)) : [];
  // level line (spot): inside the row that holds it when rows are bands, between row centres otherwise. It steps around printed values, and its name sits in the header, off the cells
  const m = d.mark;
  if (m && isFinite(+m.value)) { const v = +m.value, ks = rows.map(r => +r.key), st = +d.step || 0; let y = null;
    if (st > 0) { const i = ks.findIndex(k => v >= k && v < k + st); if (i >= 0) y = top + i * ch + (1 - (v - ks[i]) / st) * ch; }
    else if (v <= ks[0] && v >= ks[ks.length - 1]) { const i = ks.findIndex(k => k <= v); y = i === 0 ? top + ch / 2 : top + (i - .5) * ch + (ks[i - 1] - v) / (ks[i - 1] - ks[i]) * ch; }
    if (y != null) { const dash = (x1, x2, yy) => s.append("line").attr("x1", x1).attr("x2", x2).attr("y1", yy).attr("y2", yy).attr("stroke", C.text).attr("stroke-width", 1).attr("stroke-dasharray", "3 3").style("pointer-events", "none");
      let from = 2; shown.filter(c => y > top + c.i * ch + 1 && y < top + (c.i + 1) * ch - 2).sort((a, b) => a.x - b.x).concat([null]).forEach(c => { const to = c ? c.x + c.w / 2 - 13 : w - 1;
        if (to > from) anim(dash(from, to, y).attr("opacity", 0), { opacity: .8 }, 400, T); if (c) from = c.x + c.w / 2 + 13; });
      const t = s.append("text").attr("class", "tag").attr("fill", C.text).attr("x", w / 2 + 9).attr("y", 9).attr("text-anchor", "middle").text(m.label || ""), half = t.node().getComputedTextLength() / 2;
      dash(w / 2 - half - 9, w / 2 - half + 5, 5.5); } }
  anim(s.selectAll("text.cv").data(shown).join("text").attr("class", "cv")
    .attr("x", c => c.x + c.w / 2).attr("y", c => top + c.i * ch + (ch - 1.5) / 2 + 3.2).attr("text-anchor", "middle").style("font-size", split ? "8.5px" : "9.5px").style("font-weight", 600).style("pointer-events", "none")
    .style("fill", c => strength(c.v, c.j) >= .5 ? "#fff" : C.text).text(c => compact(c.v)).attr("opacity", 0), { opacity: 1 }, 300, T);
  // key
  const ly = top + gridH + 19, sw = (x, col, op) => s.append("rect").attr("x", x).attr("y", ly - 8).attr("width", 10).attr("height", 8).attr("rx", 2).attr("fill", col).attr("fill-opacity", op == null ? 1 : op);
  const word = (x, t) => { const n = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x).attr("y", ly).text(t); return x + n.node().getComputedTextLength(); };
  let x = L;
  if (change) { sw(x, C.green); x = word(x + 14, d.added || "added today") + 12; sw(x, C.red); x = word(x + 14, d.removed || "closed today") + 12; if (split) word(x, `· ${split[0]} | ${split[1]}`); }
  else if (split) { sw(x, C.saffron); x = word(x + 14, split[0]) + 12; sw(x, C.blue); x = word(x + 14, split[1]) + 12; word(x, "· darker = more" + (d.norm === "col" ? " in that expiry" : "")); }
  else { const hiAll = d3.max(flat); x = word(x, full(lo)) + 6; [.15, .4, .7, 1].forEach(o => { sw(x, C.violet, .07 + .93 * o); x += 12; }); word(x + 4, full(hiAll) + (unit && unit !== "%" ? " " + unit : "")); }
};
