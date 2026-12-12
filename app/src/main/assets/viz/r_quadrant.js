// quadrant — 4-quadrant strategic decision matrix (Risk vs Return, RRG Rotation, Valuation vs Growth, etc.).
// data: { xLabel, yLabel, xUnit?, yUnit?, xMid?, yMid?, quads?: [TL, TR, BL, BR], points: [{ label, x, y, size?, color?, note? }] }
R.quadrant = function (d, h) {
  const s = svg(h), pts = (d.points || []).filter(p => isFinite(+p.x) && isFinite(+p.y));
  if (!pts.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough points to map"); return; }
  const xs = pts.map(p => +p.x), ys = pts.map(p => +p.y);
  const xm = d.xMid != null ? +d.xMid : d3.median(xs), ym = d.yMid != null ? +d.yMid : d3.median(ys);
  const span = (vals, mid) => { const lo = Math.min(d3.min(vals), mid), hi = Math.max(d3.max(vals), mid), p = (hi - lo || Math.abs(hi) || 1) * 0.18; return [lo - p, hi + p]; };
  const top = M.t + 8, right = W() - M.r - 4;
  const x = d3.scaleLinear().domain(span(xs, xm)).nice().range([M.l + 4, right]);
  const y = d3.scaleLinear().domain(span(ys, ym)).nice().range([h - M.b - 4, top]);
  const uf = u => v => (v < 0 ? "−" : "") + (Math.abs(v) >= 100 ? Math.round(Math.abs(v)) : +Math.abs(v).toFixed(1)) + (u || "");

  // Subtle quadrant washes (Top-Right green sweet spot, Bottom-Left rose caution)
  const mx = x(xm), my = y(ym), x0 = M.l + 4, y1 = h - M.b - 4;
  s.append("rect").attr("x", mx).attr("y", top).attr("width", Math.max(0, right - mx)).attr("height", Math.max(0, my - top)).attr("fill", C.green).attr("fill-opacity", 0.06);
  s.append("rect").attr("x", x0).attr("y", my).attr("width", Math.max(0, mx - x0)).attr("height", Math.max(0, y1 - my)).attr("fill", C.red).attr("fill-opacity", 0.05);
  axes(s, x, y, h, { yFmt: uf(d.yUnit), xFmt: uf(d.xUnit), xTicks: 4, yLabel: d.yLabel || "Y", xLabel: d.xLabel || "X" });

  // Midpoint crosshairs + corner quadrant tags
  s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", top).attr("y2", y1).attr("stroke", C.muted).attr("stroke-dasharray", "3 3").attr("stroke-opacity", 0.65);
  s.append("line").attr("x1", x0).attr("x2", right).attr("y1", my).attr("y2", my).attr("stroke", C.muted).attr("stroke-dasharray", "3 3").attr("stroke-opacity", 0.65);
  const q = d.quads || ["IMPROVING", "LEADERS", "LAGGING", "WEAKENING"];
  s.append("text").attr("class", "axl").style("font-size", "9.5px").attr("x", x0 + 6).attr("y", top + 12).text(q[0] || "");
  s.append("text").attr("class", "axl").style("font-size", "9.5px").style("fill", C.green).attr("x", right - 4).attr("y", top + 12).attr("text-anchor", "end").text(q[1] || "");
  s.append("text").attr("class", "axl").style("font-size", "9.5px").style("fill", C.red).attr("x", x0 + 6).attr("y", y1 - 6).text(q[2] || "");
  s.append("text").attr("class", "axl").style("font-size", "9.5px").attr("x", right - 4).attr("y", y1 - 6).attr("text-anchor", "end").text(q[3] || "");

  const maxS = d3.max(pts, p => p.size || 0) || 1, rr = d3.scaleSqrt().domain([0, maxS]).range([5, 13]);
  const rad = p => p.size ? rr(p.size) : 6.5;
  const col = p => C[p.color] || (+p.x >= xm && +p.y >= ym ? C.green : +p.x < xm && +p.y < ym ? C.red : C.blue);
  s.selectAll("circle.qp").data(pts).join("circle").attr("class", "qp")
    .attr("cx", p => x(+p.x)).attr("cy", p => y(+p.y)).attr("r", 0)
    .attr("fill", col).attr("fill-opacity", 0.58).attr("stroke", col).attr("stroke-width", 1.5)
    .on("click", (e, p) => { e.stopPropagation(); showTip(`<b>${p.label}</b><br>${d.xLabel || "X"}: <b>${uf(d.xUnit)(+p.x)}</b><br>${d.yLabel || "Y"}: <b>${uf(d.yUnit)(+p.y)}</b>${p.note ? "<br>" + p.note : ""}`, Math.min(e.pageX, W() - 190), e.pageY - 24); })
    .transition().duration(T).delay((_, i) => i * 35).attr("r", rad);

  // Clean non-overlapping labels
  const used = [];
  pts.slice(0, 14).forEach(p => {
    const t = (p.label || "").slice(0, 12), r = rad(p), px0 = x(+p.x), py0 = y(+p.y);
    const lx = px0 + r + 3 > right - 46 ? px0 - r - 3 : px0 + r + 3;
    const anc = px0 + r + 3 > right - 46 ? "end" : "start";
    const box = [anc === "start" ? lx : lx - t.length * 6, py0 - 6, anc === "start" ? lx + t.length * 6 : lx, py0 + 6];
    if (used.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
    used.push(box);
    s.append("text").attr("class", "val").style("font-size", "10px").attr("x", lx).attr("y", py0 + 3.5).attr("text-anchor", anc).text(t);
  });
};
