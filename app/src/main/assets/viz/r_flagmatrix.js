// flag matrix: rows (stocks, measures) × columns (flags or days); a filled cell carries a short mark and a tone — data:
// { cols: ["LT-ASM", …] | ["2026-12-11", …] (dates: true → day headers), rows: [{ label, sub?, cells: [{ t?: "IV", tone: "red" | "saffron" | "blue" | "green" | "violet" | "muted", tip? } | null] }],
//   rowLabel?: "Stock", colLabel?: "Flag", legend?: [["Stage II+", "red"], …], empty?: "Nothing flagged" }
R.flagmatrix = function (d, h) {
  const s = svg(h), w = W(), cols = d.cols || [], rows = (d.rows || []).filter(r => r && Array.isArray(r.cells));
  if (!cols.length || !rows.length || !rows.some(r => r.cells.some(c => c))) {
    s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text(d.empty || "Nothing flagged"); return;
  }
  const tone = t => C[t] || C.blue, parse = d3.timeParse("%Y-%m-%d"), dayFmt = d3.timeFormat("%d %b"), longDay = d3.timeFormat("%a %d %b");
  const colName = c => d.dates ? dayFmt(parse(c)) : c, colTip = c => d.dates ? longDay(parse(c)) : c;
  const probe = s.append("text").attr("class", "lbl").attr("x", -999);
  const tw = t => { probe.text(t); return probe.node().getComputedTextLength(); };
  const L = Math.min(96, Math.max(48, 8 + d3.max(rows, r => tw(r.label))));
  const cw = (w - L - 2) / cols.length;
  const headW = d3.max(cols, c => tw(colName(c)));
  // legend: measured, wrapped onto a second line when needed
  const leg = []; let lx = 2, line = 0;
  (d.legend || []).forEach(([k, t]) => { const lw = 14 + tw(k); if (lx + lw > w && lx > 2) { line++; lx = 2; } if (line < 2) leg.push({ k, t, x: lx, line }); lx += lw + 10; });
  const legH = leg.length ? 18 * (d3.max(leg, o => o.line) + 1) + 4 : 0, axH = 14;
  leg.forEach(o => { const y = 4 + o.line * 18;
    s.append("rect").attr("x", o.x).attr("y", y + 1).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", tone(o.t));
    s.append("text").attr("class", "lbl").attr("x", o.x + 14).attr("y", y + 10).text(o.k); });
  // flag headers sit horizontally when they fit, else upright; day headers are horizontal, placed right to left without overlap
  const upright = !d.dates && headW + 4 > cw, headH = upright ? Math.min(72, headW + 8) : 18;
  const top = legH + axH + headH, bot = 4;
  const ch = Math.max(14, Math.min(28, (h - top - bot) / rows.length)), pad = Math.max(1.5, Math.min(3, cw * 0.08));
  if (d.rowLabel) s.append("text").attr("class", "axl").attr("x", 2).attr("y", legH + 10).text(d.rowLabel);
  if (d.colLabel) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", legH + 10).attr("text-anchor", "end").text(d.colLabel);
  const hy = legH + axH + headH - 5;
  let left = w + 1;
  for (let j = cols.length - 1; j >= 0; j--) {
    const name = colName(cols[j]), cx = L + j * cw + cw / 2, tw0 = tw(name);
    if (upright) { s.append("text").attr("class", "lbl").attr("transform", `translate(${cx + 4},${hy}) rotate(-90)`).text(name); continue; }
    const x = Math.min(w - 1 - tw0 / 2, cx);
    if (x + tw0 / 2 > left - 6) continue;
    s.append("text").attr("class", "lbl").attr("x", x).attr("y", hy).attr("text-anchor", "middle").style("fill", d.dates && j === cols.length - 1 ? C.text : null).text(name);
    left = x - tw0 / 2;
  }
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, i) => `translate(0,${top + i * ch})`);
  g.append("line").attr("x1", 0).attr("x2", w).attr("y1", ch).attr("y2", ch).attr("stroke", C.line).attr("stroke-opacity", .5);
  g.append("text").attr("class", "lbl").attr("x", 0).attr("y", ch / 2 + 4).style("fill", C.text).text(r => r.label);
  const cells = g.selectAll("g.c").data(r => r.cells.map((c, j) => ({ c, j, r }))).join("g").attr("class", "c")
    .attr("transform", p => `translate(${L + p.j * cw},0)`);
  cells.filter(p => !p.c).append("circle").attr("cx", cw / 2).attr("cy", ch / 2).attr("r", 1.6).attr("fill", C.dim).attr("opacity", .7);
  const on = cells.filter(p => p.c);
  const fsz = Math.max(10, Math.min(12, ch * 0.5));
  const fits = p => p.c.t && String(p.c.t).length * fsz * 0.62 <= cw - 2 * pad - 2;
  on.append("rect").attr("x", pad).attr("y", 2).attr("width", Math.max(2, cw - 2 * pad)).attr("height", ch - 4).attr("rx", 3)
    .attr("fill", p => tone(p.c.tone)).attr("fill-opacity", p => p.c.t && fits(p) ? 0.28 : 0.85)
    .attr("stroke", p => tone(p.c.tone)).attr("stroke-opacity", .9).attr("stroke-width", 1)
    .attr("opacity", 0).transition().duration(T * 0.6).delay(p => Math.min(T * 0.5, p.j * 30 + rows.indexOf(p.r) * 12)).attr("opacity", 1);
  on.filter(fits).append("text").attr("x", cw / 2).attr("y", ch / 2 + fsz * 0.36).attr("text-anchor", "middle")
    .style("font-size", fsz + "px").style("font-weight", 700).style("pointer-events", "none").style("fill", p => p.c.tone === "muted" ? C.muted : C.text).text(p => p.c.t);
  cells.append("rect").attr("width", cw).attr("height", ch).attr("fill", "transparent")
    .on("click", (e, p) => showTip(`<b>${p.r.label}</b> · ${colTip(cols[p.j])}<br>${p.c ? (p.c.tip || p.c.t || "") : "—"}`, e.pageX, e.pageY));
  probe.remove();
};
