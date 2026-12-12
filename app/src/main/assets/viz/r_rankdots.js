// ranked dot ladder — one row per item, a dot per period on a shared axis — data: { unit: "%", xLabel, periods: ["1M","3M","1Y"], sortBy: 1,
//   rows: [{ label, values: [n per period], note? }] }   rows arrive ranked; the right column prints the sortBy value (green up / red down).
R.rankdots = function (d, h) {
  const s = svg(h), w = W(), periods = d.periods || [], k = Math.max(0, Math.min(periods.length - 1, +d.sortBy || 0)), unit = d.unit == null ? "%" : d.unit;
  const rows = (d.rows || []).filter(r => r && Array.isArray(r.values) && r.values.some(v => v != null && isFinite(+v)))
    .map(r => ({ ...r, values: r.values.map(v => v == null || !isFinite(+v) ? null : +v) }));
  if (!rows.length || !periods.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to rank"); return; }
  const cols = [C.violet, C.blue, C.saffron, C.pink], fmt = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + unit;
  const tick = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + unit;
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let n = t.length; while (n > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --n) + "…"); return probe.text(); };
  const names = rows.map(r => cut(String(r.label || ""))); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val"); let VW = 0; rows.forEach(r => { if (r.values[k] != null) { probe.text(fmt(r.values[k])); VW = Math.max(VW, probe.node().getComputedTextLength()); } }); probe.remove();
  // legend: one dot per period, the ranking period drawn larger
  let lx = 0; periods.forEach((p, i) => { s.append("circle").attr("cx", lx + 5).attr("cy", 7).attr("r", i === k ? 5.5 : 4).attr("fill", cols[i % cols.length]);
    const t = s.append("text").attr("class", "lbl").attr("x", lx + 13).attr("y", 11).style("font-weight", i === k ? 700 : null).text(p + (i === k ? " (rank)" : "")); lx += 26 + t.node().getComputedTextLength(); });
  const top = 22, bottom = 34, bh = (h - top - bottom) / rows.length, x0 = L + 10, x1 = w - VW - 10;
  const all = rows.flatMap(r => r.values.filter(v => v != null)).concat([0]);
  const x = d3.scaleLinear().domain(d3.extent(all)).nice(4).range([x0, x1]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).ticks(4).tickFormat(tick).tickSize(-(h - top - bottom)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", top).attr("y2", h - bottom).attr("stroke", C.muted).attr("stroke-opacity", .8);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 3).attr("text-anchor", "end").text(d.xLabel || "Value");
  const tipOf = (e, r) => showTip(`<b>${r.note || r.label}</b><br>` + periods.map((p, i) => `<span style="color:${cols[i % cols.length]}">●</span> ${p} <b>${r.values[i] == null ? "n/a" : fmt(r.values[i])}</b>`).join(" · "), Math.min(e.pageX, w - 230), e.pageY);
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, i) => `translate(0,${top + i * bh})`);
  g.append("rect").attr("width", w).attr("height", bh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", "lbl").attr("y", bh / 2 + 4).style("pointer-events", "none").text((r, i) => names[i]);
  g.each(function (r) {
    const row = d3.select(this), vs = r.values.filter(v => v != null), cy = bh / 2;
    row.append("line").attr("x1", x(d3.min(vs))).attr("x2", x(d3.max(vs))).attr("y1", cy).attr("y2", cy).attr("stroke", C.dim).attr("stroke-width", 1.5).style("pointer-events", "none");
    r.values.forEach((v, i) => { if (v == null) return;
      row.append("circle").attr("cx", x(0)).attr("cy", cy).attr("r", i === k ? 5.5 : 4).attr("fill", cols[i % cols.length]).attr("fill-opacity", i === k ? 1 : .8)
        .attr("stroke", i === k ? C.text : "none").attr("stroke-width", 1).on("click", e => tipOf(e, r)).transition().duration(T).attr("cx", x(v)); });
  });
  g.append("text").attr("class", "val").attr("x", w - 1).attr("text-anchor", "end").attr("y", bh / 2 + 4).style("pointer-events", "none")
    .attr("fill", r => r.values[k] == null ? C.muted : r.values[k] >= 0 ? C.green : C.red).text(r => r.values[k] == null ? "n/a" : fmt(r.values[k]));
};
