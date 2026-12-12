// payoff — options / risk-reward P&L curve with green profit zone, rose loss zone, spot & breakeven markers.
// data: { spot, spotLabel?, xLabel?, yLabel?, breakevens?: [number], points: [[price, pnl], ...] }
R.payoff = function (d, h) {
  const s = svg(h), pts = (d.points || []).map(p => ({ x: +p[0], y: +p[1] })).filter(p => isFinite(p.x) && isFinite(p.y)).sort((a, b) => a.x - b.x);
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No payoff curve points"); return; }
  const x = d3.scaleLinear().domain(d3.extent(pts, p => p.x)).range([M.l, W() - M.r]);
  const [yMin, yMax] = d3.extent(pts, p => p.y), yPad = (yMax - yMin || Math.abs(yMax) || 1) * 0.14;
  const y = d3.scaleLinear().domain([Math.min(0, yMin - yPad), Math.max(0, yMax + yPad)]).nice().range([h - M.b, M.t + 16]);
  axes(s, x, y, h, { xTicks: 4, yTicks: 4, xFmt: px, yFmt: ax, yLabel: d.yLabel || "P&L (₹)", xLabel: d.xLabel || "Underlying price (₹)" });

  const y0 = y(0);
  s.append("path").datum(pts).attr("fill", C.green).attr("fill-opacity", 0.18).attr("d", d3.area().x(p => x(p.x)).y0(y0).y1(p => y(Math.max(0, p.y))));
  s.append("path").datum(pts).attr("fill", C.red).attr("fill-opacity", 0.18).attr("d", d3.area().x(p => x(p.x)).y0(y0).y1(p => y(Math.min(0, p.y))));
  s.append("line").attr("x1", M.l).attr("x2", W() - M.r).attr("y1", y0).attr("y2", y0).attr("stroke", C.muted).attr("stroke-width", 1.2);

  const ln = s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.blue).attr("stroke-width", 2.2).attr("d", d3.line().x(p => x(p.x)).y(p => y(p.y)));
  const L = ln.node().getTotalLength();
  ln.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(750).attr("stroke-dashoffset", 0);

  if (isFinite(+d.spot)) {
    const sx = x(+d.spot);
    s.append("line").attr("x1", sx).attr("x2", sx).attr("y1", M.t + 12).attr("y2", h - M.b).attr("stroke", C.saffron).attr("stroke-dasharray", "3 3");
    s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("x", sx).attr("y", M.t + 8).attr("text-anchor", "middle").text(d.spotLabel || "Spot");
  }
  (d.breakevens || []).forEach(be => {
    if (!isFinite(+be)) return;
    const bx = x(+be);
    s.append("circle").attr("cx", bx).attr("cy", y0).attr("r", 4).attr("fill", C.text).attr("stroke", C.blue).attr("stroke-width", 1.5);
  });

  const dot = s.append("circle").attr("r", 4.5).attr("fill", C.blue).attr("stroke", "#fff").attr("stroke-width", 1.5).style("opacity", 0);
  s.append("rect").attr("x", M.l).attr("y", M.t).attr("width", W() - M.l - M.r).attr("height", h - M.t - M.b).attr("fill", "transparent")
    .on("pointermove pointerdown", e => {
      const p = pts[d3.bisector(q => q.x).center(pts, x.invert(d3.pointer(e)[0]))];
      dot.attr("cx", x(p.x)).attr("cy", y(p.y)).attr("fill", p.y >= 0 ? C.green : C.red).style("opacity", 1);
      showTip(`At <b>${px(p.x)}</b> · P&L <b>${short(p.y)}</b>`, Math.min(x(p.x), W() - 170), y(p.y));
    }).on("pointerleave", () => { dot.style("opacity", 0); hideTip(); });
};
