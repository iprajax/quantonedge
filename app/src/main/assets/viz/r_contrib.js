// contribution bridge — how the parts add up to a total: horizontal bars, each starting where the one above ended.
// data: { unit: "pts" | "%" | "" (named in xLabel; "%" is also printed after each value), digits, xLabel, yLabel,
//         total: { label, value }, ref?: { label (printed as given, e.g. "Nifty 50 +3.2%"), value },
//         items: [{ label, value, note?: extra text for the tap tip }] }   — drawn in the order given
// Green bars add, red bars take away; thin links carry the running total down to the next bar. The last (blue) bar is the
// total, drawn from zero. A dashed line marks ref. The running total is on the bottom axis, each part's value at the right.
R.contrib = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).map(i => ({ label: String(i.label == null ? "" : i.label), value: +i.value, note: i.note })).filter(i => isFinite(i.value));
  const total = d.total && isFinite(+d.total.value) ? { label: String(d.total.label || "Total"), value: +d.total.value, total: true } : null;
  if (!items.length || !total) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to add up"); return; }
  const dg = d.digits == null ? 2 : +d.digits, unit = d.unit || "", ref = d.ref && isFinite(+d.ref.value) ? { label: String(d.ref.label || ""), value: +d.ref.value } : null;
  const fmt = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(dg) + (unit === "%" ? "%" : ""), full = v => fmt(v) + (unit && unit !== "%" ? " " + unit : "");
  let run = 0; items.forEach(i => { i.from = run; run += i.value; i.to = run; });
  total.from = 0; total.to = total.value;
  const rows = items.concat([total]), top = 22, bottom = 36, bh = (h - top - bottom) / rows.length, bar = Math.max(4, Math.min(14, bh - 6));
  // label column: as wide as the longest name needs, never more than 30% of the chart; value column: the widest value
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(r.label)); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val").text(rows.map(r => fmt(r.value)).sort((a, b) => b.length - a.length)[0]); const VW = probe.node().getComputedTextLength() + 8; probe.remove();
  const ends = rows.flatMap(r => [r.from, r.to]).concat(ref ? [ref.value] : []), lo = Math.min(0, d3.min(ends)), hi = Math.max(0, d3.max(ends));
  const x = d3.scaleLinear().domain(lo === hi ? [0, 1] : [lo, hi]).nice(4).range([L + 10, w - VW - 6]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).ticks(w < 400 ? 4 : 5).tickFormat(v => (v < 0 ? "−" : "") + +Math.abs(v).toFixed(4)).tickSize(-(h - top - bottom)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", top).attr("y2", h - bottom).attr("stroke", C.muted).attr("stroke-opacity", .7);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Part");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || (unit ? `Running total (${unit})` : "Running total"));
  if (ref) {
    s.append("line").attr("x1", x(ref.value)).attr("x2", x(ref.value)).attr("y1", top - 4).attr("y2", h - bottom).attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").style("fill", C.saffron).attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text(ref.label);
    const rx = w - 2 - t.node().getComputedTextLength() - 5; s.append("line").attr("x1", rx - 14).attr("x2", rx).attr("y1", 6).attr("y2", 6).attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
  }
  const mid = k => top + k * bh + bh / 2, col = r => r.total ? C.blue : r.value >= 0 ? C.green : C.red;
  // links: the running total after each bar, carried down to the bar below
  s.selectAll("line.k").data(items).join("line").attr("class", "k").attr("x1", r => x(r.to)).attr("x2", r => x(r.to)).attr("y1", (r, k) => mid(k) - bar / 2).attr("y2", (r, k) => mid(k + 1) + bar / 2)
    .attr("stroke", C.muted).attr("stroke-opacity", 0).transition().duration(300).delay(T).attr("stroke-opacity", .55);
  s.append("line").attr("x1", 0).attr("x2", w).attr("y1", top + items.length * bh).attr("y2", top + items.length * bh).attr("stroke", C.line);
  const tipOf = (e, r) => showTip(`<b>${r.label}</b> ${full(r.value)}` + (r.total ? (ref ? `<br>${ref.label}` : "") : (r.note ? `<br>${r.note}` : "") + `<br>running total ${full(r.to)}`), Math.min(e.pageX, w - 190), e.pageY);
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, k) => `translate(0,${top + k * bh})`);
  g.append("rect").attr("x", 0).attr("width", w).attr("height", bh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", r => r.total ? "val" : "lbl").attr("y", bh / 2 + 4).style("pointer-events", "none").text((r, k) => names[k]);
  g.append("rect").attr("rx", 3).attr("y", (bh - bar) / 2).attr("height", bar).attr("x", r => x(r.from)).attr("width", 0).attr("fill", col).on("click", tipOf)
    .transition().duration(T).delay((r, k) => Math.min(k * 30, 360)).attr("x", r => x(Math.min(r.from, r.to))).attr("width", r => Math.max(1.5, Math.abs(x(r.to) - x(r.from))));
  g.append("text").attr("class", "val").attr("x", w).attr("text-anchor", "end").attr("y", bh / 2 + 4).style("pointer-events", "none").style("font-size", bh < 15 ? "10px" : null)
    .style("fill", r => r.total ? C.text : col(r)).text(r => fmt(r.value));
};
