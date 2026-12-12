// Pareto chart — bars from the largest down, plus a line for the running share of the whole (right axis, %) — data:
// { unit: "₹ Cr" | "" (what a bar measures), yLabel, xLabel, shareLabel?: "Running share (%)", total?: number (the whole the shares are taken of;
//   default = the sum of the bars), marks?: [50, 80] (share levels to rule off, drawn when they fall inside the scale), items: [{ label, value, note? }] }
// The left axis reads the bars, the right axis reads the line; the last point prints the share the bars add up to.
R.pareto = function (d, h) {
  const s = svg(h), w = W();
  const items = (d.items || []).map(i => ({ label: String(i.label == null ? "" : i.label), value: +i.value, note: i.note }))
    .filter(i => isFinite(i.value) && i.value > 0).sort((a, b) => b.value - a.value).slice(0, 16);
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to rank"); return; }
  const sum = d3.sum(items, i => i.value), total = +d.total > sum ? +d.total : sum;
  let run = 0; items.forEach(i => { run += i.value; i.share = i.value / total * 100; i.cum = run / total * 100; });
  const unit = d.unit || "", money = unit.indexOf("₹") >= 0, suffix = unit.replace("₹", "").trim();
  const num = v => v >= 100 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(v < 10 ? 2 : 1), full = v => (money ? "₹" : "") + num(v) + (suffix ? " " + suffix : "");
  const tick = v => (money ? "₹" : "") + (v >= 1e5 ? (v / 1e5).toFixed(1).replace(/\.0$/, "") + "L" : v >= 1e3 ? (v / 1e3).toFixed(v % 1e3 ? 1 : 0).replace(/\.0$/, "") + "K" : +v.toFixed(1));
  const one = v => v.toFixed(v < 10 ? 1 : 0) + "%";
  const L = 46, Rg = 40, top = 30, probe = s.append("text").attr("class", "lbl").style("font-size", "10px");
  const x = d3.scaleBand().domain(d3.range(items.length)).range([L, w - Rg]).padding(0.24);
  let widest = 0; items.forEach(i => { probe.text(i.label); widest = Math.max(widest, probe.node().getComputedTextLength()); }); probe.remove();
  const slant = widest > x.step() - 4, bottom = slant ? Math.min(74, 26 + widest * 0.64) : 36, base = h - bottom;
  const y = d3.scaleLinear().domain([0, items[0].value]).nice(4).range([base, top]);
  // the share scale stops a line short of the top, so the label over the end of the running line always has room
  const last = items[items.length - 1], yr = d3.scaleLinear().domain([0, total > sum ? last.cum : 100]).nice(4).range([base, top + 13]);
  const gy = s.append("g").attr("transform", `translate(${L},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(tick).tickSize(-(w - L - Rg)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -5);
  const gr = s.append("g").attr("transform", `translate(${w - Rg},0)`).call(d3.axisRight(yr).ticks(4).tickFormat(v => v + "%").tickSize(0));
  gr.select(".domain").remove(); gr.selectAll("text").attr("class", "lbl").attr("x", 5).style("fill", C.saffron);
  const yl = s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).style("fill", C.blue).text(d.yLabel || (unit ? `Value (${unit})` : "Value"));
  const sl = s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").style("fill", C.saffron).text(d.shareLabel || "Running share (%)");
  if (yl.node().getComputedTextLength() + sl.node().getComputedTextLength() + 12 > w) sl.attr("y", 21);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Largest first");
  s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", base).attr("y2", base).attr("stroke", C.line);
  (d.marks || []).map(Number).filter(m => m > 0 && m < yr.domain()[1]).forEach(m => {
    s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", yr(m)).attr("y2", yr(m)).attr("stroke", C.saffron).attr("stroke-dasharray", "4 4").attr("opacity", .55);
    s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("x", L + 4).attr("y", yr(m) - 4).text(m + "% of the whole"); });
  const tipOf = (e, i) => showTip(`<b>${i.label}</b> ${full(i.value)}<br>${one(i.share)} of the whole · running ${one(i.cum)}${i.note ? "<br>" + i.note : ""}`, Math.max(4, Math.min(e.pageX - 70, w - 210)), e.pageY - 10);
  const g = s.selectAll("g.b").data(items).join("g").attr("class", "b").attr("transform", (i, k) => `translate(${x(k)},0)`);
  g.append("rect").attr("x", -x.step() * 0.12).attr("width", x.step()).attr("y", top).attr("height", base - top).attr("fill", "transparent").on("click", tipOf);
  g.append("rect").attr("rx", Math.min(3, x.bandwidth() / 3)).attr("width", x.bandwidth()).attr("fill", C.blue).attr("opacity", .85).attr("y", base).attr("height", 0).on("click", tipOf)
    .transition().duration(T).delay((i, k) => k * 25).attr("y", i => y(i.value)).attr("height", i => Math.max(1, base - y(i.value)));
  g.append("text").attr("class", "lbl").style("font-size", "10px").attr("text-anchor", slant ? "end" : "middle")
    .attr("transform", slant ? `translate(${x.bandwidth() / 2 + 3},${base + 10}) rotate(-40)` : `translate(${x.bandwidth() / 2},${base + 14})`).text(i => i.label);
  const cx = k => x(k) + x.bandwidth() / 2, path = s.append("path").datum(items).attr("fill", "none").attr("stroke", C.saffron).attr("stroke-width", 2).style("pointer-events", "none")
    .attr("d", d3.line().x((i, k) => cx(k)).y(i => yr(i.cum)));
  const len = path.node().getTotalLength(); path.attr("stroke-dasharray", len).attr("stroke-dashoffset", len).transition().duration(T).attr("stroke-dashoffset", 0);
  s.selectAll("circle.c").data(items).join("circle").attr("class", "c").attr("cx", (i, k) => cx(k)).attr("cy", i => yr(i.cum)).attr("r", 0).attr("fill", C.saffron).style("pointer-events", "none")
    .transition().duration(250).delay((i, k) => 200 + k * 30).attr("r", 2.6);
  // the share the bars add up to, printed over the end of the line: a running share only rises, so nothing is drawn above and left of its last point
  if (last.cum < 99.95) s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("x", w - Rg - 4).attr("y", yr(last.cum) - 9).attr("text-anchor", "end").style("pointer-events", "none")
    .text(`${items.length > 1 ? "Top " + items.length : last.label} = ${one(last.cum)}`).attr("opacity", 0).transition().duration(300).delay(T).attr("opacity", 1);
};
