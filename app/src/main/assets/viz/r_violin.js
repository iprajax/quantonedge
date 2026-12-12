// violin — how a value is spread inside each group (a year, a weekday…): one mirrored density shape per group,
// with a bar over its middle half and a dot at its median; the median is printed under each group.
// data: { unit?: "%", digits?: 2, xLabel, yLabel, cap?: number (top of the value axis: larger values are flagged with ▲, not drawn),
//   ref?: { value, label } (a dashed line, e.g. the latest reading),
//   groups: [{ label, values: [..], highlight?: true, n?, q1?, med?, q3?, max? }] }   (the statistics are worked out here when not given)
R.violin = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit == null ? "%" : d.unit, dg = d.digits == null ? 2 : d.digits, f = v => (+v).toFixed(dg) + unit;
  const given = (g, k, alt) => g[k] != null && isFinite(+g[k]) ? +g[k] : alt;
  const groups = (d.groups || []).map(g => {
    const v = (g.values || []).map(Number).filter(isFinite).sort(d3.ascending);
    return v.length < 5 ? null : { label: String(g.label), v, hot: !!g.highlight, n: given(g, "n", v.length), q1: given(g, "q1", d3.quantileSorted(v, .25)),
      med: given(g, "med", d3.quantileSorted(v, .5)), q3: given(g, "q3", d3.quantileSorted(v, .75)), max: given(g, "max", v[v.length - 1]), min: v[0] };
  }).filter(g => g);
  if (!groups.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough sessions to draw a distribution"); return; }
  const light = document.body.classList.contains("light"), paper = light ? "#F7F8FA" : "#11151E";
  const ref = d.ref && isFinite(+d.ref.value) ? { value: +d.ref.value, label: d.ref.label || "Latest" } : null;
  const hiAll = d3.max(groups, g => g.max), cap = isFinite(+d.cap) && +d.cap > 0 && +d.cap < hiAll ? +d.cap : hiAll, lo = Math.min(0, d3.min(groups, g => g.min));
  const top = ref ? 46 : 30, B = 52, bottom = h - B;
  const x = d3.scaleBand().domain(groups.map(g => g.label)).range([M.l, w - M.r]).padding(0.08);
  const y = d3.scaleLinear().domain([lo, cap]).range([bottom, top]);
  const b0 = M.b; M.b = B;
  try { axes(s, x, y, h, { yFmt: v => v + unit, yTicks: 5, yLabel: d.yLabel || "Value", xLabel: d.xLabel || "" }); } finally { M.b = b0; }
  if (ref) {
    const g = s.append("g").attr("transform", "translate(2,26)");
    g.append("line").attr("x2", 14).attr("y1", -4).attr("y2", -4).attr("stroke", C.saffron).attr("stroke-width", 1.8).attr("stroke-dasharray", "4 3");
    g.append("text").attr("class", "lbl").attr("x", 18).text(`${ref.label} ${f(ref.value)}`);
  }

  const half = x.bandwidth() / 2 * 0.94, steps = 44;
  groups.forEach((g, i) => {
    // Gaussian kernel density with Silverman's rule-of-thumb bandwidth, drawn up to the cap
    const sd = d3.deviation(g.v) || 0, bw = Math.max((cap - lo) / 200, 1.06 * sd * Math.pow(g.v.length, -0.2));
    const a = Math.max(lo, g.min - 2 * bw), b = Math.min(cap, g.max + 2 * bw), grid = d3.range(steps + 1).map(k => a + (b - a) * k / steps);
    const dens = grid.map(v => { let t = 0; for (const q of g.v) { const z = (v - q) / bw; if (z > -4 && z < 4) t += Math.exp(-0.5 * z * z); } return t; });
    const peak = d3.max(dens) || 1, col = g.hot ? C.saffron : C.blue, cx = x(g.label) + x.bandwidth() / 2;
    const shape = d3.area().y((v, k) => y(grid[k])).x0((v, k) => -half * dens[k] / peak).x1((v, k) => half * dens[k] / peak).curve(d3.curveBasis);
    const node = s.append("g").attr("transform", `translate(${cx},0) scale(0.01,1)`);
    node.append("path").datum(grid).attr("d", shape).attr("fill", col).attr("fill-opacity", g.hot ? .42 : .3).attr("stroke", col).attr("stroke-width", 1.2);
    node.transition().duration(T).delay(i * 70).attr("transform", `translate(${cx},0) scale(1,1)`);
    const clip = v => Math.min(cap, Math.max(lo, v));
    s.append("rect").attr("x", cx - 2.5).attr("width", 5).attr("rx", 2).attr("y", y(clip(g.q3))).attr("height", Math.max(1, y(clip(g.q1)) - y(clip(g.q3)))).attr("fill", C.text).attr("opacity", 0)
      .transition().duration(300).delay(T).attr("opacity", .8);
    s.append("circle").attr("cx", cx).attr("cy", y(clip(g.med))).attr("r", 0).attr("fill", paper).attr("stroke", C.text).attr("stroke-width", 1.6)
      .transition().duration(300).delay(T).attr("r", 3.4);
    if (g.max > cap) s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", cx).attr("y", top - 4).attr("text-anchor", "middle").text("▲" + g.max.toFixed(1));
    s.append("text").attr("class", "val").style("font-size", "10.5px").style("fill", g.hot ? C.saffron : null).attr("x", cx).attr("y", bottom + 30).attr("text-anchor", "middle").text(g.med.toFixed(dg));
    s.append("rect").attr("x", x(g.label)).attr("y", top - 12).attr("width", x.bandwidth()).attr("height", bottom - top + 44).attr("fill", "transparent")
      .on("click", () => showTip(`<b>${g.label}</b> · ${g.n} sessions<br>Median <b>${f(g.med)}</b><br>Middle half ${f(g.q1)} – ${f(g.q3)}<br>Highest ${f(g.max)}`, Math.max(4, Math.min(cx + 8, w - 170)), top + 60));
  });
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", M.l - 6).attr("y", bottom + 30).attr("text-anchor", "end").text("median");
  if (ref && ref.value >= lo && ref.value <= cap) s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", y(ref.value)).attr("y2", y(ref.value))
    .attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3").style("pointer-events", "none");
};
