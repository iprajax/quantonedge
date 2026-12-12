// clock path: a connected scatter that walks year by year through two measures (e.g. growth → x, inflation → y) — data:
// { xLabel, yLabel, unit: "%", xMid, yMid (dashed split lines, e.g. the medians), midNote?,
//   quads?: [topLeft, topRight, bottomLeft, bottomRight] names, points: [{ label: "2005", x, y }] (oldest first; the last is highlighted) }
R.clockpath = function (d, h) {
  const s = svg(h), pts = (d.points || []).map(p => ({ label: String(p.label), x: +p.x, y: +p.y })).filter(p => isFinite(p.x) && isFinite(p.y));
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough years to draw a path"); return; }
  const u = d.unit == null ? "%" : d.unit, f = v => (v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + u;
  const xm = d.xMid == null ? null : +d.xMid, ym = d.yMid == null ? null : +d.yMid;
  const pad = (a, b) => { const p = (b - a || 1) * 0.08; return [a - p, b + p]; };
  const x = d3.scaleLinear().domain(pad(...d3.extent(pts.map(p => p.x).concat(xm == null ? [] : [xm])))).nice().range([M.l - 10, W() - 10]);
  const y = d3.scaleLinear().domain(pad(...d3.extent(pts.map(p => p.y).concat(ym == null ? [] : [ym])))).nice().range([h - M.b, M.t + 12]);
  const r0 = M.l; M.l = M.l - 10;
  try { axes(s, x, y, h, { yFmt: v => v + u, xFmt: v => v + u, xTicks: 4, yTicks: 4, yLabel: d.yLabel, xLabel: d.xLabel }); } finally { M.l = r0; }
  const X0 = M.l - 10, X1 = W() - 10, Y0 = M.t + 12, Y1 = h - M.b;
  if (xm != null) s.append("line").attr("x1", x(xm)).attr("x2", x(xm)).attr("y1", Y0).attr("y2", Y1).attr("stroke", C.muted).attr("stroke-dasharray", "4 3").attr("stroke-opacity", .7);
  if (ym != null) s.append("line").attr("x1", X0).attr("x2", X1).attr("y1", y(ym)).attr("y2", y(ym)).attr("stroke", C.muted).attr("stroke-dasharray", "4 3").attr("stroke-opacity", .7);
  (d.quads || []).forEach((q, i) => { if (!q) return; const right = i % 2 === 1, low = i >= 2;
    s.append("text").attr("class", "lbl").style("font-size", "10px").style("font-style", "italic").attr("fill-opacity", .9)
      .attr("x", right ? X1 - 3 : X0 + 3).attr("y", low ? Y1 - 5 : Y0 + 8).attr("text-anchor", right ? "end" : "start").text(q); });
  const n = pts.length, op = i => 0.3 + 0.7 * i / (n - 1);
  const seg = s.append("g");
  pts.slice(1).forEach((p, i) => { const a = pts[i];
    seg.append("line").attr("x1", x(a.x)).attr("y1", y(a.y)).attr("x2", x(p.x)).attr("y2", y(p.y)).attr("stroke", C.blue).attr("stroke-width", 1.6).attr("stroke-opacity", op(i + 1)); });
  const last = pts[n - 1];
  s.selectAll("circle.p").data(pts).join("circle").attr("class", "p").attr("cx", p => x(p.x)).attr("cy", p => y(p.y)).attr("r", 3)
    .attr("fill", (p, i) => i === n - 1 ? C.saffron : C.blue).attr("fill-opacity", (p, i) => op(i)).attr("stroke", (p, i) => i === n - 1 ? C.text : "none").attr("stroke-width", 1.5)
    .on("click", (e, p) => showTip(`<b>${p.label}</b><br>${d.xLabel || "x"} ${f(p.x)}<br>${d.yLabel || "y"} ${f(p.y)}`, e.pageX, e.pageY))
    .filter((p, i) => i === n - 1).transition().duration(T).attr("r", 6);
  // year labels: the last, the first, then the most extreme points, skipping any that would collide
  const order = [n - 1, 0].concat(d3.range(1, n - 1).sort((a, b) => Math.hypot(x(pts[b].x) - x(last.x), y(pts[b].y) - y(last.y)) - Math.hypot(x(pts[a].x) - x(last.x), y(pts[a].y) - y(last.y))));
  const boxes = [];
  order.forEach(i => { const p = pts[i], tw = p.label.length * 6.2 + 4, right = x(p.x) + 6 + tw < X1;
    const bx = right ? x(p.x) + 5 : x(p.x) - 5 - tw, by = y(p.y) - 13;
    if (boxes.some(b => bx < b[0] + b[2] && bx + tw > b[0] && by < b[1] + 12 && by + 12 > b[1])) return;
    if (pts.some((q, j) => j !== i && x(q.x) > bx && x(q.x) < bx + tw && y(q.y) > by && y(q.y) < by + 12)) return;
    boxes.push([bx, by, tw]);
    s.append("text").attr("class", i === n - 1 ? "val" : "lbl").style("font-size", i === n - 1 ? "11px" : "10px").attr("x", right ? bx : bx + tw).attr("y", by + 10)
      .attr("text-anchor", right ? "start" : "end").style("pointer-events", "none").text(p.label); });
};
