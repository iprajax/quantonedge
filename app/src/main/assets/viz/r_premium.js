// premium / discount to NAV by day — data: { t: ["2026-01-02", …], v: [% per day], yLabel, xLabel, above: "above NAV", below: "below", median?: number }
// One thin bar per day from the zero line (saffron above, blue below), a dashed median line, the day counts on top, tap a day to read it.
R.premium = function (d, h) {
  const s = svg(h), w = W(), V = d.v || [];
  const pts = (d.t || []).map((t, i) => ({ t: new Date(t), v: +V[i] })).filter(p => !isNaN(p.t) && isFinite(p.v));
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough days with both price and NAV"); return; }
  const up = pts.filter(p => p.v > 0).length, dn = pts.filter(p => p.v < 0).length, med = d.median != null && isFinite(+d.median) ? +d.median : null;
  const f = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%";
  const keys = [[`${up} days ${d.above || "above"}`, C.saffron, false], [`${dn} ${d.below || "below"}`, C.blue, false]].concat(med != null ? [["median " + f(med), C.violet, true]] : []);
  let lx = 2, row = 0; const ly = 26;
  keys.forEach(([k, c, dash]) => { const tt = s.append("text").attr("class", "lbl").style("font-size", "11px").text(k), tw = tt.node().getComputedTextLength();
    if (lx + 18 + tw > w - 2 && lx > 2) { lx = 2; row++; }
    s.append("line").attr("x1", lx).attr("x2", lx + 14).attr("y1", ly - 4 + row * 14).attr("y2", ly - 4 + row * 14).attr("stroke", c).attr("stroke-width", dash ? 1.5 : 4).attr("stroke-dasharray", dash ? "3 2" : null);
    tt.attr("x", lx + 18).attr("y", ly + row * 14); lx += 28 + tw; });
  const top = ly + 14 + row * 14, lo = Math.min(0, d3.min(pts, p => p.v)), hi = Math.max(0, d3.max(pts, p => p.v));
  const x = d3.scaleTime().domain(d3.extent(pts, p => p.t)).range([M.l + 2, w - M.r - 2]), y = d3.scaleLinear().domain(lo === hi ? [-1, 1] : [lo, hi]).nice(4).range([h - M.b, top]);
  axes(s, x, y, h, { yFmt: v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%", xFmt: dateFmt(pts), xTicks: Math.max(2, Math.min(5, Math.floor((w - M.l) / 70))), yLabel: d.yLabel || "Price vs NAV (%)", xLabel: d.xLabel || "Date" });
  const bw = Math.max(1, Math.min(4, (w - M.l - M.r) / pts.length - 0.6));
  s.selectAll("rect.p").data(pts).join("rect").attr("class", "p").attr("x", p => x(p.t) - bw / 2).attr("width", bw).attr("y", y(0)).attr("height", 0)
    .attr("fill", p => p.v >= 0 ? C.saffron : C.blue).attr("fill-opacity", .85)
    .transition().duration(T).delay((p, i) => i * 1.5).attr("y", p => y(Math.max(0, p.v))).attr("height", p => Math.max(0.5, Math.abs(y(p.v) - y(0))));
  s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", C.muted);
  if (med != null) { s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", y(med)).attr("y2", y(med)).attr("stroke", C.violet).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3"); }
  const rule = s.append("line").attr("y1", top).attr("y2", h - M.b).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0), fmtD = d3.timeFormat("%d %b %Y");
  s.append("rect").attr("x", M.l).attr("width", w - M.l).attr("height", h).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const p = pts[d3.bisector(q => q.t).center(pts, x.invert(d3.pointer(e)[0]))];
    rule.attr("x1", x(p.t)).attr("x2", x(p.t)).style("opacity", 1);
    showTip(`${fmtD(p.t)} · <b>${f(p.v)}</b> ${p.v >= 0 ? "above" : "below"} NAV`, x(p.t) < w / 2 ? x(p.t) + 12 : x(p.t) - 200, top + 30);
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
