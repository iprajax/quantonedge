// dumbbell — two values per row joined by a bar: before → after, or one company against another —
// data: { aLabel: "Sep 2025", bLabel: "Sep 2026", unit: "%" | "pts" | "", mode: "change" | "compare", xLabel?, yLabel?,
//   items: [{ label, a, b, note? }] }
// mode "change": the hollow dot is a, the filled dot is b, coloured green when b > a and red when b < a; the right column prints b − a.
// mode "compare": a and b are two different things (two companies) in two fixed colours; the right column prints the gap b − a.
R.dumbbell = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).filter(i => i && isFinite(+i.a) && isFinite(+i.b)).map(i => ({ ...i, a: +i.a, b: +i.b }));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to compare"); return; }
  const unit = d.unit == null ? "%" : d.unit, compare = d.mode === "compare";
  const val = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)) + (unit === "%" ? "%" : "");
  const delta = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2);
  const colA = compare ? C.blue : C.muted, colB = i => compare ? C.saffron : i.b > i.a ? C.green : i.b < i.a ? C.red : C.blue;
  const top = 26, bottom = 34, rh = (h - top - bottom) / items.length;
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = items.map(i => cut(String(i.label || ""))); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val").text(d3.max(items, i => delta(i.b - i.a).length) > 5 ? "−00.00" : "−0.00"); const DW = probe.node().getComputedTextLength() + 6; probe.remove();
  const lo = Math.min(0, d3.min(items, i => Math.min(i.a, i.b))), hi = Math.max(0, d3.max(items, i => Math.max(i.a, i.b)));
  const x = d3.scaleLinear().domain(lo === hi ? [0, 1] : [lo, hi]).nice(4).range([L + 12, w - DW - 10]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).ticks(w < 400 ? 3 : 5).tickFormat(v => v + (unit === "%" ? "%" : "")).tickSize(-(h - top - bottom)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || (unit === "%" ? "Share (%)" : "Value"));
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", top - 6).attr("text-anchor", "end").text(compare ? (d.aLabel && d.bLabel && (d.aLabel + d.bLabel).length <= 14 ? d.bLabel + " − " + d.aLabel : "Gap") : "Change");
  // legend: what each end of the bar is
  let lx = 0;
  [[d.aLabel || "Before", colA, !compare], [d.bLabel || "After", compare ? C.saffron : C.text, false]].forEach(([k, c, hollow]) => {
    s.append("circle").attr("cx", lx + 5).attr("cy", 6).attr("r", 4.5).attr("fill", hollow ? "none" : c).attr("stroke", c).attr("stroke-width", 2);
    const t = s.append("text").attr("class", "lbl").attr("x", lx + 14).attr("y", 10).text(k); lx += 26 + t.node().getComputedTextLength(); });
  const tipOf = (e, i) => { e.stopPropagation(); showTip(`<b>${i.label}</b><br>${d.aLabel || "Before"} ${val(i.a)} → ${d.bLabel || "After"} <b>${val(i.b)}</b> (${delta(i.b - i.a)}${unit === "%" || unit === "pts" ? " pts" : ""})${i.note ? "<br>" + i.note : ""}`, Math.min(e.pageX, w - 200), e.pageY); };
  const g = s.selectAll("g.r").data(items).join("g").attr("class", "r").attr("transform", (i, k) => `translate(0,${top + k * rh})`);
  g.append("rect").attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", "lbl").attr("y", rh / 2 + 4).style("pointer-events", "none").text((i, k) => names[k]);
  const r = Math.max(3, Math.min(5.5, rh / 3.2)), cy = rh / 2;
  g.append("line").attr("x1", i => x(i.a)).attr("x2", i => x(i.a)).attr("y1", cy).attr("y2", cy).attr("stroke", colB).attr("stroke-width", Math.max(2, r * 0.8)).attr("stroke-opacity", .45)
    .style("pointer-events", "none").transition().duration(T).delay((i, k) => k * 40).attr("x2", i => x(i.b));
  g.append("circle").attr("cx", i => x(i.a)).attr("cy", cy).attr("r", r).attr("fill", compare ? colA : "none").attr("stroke", colA).attr("stroke-width", 2).style("pointer-events", "none");
  g.append("circle").attr("cx", i => x(i.a)).attr("cy", cy).attr("r", r).attr("fill", colB).style("pointer-events", "none")
    .transition().duration(T).delay((i, k) => k * 40).attr("cx", i => x(i.b));
  g.append("text").attr("class", "val").attr("x", w - 1).attr("y", rh / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none")
    .style("font-size", rh < 16 ? "10.5px" : null).style("fill", i => compare ? C.text : colB(i)).text(i => delta(i.b - i.a));
};
