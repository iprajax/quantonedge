// tape strip — one row per stock, one column per measure, each measure in its own unit: the value is printed and a bar shows its size within that column.
// data: { rowLabel?: "Stock", cols: [{ label: "Move", sub?: "%" (second header line), unit: "%" | "×" | "₹ Cr" | "", signed?: true (bar grows left / right of a centre line,
//           red / green), color?: palette name for unsigned bars, digits?: 1, name?: full name for the tap tip }],
//   rows: [{ label: "INFY", mine?: true, cells: [number | null, …], note? }] }   (null = nothing recorded for that stock; drawn as a dot)
R.tapestrip = function (d, h) {
  const s = svg(h), w = W(), cols = d.cols || [], rows = (d.rows || []).filter(r => r && (r.cells || []).some(v => v != null && isFinite(v)));
  if (!rows.length || !cols.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No signals to line up"); return; }
  const clip = (t, n) => t.length > n ? t.slice(0, n - 1) + "…" : t, names = rows.map(r => (r.mine ? "★ " : "") + clip(String(r.label || ""), 10));
  const probe = s.append("text").attr("class", "val").style("font-size", "11px");
  const L = Math.min(100, 10 + d3.max(names, n => probe.text(n).node().getComputedTextLength())); probe.remove();
  const top = 34, rh = Math.max(18, Math.min(32, (h - top - 4) / rows.length)), cw = (w - L - 2) / cols.length;
  const val = (r, j) => { const v = (r.cells || [])[j]; return v == null || !isFinite(v) ? null : +v; };
  const num = (v, c) => { const a = Math.abs(v), dg = c.digits == null ? (c.unit === "" ? 0 : 1) : c.digits;
    return a >= 1000 ? Math.round(a).toLocaleString("en-IN") : a.toFixed(a >= 100 && dg > 0 ? 0 : dg); };
  const sign = (v, c) => c.signed ? (v > 0 ? "+" : v < 0 ? "−" : "") : (v < 0 ? "−" : "");
  const cell = (v, c) => sign(v, c) + num(v, c) + (c.unit === "%" ? "%" : c.unit === "×" ? "×" : "");
  const full = (v, c) => sign(v, c) + (c.unit.indexOf("₹") >= 0 ? "₹" : "") + num(v, c) + (c.unit === "%" ? "%" : c.unit === "×" ? "×" : c.unit ? " " + c.unit.replace("₹", "").trim() : "");
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 11).text(d.rowLabel || "Stock");
  cols.forEach((c, j) => { const cx = L + j * cw + cw / 2;
    s.append("text").attr("class", "axl").style("font-size", cw < 56 ? "9px" : "9.5px").attr("x", cx).attr("y", 11).attr("text-anchor", "middle").text(c.label);
    if (c.sub) s.append("text").attr("class", "lbl").style("font-size", "9.5px").attr("x", cx).attr("y", 23).attr("text-anchor", "middle").text(c.sub); });
  s.append("line").attr("x1", 0).attr("x2", w).attr("y1", top - 5).attr("y2", top - 5).attr("stroke", C.line);
  const max = cols.map((c, j) => d3.max(rows, r => { const v = val(r, j); return v == null ? 0 : Math.abs(v); }) || 1), bw = cw - 12;
  const tap = (e, r, j) => { e.stopPropagation(); const v = val(r, j), c = cols[j], a = `<b>${r.label}</b> · ${c.name || c.label} ${v == null ? "—" : "<b>" + full(v, c) + "</b>"}`, b = r.note ? clip(String(r.note), 48) : "";
    showTip(a + (b ? "<br>" + b : ""), Math.max(4, Math.min(e.pageX, w - 12 - 6.3 * Math.max(a.length - 14, b.length))), e.pageY); };
  rows.forEach((r, i) => { const y0 = top + i * rh, g = s.append("g").attr("transform", `translate(0,${y0})`);
    if (i % 2 === 0) g.append("rect").attr("x", 0).attr("width", w).attr("height", rh).attr("rx", 4).attr("fill", C.muted).attr("fill-opacity", .06);
    const name = g.append("text").attr("class", "val").style("font-size", "11px").attr("x", 4).attr("y", rh / 2 + 4).style("fill", r.mine ? C.saffron : C.text).text(names[i]);
    for (let n = names[i].length; n > 3 && name.node().getComputedTextLength() > L - 8; ) name.text(names[i].slice(0, --n) + "…");
    cols.forEach((c, j) => { const v = val(r, j), x0 = L + j * cw + 6, mid = x0 + bw / 2, by = rh - 6;
      g.append("rect").attr("x", L + j * cw).attr("width", cw).attr("height", rh).attr("fill", "transparent").on("click", e => tap(e, r, j));
      if (v == null) { g.append("circle").attr("cx", mid).attr("cy", rh / 2).attr("r", 1.5).attr("fill", C.dim).style("pointer-events", "none"); return; }
      g.append("text").attr("class", "val").attr("x", mid).attr("y", rh / 2 + 1).attr("text-anchor", "middle").style("font-size", "11px").style("pointer-events", "none")
        .style("fill", c.signed ? (v > 0 ? C.green : v < 0 ? C.red : C.text) : C.text).text(cell(v, c));
      g.append("line").attr("x1", x0).attr("x2", x0 + bw).attr("y1", by + 1.5).attr("y2", by + 1.5).attr("stroke", C.line).style("pointer-events", "none");
      const len = Math.max(1.5, Math.abs(v) / max[j] * (c.signed ? bw / 2 : bw)), bar = g.append("rect").attr("y", by - 0.5).attr("height", 4).attr("rx", 2).style("pointer-events", "none");
      if (c.signed) { g.append("line").attr("x1", mid).attr("x2", mid).attr("y1", by - 2).attr("y2", by + 5).attr("stroke", C.muted).attr("stroke-opacity", .7).style("pointer-events", "none");
        bar.attr("fill", v >= 0 ? C.green : C.red).attr("x", mid).attr("width", 0).transition().duration(T - 300).delay(Math.min(i * 30, 300)).attr("x", v >= 0 ? mid : mid - len).attr("width", len);
      } else bar.attr("fill", C[c.color] || C.blue).attr("x", x0).attr("width", 0).transition().duration(T - 300).delay(Math.min(i * 30, 300)).attr("width", len); }); });
};
