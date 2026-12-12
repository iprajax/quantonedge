// fan — probability cone (Monte Carlo P10-P90, P25-P75 shaded bands + P50 median curve + target marker).
// data: { unit?: "inr"|"pct"|"num", xLabel?, yLabel?, target?: { value, label }, points: [{ x, p10, p25, p50, p75, p90 }] }
R.fan = function (d, h) {
  const s = svg(h), pts = (d.points || []).filter(p => isFinite(+p.x) && isFinite(+p.p50));
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough simulation points"); return; }
  const unit = d.unit || "inr";
  const fmt = unit === "inr" ? short : unit === "pct" ? pct : v => (+v).toFixed(1);
  const yFmt = unit === "inr" ? ax : unit === "pct" ? v => v + "%" : v => Math.round(v);
  const vals = pts.flatMap(p => [+p.p10, +p.p90]).concat(d.target && isFinite(+d.target.value) ? [+d.target.value] : []);
  const x = d3.scaleLinear().domain(d3.extent(pts, p => +p.x)).range([M.l, W() - M.r - 24]);
  const y = d3.scaleLinear().domain([Math.min(0, d3.min(vals)), d3.max(vals)]).nice().range([h - M.b, M.t + 14]);
  axes(s, x, y, h, { yFmt, xTicks: Math.min(6, pts.length), yLabel: d.yLabel || (unit === "inr" ? "Wealth (₹)" : "Value"), xLabel: d.xLabel || "Years" });

  // Outer P10-P90 & inner P25-P75 cones
  const aOuter = d3.area().x(p => x(+p.x)).y0(p => y(+p.p10)).y1(p => y(+p.p90)).curve(d3.curveMonotoneX);
  const aInner = d3.area().x(p => x(+p.x)).y0(p => y(+p.p25)).y1(p => y(+p.p75)).curve(d3.curveMonotoneX);
  s.append("path").datum(pts).attr("fill", C.blue).attr("fill-opacity", 0.14).attr("d", aOuter);
  s.append("path").datum(pts).attr("fill", C.blue).attr("fill-opacity", 0.24).attr("d", aInner);

  // Median line + upper/lower guide lines
  const ln = acc => d3.line().x(p => x(+p.x)).y(p => y(acc(p))).curve(d3.curveMonotoneX);
  s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.green).attr("stroke-width", 1.2).attr("stroke-dasharray", "3 3").attr("d", ln(p => +p.p90));
  s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.red).attr("stroke-width", 1.2).attr("stroke-dasharray", "3 3").attr("d", ln(p => +p.p10));
  const med = s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.blue).attr("stroke-width", 2.5).attr("d", ln(p => +p.p50));
  const L = med.node().getTotalLength();
  med.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(900).attr("stroke-dashoffset", 0);

  if (d.target && isFinite(+d.target.value)) {
    const ty = y(+d.target.value);
    s.append("line").attr("x1", M.l).attr("x2", W() - M.r - 24).attr("y1", ty).attr("y2", ty).attr("stroke", C.saffron).attr("stroke-dasharray", "4 4");
    s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("x", M.l + 4).attr("y", ty - 5).text(d.target.label || fmt(+d.target.value));
  }

  const last = pts[pts.length - 1], rx = x(+last.x) + 4;
  [[last.p90, "P90", C.green], [last.p50, "P50", C.blue], [last.p10, "P10", C.red]].forEach(([v, k, c]) => {
    s.append("text").attr("class", "tag").style("font-size", "9.5px").attr("fill", c).attr("x", rx).attr("y", y(+v) + 3).text(k);
  });
  legend(s, [["Median (P50)", C.blue, false], ["P25–P75", C.blue, true], ["P10–P90", C.muted, true]], M.t + 5);

  const rule = s.append("line").attr("y1", M.t + 12).attr("y2", h - M.b).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  s.append("rect").attr("x", M.l).attr("y", M.t).attr("width", W() - M.l - M.r).attr("height", h - M.t - M.b).attr("fill", "transparent")
    .on("pointermove pointerdown", e => {
      const xv = x.invert(d3.pointer(e)[0]);
      const p = pts[d3.bisector(q => +q.x).center(pts, xv)];
      rule.attr("x1", x(+p.x)).attr("x2", x(+p.x)).style("opacity", 1);
      showTip(`<b>Year ${p.x}</b><br>Bull P90: ${fmt(+p.p90)}<br>Median: <b>${fmt(+p.p50)}</b><br>Bear P10: ${fmt(+p.p10)}`, Math.min(x(+p.x), W() - 175), y(+p.p50));
    }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
