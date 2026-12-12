// cone — a volatility cone: for each look-back window, how far the reading has ranged in its own history
// (light band = lowest to highest, darker band = middle half, dashed line = median) and where it is now (dots).
// data: { unit?: "%", digits?: 1, xLabel, yLabel, nowLabel?: "Now",
//   points: [{ label: "20d", min, p25, p50, p75, max, now, rank?: 0–100 (share of its history below now), note? }] }
// A dot is saffron when now is in the top quarter of its history, blue in the bottom quarter. Tap a column to read it.
R.cone = function (d, h) {
  const s = svg(h), w = W(), n = v => (v == null || v === "" || !isFinite(+v)) ? null : +v;
  const pts = (d.points || []).map(p => ({ label: String(p.label), min: n(p.min), p25: n(p.p25), p50: n(p.p50), p75: n(p.p75), max: n(p.max), now: n(p.now), rank: n(p.rank), note: p.note }))
    .filter(p => p.min != null && p.p25 != null && p.p50 != null && p.p75 != null && p.max != null);
  if (!pts.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history for a cone"); return; }
  const unit = d.unit == null ? "%" : d.unit, dg = d.digits == null ? 1 : d.digits, f = v => v.toFixed(dg) + unit;
  const light = document.body.classList.contains("light"), halo = light ? "rgba(247,248,250,.9)" : "rgba(17,21,30,.9)";

  // legend, wrapping to a second row when it has to
  let lx = 2, ly = 12;
  [[d.nowLabel || "Now", "now"], ["Median", "med"], ["Middle half", "mid"], ["Low to high", "all"]].forEach(([k, kind]) => {
    const g = s.append("g"), t = g.append("text").attr("class", "lbl").attr("x", 18).text(k), tw = 26 + t.node().getComputedTextLength();
    if (lx + tw > w - 2 && lx > 2) { lx = 2; ly += 15; }
    g.attr("transform", `translate(${lx},${ly})`);
    if (kind === "now") { g.append("line").attr("x2", 14).attr("y1", -4).attr("y2", -4).attr("stroke", C.text).attr("stroke-width", 2); g.append("circle").attr("cx", 7).attr("cy", -4).attr("r", 3.2).attr("fill", C.text); }
    else if (kind === "med") g.append("line").attr("x2", 14).attr("y1", -4).attr("y2", -4).attr("stroke", C.muted).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
    else g.append("rect").attr("y", -10).attr("width", 14).attr("height", 10).attr("rx", 2).attr("fill", C.blue).attr("opacity", kind === "mid" ? .42 : .16);
    lx += tw;
  });

  const top = ly + 22, bottom = h - M.b;
  const x = d3.scalePoint().domain(pts.map(p => p.label)).range([M.l, w - M.r]).padding(0.5);
  const vals = pts.flatMap(p => [p.min, p.max].concat(p.now == null ? [] : [p.now]));
  const y = d3.scaleLinear().domain(d3.extent(vals)).nice(5).range([bottom, top]);
  axes(s, x, y, h, { yFmt: v => v + unit, yTicks: 5, xValues: pts.map(p => p.label), yLabel: d.yLabel || "Volatility", xLabel: d.xLabel || "Look-back window" });
  s.select(".axl").attr("y", top - 10);

  const cx = p => x(p.label), band = (a, b) => d3.area().x(cx).y0(p => y(p[a])).y1(p => y(p[b])).curve(d3.curveMonotoneX);
  if (pts.length > 1) {
    s.append("path").datum(pts).attr("d", band("min", "max")).attr("fill", C.blue).attr("opacity", 0).transition().duration(T).attr("opacity", .16);
    s.append("path").datum(pts).attr("d", band("p25", "p75")).attr("fill", C.blue).attr("opacity", 0).transition().duration(T).delay(120).attr("opacity", .3);
    s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.muted).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3")
      .attr("d", d3.line().x(cx).y(p => y(p.p50)).curve(d3.curveMonotoneX));
  }
  // one whisker per window, so a single column still reads
  const col = s.selectAll("g.w").data(pts).join("g").attr("class", "w");
  col.append("line").attr("x1", cx).attr("x2", cx).attr("y1", p => y(p.max)).attr("y2", p => y(p.min)).attr("stroke", C.blue).attr("stroke-opacity", .45);
  col.append("line").attr("x1", p => cx(p) - 5).attr("x2", p => cx(p) + 5).attr("y1", p => y(p.max)).attr("y2", p => y(p.max)).attr("stroke", C.blue).attr("stroke-opacity", .6);
  col.append("line").attr("x1", p => cx(p) - 5).attr("x2", p => cx(p) + 5).attr("y1", p => y(p.min)).attr("y2", p => y(p.min)).attr("stroke", C.blue).attr("stroke-opacity", .6);

  const live = pts.filter(p => p.now != null), tone = p => p.rank == null ? C.text : p.rank >= 75 ? C.saffron : p.rank <= 25 ? C.blue : C.text;
  if (live.length > 1) {
    const path = s.append("path").datum(live).attr("fill", "none").attr("stroke", C.text).attr("stroke-width", 2).attr("d", d3.line().x(cx).y(p => y(p.now)));
    const len = path.node().getTotalLength();
    path.attr("stroke-dasharray", len).attr("stroke-dashoffset", len).transition().duration(T).attr("stroke-dashoffset", 0);
  }
  s.selectAll("circle.n").data(live).join("circle").attr("class", "n").attr("cx", cx).attr("cy", p => y(p.now)).attr("r", 0)
    .attr("fill", tone).attr("stroke", halo).attr("stroke-width", 1.5).transition().duration(300).delay((p, i) => T / 2 + i * 60).attr("r", 5);
  // the reading goes above its dot, or below when the dot sits at the top of the plot
  s.selectAll("text.nv").data(live).join("text").attr("class", "nv val").style("font-size", "10.5px").style("pointer-events", "none")
    .attr("text-anchor", "middle").attr("x", cx).attr("y", p => y(p.now) - 9 < top + 8 ? y(p.now) + 18 : y(p.now) - 9)
    .attr("stroke", halo).attr("stroke-width", 3).style("paint-order", "stroke").text(p => p.now.toFixed(dg))
    .attr("opacity", 0).transition().duration(300).delay(T).attr("opacity", 1);

  const rule = s.append("line").attr("y1", top).attr("y2", bottom).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0).style("pointer-events", "none");
  const step = pts.length > 1 ? x.step() : w - M.l - M.r;
  s.selectAll("rect.hit").data(pts).join("rect").attr("class", "hit").attr("x", p => cx(p) - step / 2).attr("y", top).attr("width", step).attr("height", bottom - top).attr("fill", "transparent")
    .on("click", (e, p) => {
      rule.attr("x1", cx(p)).attr("x2", cx(p)).style("opacity", 1);
      const rank = p.rank == null ? "" : `<br>Above ${Math.round(p.rank)}% of its history`;
      showTip(`<b>${p.label}</b>` + (p.now == null ? "" : ` · now <b>${f(p.now)}</b>`) + rank + `<br>Median ${f(p.p50)}<br>Middle half ${f(p.p25)} – ${f(p.p75)}<br>Low ${f(p.min)} · high ${f(p.max)}` + (p.note ? `<br>${p.note}` : ""),
        Math.max(4, Math.min(cx(p) + 10, w - 176)), top + 70);
    });
};
