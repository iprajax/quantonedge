// histogram — return/risk distribution with VaR tail shading & vertical threshold markers.
// data: { xLabel?, yLabel?, xUnit?: "%", countLabel?: "sessions", bins: [{ x0, x1, count, tail?: bool }], markers?: [{ x, label, color? }] }
R.histogram = function (d, h) {
  const s = svg(h), bins = (d.bins || []).filter(b => isFinite(+b.x0) && isFinite(+b.x1) && isFinite(+b.count));
  if (!bins.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough observations"); return; }
  const u = d.xUnit == null ? "%" : d.xUnit;
  const xMin = d3.min(bins, b => +b.x0), xMax = d3.max(bins, b => +b.x1);
  const yMax = d3.max(bins, b => +b.count) || 1;
  const x = d3.scaleLinear().domain([xMin, xMax]).range([M.l, W() - M.r]);
  const y = d3.scaleLinear().domain([0, yMax * 1.15]).nice().range([h - M.b, M.t + 16]);
  axes(s, x, y, h, { xTicks: 5, yTicks: 3, xFmt: v => (+v).toFixed(1) + u, yFmt: v => Math.round(v), yLabel: d.yLabel || "Days", xLabel: d.xLabel || "Daily return" });

  s.selectAll("rect.hb").data(bins).join("rect").attr("class", "hb")
    .attr("x", b => x(+b.x0) + 1).attr("width", b => Math.max(2, x(+b.x1) - x(+b.x0) - 2))
    .attr("y", y(0)).attr("height", 0).attr("rx", 2)
    .attr("fill", b => b.tail ? C.red : C.blue).attr("fill-opacity", b => b.tail ? 0.78 : 0.62)
    .on("click", (e, b) => { e.stopPropagation(); showTip(`<b>${(+b.x0).toFixed(1)}${u} to ${(+b.x1).toFixed(1)}${u}</b><br>${b.count} ${d.countLabel || "sessions"}${b.tail ? " (tail risk)" : ""}`, Math.min(e.pageX, W() - 180), e.pageY); })
    .transition().duration(T).delay((_, i) => i * 20).attr("y", b => y(+b.count)).attr("height", b => Math.max(1, y(0) - y(+b.count)));

  (d.markers || []).forEach((m, i) => {
    if (!isFinite(+m.x)) return;
    const mx = x(+m.x), col = C[m.color] || C.saffron, right = mx > W() - 88;
    s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", M.t + 10).attr("y2", h - M.b).attr("stroke", col).attr("stroke-width", 1.8).attr("stroke-dasharray", "4 3");
    s.append("text").attr("class", "tag").attr("fill", col).attr("x", mx + (right ? -4 : 4)).attr("y", M.t + 8 + (i % 2) * 12).attr("text-anchor", right ? "end" : "start").text(m.label || "");
  });
};
