// relative rotation graph — data: { xLabel: "RS-Ratio", yLabel: "RS-Momentum", centre: 100,
//   points: [{ label, tail: [[ratio, momentum], …] (oldest → latest), dates?: ["2026-12-11", …], quadrant?, note? }] }
// Four quadrants around the centre (Leading top-right, Weakening bottom-right, Lagging bottom-left, Improving top-left);
// each item is a tail (dots coloured by the quadrant they were in, older ones fainter) ending in a labelled dot; with 3 items or fewer the tail start is dated. At most 12 labels (furthest from the centre first); tap any dot.
R.rrg = function (d, h) {
  const s = svg(h), c0 = d.centre == null ? 100 : +d.centre;
  const pts = (d.points || []).map(p => ({ ...p, tail: (p.tail || []).map(q => [+q[0], +q[1]]).filter(q => isFinite(q[0]) && isFinite(q[1])) })).filter(p => p.tail.length);
  if (!pts.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to rotate"); return; }
  const all = pts.flatMap(p => p.tail);
  const reach = k => Math.max(0.6, d3.max(all, q => Math.abs(q[k] - c0))) * 1.12;
  const ex = reach(0), ey = reach(1), top = M.t + 4, right = W() - 8, left = M.l - 14, bottom = h - M.b;
  const x = d3.scaleLinear().domain([c0 - ex, c0 + ex]).range([left, right]), y = d3.scaleLinear().domain([c0 - ey, c0 + ey]).range([bottom, top]);
  const quad = q => q[0] >= c0 ? (q[1] >= c0 ? "Leading" : "Weakening") : (q[1] >= c0 ? "Improving" : "Lagging");
  const qc = { Leading: C.green, Weakening: C.saffron, Lagging: C.red, Improving: C.blue };
  const mx = x(c0), my = y(c0);
  [["Improving", left, top, mx - left, my - top], ["Leading", mx, top, right - mx, my - top], ["Lagging", left, my, mx - left, bottom - my], ["Weakening", mx, my, right - mx, bottom - my]]
    .forEach(([k, a, b, w, hh]) => s.append("rect").attr("x", a).attr("y", b).attr("width", w).attr("height", hh).attr("fill", qc[k]).attr("fill-opacity", 0.07));
  const f1 = v => (+v).toFixed(1);
  const gx = s.append("g").attr("transform", `translate(0,${bottom})`).call(d3.axisBottom(x).ticks(4).tickFormat(f1).tickSize(4));
  gx.select(".domain").attr("stroke", C.line); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  const gy = s.append("g").attr("transform", `translate(${left},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(f1).tickSize(-(right - left)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .4).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -4);
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text((d.yLabel || "RS-Momentum") + " ↑");
  s.append("text").attr("class", "axl").attr("x", W() - 2).attr("y", h - 4).attr("text-anchor", "end").text((d.xLabel || "RS-Ratio") + " →");
  s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", top).attr("y2", bottom).attr("stroke", C.muted).attr("stroke-opacity", .6);
  s.append("line").attr("x1", left).attr("x2", right).attr("y1", my).attr("y2", my).attr("stroke", C.muted).attr("stroke-opacity", .6);
  const tag = (t, a, b, anchor) => s.append("text").attr("class", "axl").style("font-size", "10px").style("fill", qc[t]).attr("x", a).attr("y", b).attr("text-anchor", anchor).text(t.toUpperCase());
  tag("Improving", left + 4, top + 11, "start"); tag("Leading", right - 4, top + 11, "end"); tag("Lagging", left + 4, bottom - 5, "start"); tag("Weakening", right - 4, bottom - 5, "end");

  const tipAt = (e, p, k) => { const q = p.tail[k], dt = (p.dates || [])[k];
    showTip(`<b>${p.label}</b> · ${quad(q)}${dt ? " · " + dt : ""}<br>RS-Ratio <b>${f1(q[0])}</b> · RS-Momentum <b>${f1(q[1])}</b>${k === p.tail.length - 1 && p.note ? "<br>" + p.note : ""}`, Math.min(e.pageX, W() - 200), e.pageY - 30); };
  const line = d3.line().x(q => x(q[0])).y(q => y(q[1])).curve(d3.curveCatmullRom.alpha(0.5));
  pts.forEach((p, i) => {
    const col = qc[quad(p.tail[p.tail.length - 1])], g = s.append("g");
    if (p.tail.length > 1) {
      const path = g.append("path").datum(p.tail).attr("fill", "none").attr("stroke", col).attr("stroke-width", 1.6).attr("stroke-opacity", .55).attr("d", line);
      const L = path.node().getTotalLength(); path.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(T).delay(i * 25).attr("stroke-dashoffset", 0);
    }
    p.tail.slice(0, -1).forEach((q, k) => g.append("circle").attr("cx", x(q[0])).attr("cy", y(q[1])).attr("r", pts.length > 3 ? 2.2 : 3).attr("fill", qc[quad(q)]).attr("fill-opacity", .3 + .6 * k / p.tail.length)
      .on("click", e => { e.stopPropagation(); tipAt(e, p, k); }));
    if (pts.length <= 3 && p.tail.length > 2 && p.dates && p.dates[0]) { const q = p.tail[0];
      s.append("text").attr("class", "lbl").style("font-size", "10px").style("pointer-events", "none").attr("x", Math.min(x(q[0]) + 5, right - 60)).attr("y", Math.max(y(q[1]) - 6, top + 24))
        .text("start " + d3.timeFormat("%d %b")(new Date(p.dates[0]))); }
    const hd = p.tail[p.tail.length - 1];
    g.append("circle").attr("cx", x(hd[0])).attr("cy", y(hd[1])).attr("r", 0).attr("fill", col).attr("stroke", C.text).attr("stroke-width", 1)
      .on("click", e => { e.stopPropagation(); tipAt(e, p, p.tail.length - 1); })
      .transition().duration(300).delay(T * .6 + i * 25).attr("r", pts.length > 6 ? 4.5 : 5.5);
  });
  // labels beside the heads: try right, left, above, below; skip one that would cover another label or head
  const heads = pts.map(p => { const q = p.tail[p.tail.length - 1]; return { p, hx: x(q[0]), hy: y(q[1]), far: Math.hypot((q[0] - c0) / ex, (q[1] - c0) / ey) }; });
  const boxes = heads.map(o => [o.hx - 5, o.hy - 5, o.hx + 5, o.hy + 5]), hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const probe = s.append("text").attr("class", "val").style("font-size", "10.5px");
  let shown = 0;
  heads.slice().sort((a, b) => b.far - a.far).forEach(o => {
    if (shown >= 12) return;
    const t = String(o.p.label || ""); probe.text(t); const w = probe.node().getComputedTextLength() + 2;
    const spots = [[o.hx + 7, o.hy - 6], [o.hx - 7 - w, o.hy - 6], [o.hx - w / 2, o.hy - 19], [o.hx - w / 2, o.hy + 7]];
    const ok = spots.map(([a, b]) => [a, b, a + w, b + 12]).find(bx => bx[0] >= left + 1 && bx[2] <= right - 1 && bx[1] >= top && bx[3] <= bottom - 1 && !boxes.some(b => hit(bx, b) && !(b[0] === o.hx - 5 && b[1] === o.hy - 5)));
    if (!ok) return;
    boxes.push(ok); shown++;
    s.append("text").attr("class", "val").style("font-size", "10.5px").style("pointer-events", "none").attr("x", ok[0] + 1).attr("y", ok[1] + 10).text(t)
      .attr("opacity", 0).transition().delay(T).duration(250).attr("opacity", 1);
  });
  probe.remove();
};
