// annotated price line — data: { t: ["2025-12-12", …], v: [closes], unit: "₹" | "", yLabel, xLabel,
//   events: [{ t, n (number on the flag), label, text, color: palette name, group?, move?: % change after it }],
//   rug: [{ t, label }] (minor events, drawn as ticks along the bottom), hi: { t, v }, lo: { t, v } }
// Numbered flags sit in a lane above the plot, each joined to the line on its date by a dashed stem.
R.annotline = function (d, h) {
  const s = svg(h), w = W(), day = d3.timeParse("%Y-%m-%d"), nice = d3.timeFormat("%d %b %Y");
  const pts = (d.t || []).map((t, i) => ({ t: day(String(t).slice(0, 10)), v: +(d.v || [])[i] })).filter(p => p.t && isFinite(p.v) && p.v > 0);
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No price history"); return; }
  const unit = d.unit == null ? "₹" : d.unit, money = v => unit === "₹" ? px(v) : (+v).toFixed(2);
  const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + "%";
  const lane = 36, top = M.t + lane, bot = M.b;
  const x = d3.scaleTime().domain(d3.extent(pts, p => p.t)).range([M.l, w - M.r]);
  const lo = d3.min(pts, p => p.v), hi = d3.max(pts, p => p.v), pad = (hi - lo || hi) * 0.06;
  const y = d3.scaleLinear().domain([lo - pad * 2.5, hi + pad]).nice().range([h - bot, top]);   // room under the low for the rug
  axes(s, x, y, h, { xTicks: w < 420 ? 4 : 6, xFmt: dateFmt(pts), yFmt: unit === "₹" ? ax : v => v, yLabel: d.yLabel || "Price", xLabel: d.xLabel || "Date" });
  const near = t => { const i = d3.bisector(p => p.t).center(pts, t); return pts[Math.max(0, Math.min(pts.length - 1, i))]; };

  s.append("path").datum(pts).attr("fill", C.blue).attr("fill-opacity", .08)
    .attr("d", d3.area().x(p => x(p.t)).y0(h - bot).y1(p => y(p.v)).curve(d3.curveMonotoneX));
  drawLine(s, pts, x, y, p => p.v, C.blue);

  // minor events: ticks along the bottom of the plot
  const rug = (d.rug || []).map(r => ({ ...r, t: day(String(r.t || "").slice(0, 10)) })).filter(r => r.t && r.t >= pts[0].t && r.t <= pts[pts.length - 1].t);
  s.selectAll("line.rug").data(rug).join("line").attr("class", "rug").attr("x1", r => x(r.t)).attr("x2", r => x(r.t)).attr("y1", h - bot - 1).attr("y2", h - bot - 1)
    .attr("stroke", C.muted).attr("stroke-opacity", .7).attr("stroke-width", 1.5).transition().duration(T).attr("y2", h - bot - 8);

  // the year's high and low
  const notes = [];
  [[d.hi, "High", -8], [d.lo, "Low", 14]].forEach(([m, k, dy]) => {
    if (!m || !isFinite(+m.v)) return; const t = day(String(m.t).slice(0, 10)); if (!t) return;
    const cx = x(t), cy = y(+m.v), right = cx > w - 90;
    s.append("circle").attr("cx", cx).attr("cy", cy).attr("r", 3).attr("fill", C.text);
    notes.push({ cy, el: s.append("text").attr("class", "lbl").style("font-size", "10px").style("paint-order", "stroke").attr("stroke", C.bg).attr("stroke-width", 3)
      .attr("x", right ? cx - 5 : cx + 5).attr("y", cy + dy).attr("text-anchor", right ? "end" : "start").text(k + " " + money(+m.v)) });
  });

  // numbered flags in two staggered rows, so near neighbours do not overlap
  const ev = (d.events || []).map(e => ({ ...e, t: day(String(e.t || "").slice(0, 10)) })).filter(e => e.t && e.t >= pts[0].t && e.t <= pts[pts.length - 1].t).sort((a, b) => a.t - b.t);
  const lastX = [-1e9, -1e9];
  ev.forEach(e => { const ex = x(e.t); e.row = ex - lastX[0] >= 19 ? 0 : ex - lastX[1] >= 19 ? 1 : (lastX[0] <= lastX[1] ? 0 : 1); lastX[e.row] = ex; e.cx = ex; e.cy = M.t + 9 + e.row * 18; });
  // a high/low note that would sit under a numbered flag moves below its point instead
  notes.forEach(n => { const b = n.el.node().getBBox();
    if (ev.some(e => e.cx + 9 > b.x && e.cx - 9 < b.x + b.width && e.cy + 9 > b.y && e.cy - 9 < b.y + b.height)) n.el.attr("y", n.cy + 14); });
  const col = e => C[e.color] || C.saffron;
  const tipOf = e => `<b>#${e.n} ${e.label}</b> · ${nice(e.t)}${e.move != null ? "<br>Next session: <b>" + sign(+e.move) + "</b>" : ""}<br>${String(e.text || "").slice(0, 60)}`;
  const g = s.selectAll("g.flag").data(ev).join("g").attr("class", "flag").style("cursor", "pointer")
    .on("click", (e, k) => { e.stopPropagation(); showTip(tipOf(k), Math.min(e.pageX, w - 200), e.pageY + 20); });
  g.append("line").attr("x1", e => e.cx).attr("x2", e => e.cx).attr("y1", e => e.cy + 8).attr("y2", e => e.cy + 8).attr("stroke", col).attr("stroke-opacity", .75).attr("stroke-dasharray", "2 2")
    .transition().duration(T).delay((e, i) => 200 + i * 40).attr("y2", e => y(near(e.t).v));
  g.append("circle").attr("cx", e => e.cx).attr("cy", e => y(near(e.t).v)).attr("r", 0).attr("fill", col).transition().duration(T).delay((e, i) => 200 + i * 40).attr("r", 3);
  g.append("circle").attr("cx", e => e.cx).attr("cy", e => e.cy).attr("r", 8.5).attr("fill", col).attr("stroke", C.bg).attr("stroke-opacity", .25)
    .attr("opacity", 0).transition().duration(T / 2).delay((e, i) => 200 + i * 40).attr("opacity", 1);
  g.append("text").attr("x", e => e.cx).attr("y", e => e.cy + 3.5).attr("text-anchor", "middle").style("font-size", "10px").style("font-weight", 700)
    .style("fill", e => ["text", "muted"].indexOf(e.color) >= 0 ? (document.body.classList.contains("light") ? "#fff" : "#0F172A") : "#fff").text(e => e.n);

  // tap anywhere on the plot for the close that day
  s.append("rect").attr("x", M.l).attr("y", top).attr("width", w - M.l - M.r).attr("height", h - top - bot).attr("fill", "transparent").lower()
    .on("click", e => { const p = near(x.invert(d3.pointer(e)[0])); showTip(`${nice(p.t)}<br>Close <b>${money(p.v)}</b>`, e.pageX, e.pageY); });
  notes.forEach(n => n.el.raise());     // above the flags' dashed lines
};
