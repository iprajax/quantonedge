// ranked lollipops — data: { unit: "headlines", xLabel, legend?: [[label, colourName]],
//   items: [{ label, value, color?: "blue" | "violet" | …, tone?: −1…1 (red … grey … green, when no color), sub?: short text after the value, note?: tap text }] }
// One row per item, in the order given: a stem from zero and a dot at the value, the value (and sub) printed beside the dot.
R.lollipop = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).filter(i => isFinite(+i.value)).map(i => ({ ...i, value: +i.value }));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const toneCol = d3.scaleLinear().domain([-1, 0, 1]).range([C.red, C.dim, C.green]).clamp(true);
  const col = i => C[i.color] || (i.tone != null ? toneCol(+i.tone) : C.blue);
  const unit = d.unit || "", leg = d.legend || [], top = leg.length ? 22 : 6, axisH = 30;
  if (leg.length) { let x0 = 0; leg.forEach(([k, c]) => { s.append("circle").attr("cx", x0 + 5).attr("cy", 9).attr("r", 4.5).attr("fill", C[c] || c);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x0 + 13).attr("y", 13).text(k); x0 += t.node().getComputedTextLength() + 24; }); }
  // label column as wide as the longest label needs, at most 42% of the chart; value column as wide as the widest value
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.42);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = items.map(i => cut(String(i.label || ""))); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  const vtxt = i => String(Math.round(i.value * 100) / 100) + (i.sub ? " · " + i.sub : "");
  let VW = 0; items.forEach(i => { probe.text(vtxt(i)); VW = Math.max(VW, probe.node().getComputedTextLength()); }); probe.remove();
  const x = d3.scaleLinear().domain([Math.min(0, d3.min(items, i => i.value)), Math.max(1, d3.max(items, i => i.value))]).nice(4).range([L + 10, w - VW - 14]);
  const bh = (h - top - axisH) / items.length;
  const ticks = x.ticks(w < 400 ? 4 : 6).filter(v => Number.isInteger(v) || x.domain()[1] < 4);
  const gx = s.append("g").attr("transform", `translate(0,${h - axisH})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat(v => v).tickSize(-(h - top - axisH)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 3).attr("text-anchor", "end").text(d.xLabel || (unit ? unit : "Value"));
  const g = s.selectAll("g.r").data(items).join("g").attr("class", "r").attr("transform", (i, k) => `translate(0,${top + k * bh + bh / 2})`);
  g.append("text").attr("class", "lbl").attr("x", 0).attr("y", 4).text((i, k) => names[k]);
  g.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("stroke", col).attr("stroke-width", 2).attr("stroke-opacity", .75)
    .transition().duration(T).delay((i, k) => k * 40).attr("x2", i => x(i.value));
  g.append("circle").attr("cx", x(0)).attr("r", Math.max(3.5, Math.min(6.5, bh / 3))).attr("fill", col)
    .transition().duration(T).delay((i, k) => k * 40).attr("cx", i => x(i.value));
  g.append("text").attr("class", "val").style("font-size", "11.5px").attr("x", x(0) + 10).attr("y", 4).text(vtxt)
    .transition().duration(T).delay((i, k) => k * 40).attr("x", i => x(i.value) + 10);
  g.append("rect").attr("x", 0).attr("y", -bh / 2).attr("width", w).attr("height", bh).attr("fill", "transparent")
    .on("click", (e, i) => showTip(`<b>${i.label}</b> · ${i.value}${unit ? " " + unit : ""}${i.sub ? " · " + i.sub : ""}${i.note ? "<br>" + String(i.note).replace(/(.{1,40})(\s|$)/g, "$1<br>").replace(/<br>$/, "") : ""}`, Math.min(e.pageX, w - 210), e.pageY));
};
