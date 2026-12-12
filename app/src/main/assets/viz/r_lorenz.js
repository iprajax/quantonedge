// Lorenz curve — how unevenly a total is spread over its parts: parts sorted smallest to largest, their running share of
// the total (up) against their running share of the count (across). An equal split is the dashed diagonal.
// data: { xLabel, yLabel, equalLabel?: "Equal split",
//         series: [{ name, color?: "blue" | "saffron" | "violet", gini?: number printed in the legend,
//                    points: [{ label, share }] }] }   — share: that part's share of the total, any unit, any order
// The first series is shaded against the diagonal and its three largest parts are named. Tap a dot for a part.
R.lorenz = function (d, h) {
  const s = svg(h), w = W(), pal = [C.blue, C.saffron, C.violet];
  const series = (d.series || []).map((q, k) => {
    const pts = (q.points || []).map(p => ({ label: String(p.label == null ? "" : p.label), share: +p.share })).filter(p => isFinite(p.share)).sort((a, b) => a.share - b.share);
    const sum = d3.sum(pts, p => p.share); let c = 0;
    pts.forEach((p, i) => { c += p.share; p.n = i + 1; p.x = (i + 1) / pts.length * 100; p.y = c / sum * 100; p.pc = p.share / sum * 100; });
    return { name: String(q.name || ""), gini: q.gini == null || !isFinite(+q.gini) ? null : +q.gini, col: C[q.color] || pal[k % pal.length], pts, ok: pts.length > 1 && sum > 0 };
  }).filter(q => q.ok);
  if (!series.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Needs at least two parts to compare"); return; }
  const low = Math.min(0, d3.min(series, q => d3.min(q.pts, p => p.y)));
  const x = d3.scaleLinear().domain([0, 100]).range([M.l, w - M.r - 2]), y = d3.scaleLinear().domain([low, 100]).range([h - M.b, M.t + 8]);
  axes(s, x, y, h, { yFmt: v => v + "%", xFmt: v => v + "%", xTicks: 5, yTicks: 5, yLabel: d.yLabel || "Running share of the total (%)", xLabel: d.xLabel || "Parts, smallest to largest (%)" });
  s.append("line").attr("x1", x(0)).attr("y1", y(0)).attr("x2", x(100)).attr("y2", y(100)).attr("stroke", C.muted).attr("stroke-width", 1.2).attr("stroke-dasharray", "4 4");
  const path = q => [{ x: 0, y: 0 }].concat(q.pts), line = d3.line().x(p => x(p.x)).y(p => y(p.y));
  s.append("path").datum(path(series[0])).attr("fill", series[0].col).attr("fill-opacity", 0).attr("d", d3.area().x(p => x(p.x)).y0(p => y(p.x)).y1(p => y(p.y)))
    .transition().duration(T).attr("fill-opacity", .13);
  series.forEach((q, k) => {
    const p = s.append("path").datum(path(q)).attr("fill", "none").attr("stroke", q.col).attr("stroke-width", 2).attr("stroke-linejoin", "round").attr("d", line), len = p.node().getTotalLength();
    p.attr("stroke-dasharray", len).attr("stroke-dashoffset", len).transition().duration(T).attr("stroke-dashoffset", 0);
    const tap = (e, pt) => { e.stopPropagation(); showTip(`<b>${pt.label}</b> ${pt.pc.toFixed(1)}% · ${q.name}<br>smallest ${pt.n} of ${q.pts.length} together: ${pt.y.toFixed(1)}%`, Math.min(e.pageX, w - 200), e.pageY); };
    s.selectAll("circle.d" + k).data(q.pts).join("circle").attr("class", "d" + k).attr("cx", pt => x(pt.x)).attr("cy", pt => y(pt.y)).attr("r", k ? 2.6 : 3.2).attr("fill", q.col)
      .attr("opacity", 0).transition().duration(300).delay(T).attr("opacity", 1);
    s.selectAll("circle.t" + k).data(q.pts).join("circle").attr("class", "t" + k).attr("cx", pt => x(pt.x)).attr("cy", pt => y(pt.y)).attr("r", 10).attr("fill", "transparent").on("click", tap);
  });
  // legend in the corner the curves never reach
  const rowsL = series.map(q => [q.name + (q.gini == null ? "" : " · Gini " + q.gini.toFixed(2)), q.col, false]).concat([[d.equalLabel || "Equal split", C.muted, true]]);
  let legR = 0; const legB = M.t + 20 + (rowsL.length - 1) * 15;
  rowsL.forEach(([k, c, dash], i) => { const ly = M.t + 20 + i * 15;
    s.append("line").attr("x1", M.l + 8).attr("x2", M.l + 22).attr("y1", ly - 3.5).attr("y2", ly - 3.5).attr("stroke", c).attr("stroke-width", 2).attr("stroke-dasharray", dash ? "3 3" : null);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").style("pointer-events", "none").attr("x", M.l + 27).attr("y", ly).text(k);
    legR = Math.max(legR, M.l + 27 + t.node().getComputedTextLength()); });
  // the three largest parts of the first series, named left of the diagonal with a leader to their dot
  // (a name is left out where it would run into the one above it or into the legend)
  let lastY = -99;
  series[0].pts.slice(-3).reverse().forEach(pt => { const yy = y(pt.y) + 4, ex = Math.min(x(pt.x) - 7, x(pt.y) - 6); if (Math.abs(yy - lastY) < 13) return;
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").style("fill", C.text).style("pointer-events", "none").attr("x", ex).attr("y", yy).attr("text-anchor", "end").text(`${pt.label} ${pt.pc.toFixed(1)}%`);
    if (ex - t.node().getComputedTextLength() < legR + 4 && yy - 10 < legB + 2) { t.remove(); return; }
    lastY = yy;
    if (x(pt.x) - 5 - ex > 4) s.append("line").attr("x1", ex + 2).attr("x2", x(pt.x) - 5).attr("y1", yy - 4).attr("y2", yy - 4).attr("stroke", C.muted).attr("stroke-opacity", .7).attr("stroke-width", 1); });
};
