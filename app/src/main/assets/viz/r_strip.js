// strip plot — every item is one dot on a shared value axis, in one or a few labelled rows — data:
// { xLabel, unit: "%" | "₹" | "", digits?, log?: true, sizeLabel?: "Dot size = turnover", legend?: [[label, palette colour]],
//   refs?: [{ value, label }], rows: [{ label, points: [{ label, x, size?, color?: palette name, note?, tag?: true }] }] }
// Dots that would overlap are stacked above and below the row's centre line, so a pile shows where values cluster.
// A named row is headed by its label and the number of dots in it.
// Dot area follows `size`; tagged dots are named (where there is room); tap any dot to read it.
R.strip = function (d, h) {
  const s = svg(h), w = W(), log = !!d.log, unit = d.unit || "", dg = d.digits == null ? 1 : d.digits;
  const rows = (d.rows || []).map(r => ({ label: r.label || "", pts: (r.points || []).map(p => ({ ...p, x: +p.x, size: +p.size || 0 })).filter(p => isFinite(p.x) && (!log || p.x > 0)).slice(0, 260) })).filter(r => r.pts.length);
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to plot"); return; }
  const refs = (d.refs || []).filter(r => isFinite(+r.value) && (!log || +r.value > 0)), all = rows.flatMap(r => r.pts);
  const fmt = v => unit === "₹" ? ax(v) : (v < 0 ? "−" : "") + (+Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : dg)) + unit;
  const exact = v => unit === "₹" ? short(v) : (v < 0 ? "−" : "") + Math.abs(v).toFixed(dg) + unit;
  // legend top-left; what dot size means beside the axis name when both fit on one line, else top-right, else on a line of its own under the legend
  let legendEnd = 0, sizeRow = 0;
  if (d.legend) { let lx = 2; d.legend.forEach(([k, c]) => { s.append("circle").attr("cx", lx + 5).attr("cy", 9).attr("r", 4.5).attr("fill", C[c] || c).attr("fill-opacity", .7);
    const t = s.append("text").attr("class", "lbl").attr("x", lx + 13).attr("y", 13).text(k); legendEnd = lx + 13 + t.node().getComputedTextLength(); lx = legendEnd + 12; }); }
  const xl = s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text((d.xLabel || "Value") + (log ? " · log scale" : ""));
  if (d.sizeLabel) { const sl = s.append("text").attr("class", "axl").attr("x", 2).attr("y", h - 4).text(d.sizeLabel), sw = sl.node().getComputedTextLength();
    if (sw + xl.node().getComputedTextLength() + 14 > w) { sizeRow = d.legend && legendEnd + sw + 12 > w - 2 ? 1 : 0; sl.attr("x", w - 2).attr("y", sizeRow ? 27 : 13).attr("text-anchor", "end"); } }
  const top = 16 + (d.legend ? 16 : 0) + sizeRow * 14 + (refs.length ? 12 : 0), bottom = 38, pad = 16;
  let lo = d3.min(all.map(p => p.x).concat(refs.map(r => +r.value))), hi = d3.max(all.map(p => p.x).concat(refs.map(r => +r.value)));
  if (lo === hi) { lo = log ? lo / 2 : lo - 1; hi = log ? hi * 2 : hi + 1; }
  const x = (log ? d3.scaleLog() : d3.scaleLinear()).domain([lo, hi]).range([pad, w - pad]); if (!log) x.nice(5);
  const decades = log ? Math.log10(hi / lo) : 0, ticks = log ? x.ticks().filter(v => { const m = v / Math.pow(10, Math.floor(Math.log10(v) + 1e-9)); return decades > 2.5 ? Math.abs(m - 1) < 1e-6 : [1, 2, 5].some(k => Math.abs(m - k) < 1e-6); }) : x.ticks(w < 400 ? 4 : 5);
  ticks.forEach((v, k) => { s.append("line").attr("x1", x(v)).attr("x2", x(v)).attr("y1", top).attr("y2", h - bottom).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").attr("x", x(v)).attr("y", h - bottom + 14).attr("text-anchor", k === 0 && x(v) < 26 ? "start" : x(v) > w - 26 ? "end" : "middle").text(fmt(v)); });
  refs.forEach(r => { const rx = x(+r.value), right = rx > w - 110;
    s.append("line").attr("x1", rx).attr("x2", rx).attr("y1", top - 4).attr("y2", h - bottom).attr("stroke", C.violet).attr("stroke-width", 1.2).attr("stroke-dasharray", "5 3");
    if (r.label) s.append("text").attr("class", "tag").attr("fill", C.violet).attr("x", rx + (right ? -4 : 4)).attr("y", top - 6).attr("text-anchor", right ? "end" : "start").text(r.label); });
  const maxS = d3.max(all, p => p.size) || 0, rr = d3.scaleSqrt().domain([0, maxS || 1]).range([2.6, w < 400 ? 9 : 10]), rad = p => maxS ? rr(p.size) : 3.6, col = p => C[p.color] || C.blue;
  const bandH = (h - top - bottom) / rows.length, head = rows.length > 1 || rows[0].label ? 13 : 0, dots = [];
  rows.forEach((r, i) => {
    const y0 = top + i * bandH, mid = y0 + head + (bandH - head) / 2, half = (bandH - head) / 2 - 2, placed = [];
    if (i) s.append("line").attr("x1", 0).attr("x2", w).attr("y1", y0).attr("y2", y0).attr("stroke", C.line);
    if (r.label) s.append("text").attr("class", "axl").attr("x", 2).attr("y", y0 + 11).text(`${r.label} · ${r.pts.length}`);
    // big dots first, on the centre line; each next dot takes the nearest free slot above or below it
    r.pts.slice().sort((a, b) => b.size - a.size || a.x - b.x).forEach(p => {
      const cx = x(p.x), pr = rad(p), free = cy => !placed.some(q => (cx - q.cx) * (cx - q.cx) + (cy - q.cy) * (cy - q.cy) < (pr + q.r + .7) * (pr + q.r + .7));
      let cy = null;
      for (let k = 0; cy == null && k * 2 + pr <= half; k++) { if (free(mid - k * 2)) cy = mid - k * 2; else if (k && free(mid + k * 2)) cy = mid + k * 2; }
      const q = { p, cx, cy: cy == null ? mid : cy, r: pr, crowded: cy == null, row: i, y0: y0 + head, y1: y0 + bandH }; placed.push(q); dots.push(q);
    });
  });
  const tipOf = (e, q) => showTip(`<b>${q.p.label || ""}</b> ${exact(q.p.x)}${q.p.note ? "<br>" + q.p.note : ""}`, Math.max(4, Math.min(e.pageX - 60, w - 220)), Math.max(40, e.pageY - 14));
  // one tap target for the whole chart: the nearest dot answers, so small dots can still be read
  s.append("rect").attr("width", w).attr("height", h - bottom).attr("fill", "transparent").on("click", e => { const [mx, my] = d3.pointer(e);
    const near = dots.map(q => ({ q, dist: Math.hypot(q.cx - mx, q.cy - my) - q.r })).sort((a, b) => a.dist - b.dist)[0];
    if (near && near.dist < 22) tipOf(e, near.q); else hideTip(); });
  s.selectAll("circle.d").data(dots).join("circle").attr("class", "d").style("pointer-events", "none").attr("cx", q => q.cx).attr("cy", q => q.cy).attr("fill", q => col(q.p)).attr("fill-opacity", q => q.crowded ? .28 : .62)
    .attr("stroke", q => col(q.p)).attr("stroke-width", 1).attr("r", 0).transition().duration(400).delay((q, k) => Math.min(300, k * 3)).attr("r", q => q.r);
  // names for tagged dots: above the pile at that spot, else below it, and only where no other name already sits
  const boxes = [], probe = s.append("text").attr("class", "val").style("font-size", "10px");
  dots.filter(q => q.p.tag && q.p.label).sort((a, b) => b.r - a.r).forEach(q => {
    const t = String(q.p.label).length > 11 ? String(q.p.label).slice(0, 10) + "…" : String(q.p.label); probe.text(t);
    const tw = probe.node().getComputedTextLength(), x0 = Math.max(2, Math.min(w - tw - 2, q.cx - tw / 2)), x1 = x0 + tw;
    const under = dots.filter(o => o.row === q.row && o.cx + o.r > x0 - 1 && o.cx - o.r < x1 + 1), up = d3.min(under, o => o.cy - o.r) - 3, down = d3.max(under, o => o.cy + o.r) + 11;
    const spot = [up, down].map(by => [x0, by - 10, x1, by + 1]).find(b => b[1] >= q.y0 - 1 && b[3] <= q.y1 - 1 && !boxes.some(o => b[0] < o[2] + 3 && b[2] > o[0] - 3 && b[1] < o[3] && b[3] > o[1]));
    if (!spot) return; boxes.push(spot);
    const ty = spot[3] - 1, gap = ty < q.cy ? q.cy - q.r - ty : ty - 10 - (q.cy + q.r);
    if (gap > 6) s.append("line").style("pointer-events", "none").attr("x1", q.cx).attr("x2", q.cx).attr("y1", ty < q.cy ? ty + 2 : ty - 11).attr("y2", ty < q.cy ? q.cy - q.r : q.cy + q.r).attr("stroke", C.dim).attr("stroke-width", .8);
    s.append("text").attr("class", "val").style("font-size", "10px").attr("x", x0).attr("y", ty).text(t).attr("opacity", 0).transition().delay(400).duration(250).attr("opacity", 1);
  });
  probe.remove();
};
