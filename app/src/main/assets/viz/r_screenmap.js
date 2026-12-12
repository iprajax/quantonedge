// screenmap — where the picks sit in the whole scanned market: every stock counted into bins of one measure, the picks inside each
// bin filled in, and named vertical markers (a rule's cut-off, one stock, the median).
// data: { xLabel, yLabel?: "Stocks", unit?: "%" | "×" | "", digits?: 0, pickLabel?: "Passed", restLabel?: "All scanned",
//         bins: [{ x0, x1, count, picks?, open?: "lo" | "hi" }], markers?: [{ x, label, color? }] }
// open = the first / last bin also holds everything beyond its outer edge (printed as "below" / "above").
R.screenmap = function (d, h) {
  const s = svg(h), w = W(), bins = (d.bins || []).map(b => ({ x0: +b.x0, x1: +b.x1, n: +b.count || 0, p: Math.max(0, +b.picks || 0), open: b.open }))
    .filter(b => isFinite(b.x0) && isFinite(b.x1) && b.x1 > b.x0).sort((a, b) => a.x0 - b.x0);
  if (!bins.length || !d3.sum(bins, b => b.n)) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No stocks to map"); return; }
  const unit = d.unit || "", dg = d.digits == null ? 0 : d.digits, f = v => (v < 0 ? "−" : "") + Math.abs(v).toFixed(dg) + unit;
  const picks = d3.sum(bins, b => b.p), top = 46, lo = bins[0].x0, hi = bins[bins.length - 1].x1, cP = C.saffron, cA = C.blue;
  const x = d3.scaleLinear().domain([lo, hi]).range([M.l, w - M.r]), y = d3.scaleLinear().domain([0, d3.max(bins, b => b.n) * 1.08]).nice().range([h - M.b, top]);
  axes(s, x, y, h, { xTicks: 5, yTicks: 3, xFmt: v => (v < 0 ? "−" : "") + +Math.abs(v).toFixed(dg) + unit, yFmt: v => Number.isInteger(v) ? v : "", yLabel: d.yLabel || "Stocks", xLabel: d.xLabel || "Measure" });
  // legend (top right): all scanned, and the picks when there are any
  let rx = w - 2;
  [[d.restLabel || "All scanned", cA, .45]].concat(picks ? [[d.pickLabel || "Passed", cP, 1]] : []).forEach(([k, c, o]) => {
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", rx).attr("y", 9).attr("text-anchor", "end").text(k);
    rx -= t.node().getComputedTextLength() + 5; s.append("rect").attr("x", rx - 8).attr("y", 1).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", c).attr("opacity", o); rx -= 18; });
  const range = b => b.open === "lo" ? `below ${f(b.x1)}` : b.open === "hi" ? `above ${f(b.x0)}` : `${f(b.x0)} to ${f(b.x1)}`;
  const tipOf = (e, b) => { e.stopPropagation(); showTip(`<b>${range(b)}</b><br>${b.n} ${(d.yLabel || "stocks").toLowerCase()}${picks ? ` · ${b.p} ${(d.pickLabel || "passed").toLowerCase()}` : ""}`, Math.min(e.pageX, w - 170), e.pageY); };
  const bw = b => Math.max(2, x(b.x1) - x(b.x0) - 2);
  s.selectAll("rect.a").data(bins).join("rect").attr("class", "a").attr("x", b => x(b.x0) + 1).attr("width", bw).attr("rx", 2).attr("fill", cA).attr("fill-opacity", .45)
    .attr("y", y(0)).attr("height", 0).on("click", tipOf)
    .transition().duration(T).delay((b, i) => i * 18).attr("y", b => y(b.n)).attr("height", b => Math.max(b.n ? 1 : 0, y(0) - y(b.n)));
  const ph = b => Math.max(3, y(0) - y(b.p));
  s.selectAll("rect.p").data(bins.filter(b => b.p > 0)).join("rect").attr("class", "p").attr("x", b => x(b.x0) + 1).attr("width", bw).attr("rx", 2).attr("fill", cP)
    .attr("y", y(0)).attr("height", 0).on("click", tipOf)
    .transition().duration(T).delay((b, i) => 200 + i * 18).attr("y", b => y(0) - ph(b)).attr("height", ph);
  // the number of picks is printed over its part of the bin (or over the whole bar when the rest is too short to hold it), so a thin sliver can still be read
  // where two numbered bins sit closer than a number's width, only the larger count is printed (the other stays tappable)
  const lx = b => Math.max(M.l + 7, Math.min(w - M.r - 7, (x(b.x0) + x(b.x1)) / 2)), shown = [];
  bins.filter(b => b.p > 0).sort((a, b) => b.p - a.p).forEach(b => { if (shown.every(o => Math.abs(lx(o) - lx(b)) >= 7 + 6 * (String(o.p).length + String(b.p).length) / 2)) shown.push(b); });
  s.selectAll("text.pn").data(shown).join("text").attr("class", "pn tag").attr("fill", cP).style("font-size", "10px").style("pointer-events", "none")
    .attr("x", lx).attr("y", b => { const pt = y(0) - ph(b); return (pt - y(b.n) >= 14 ? pt : Math.min(pt, y(b.n))) - 4; }).attr("text-anchor", "middle").text(b => b.p)
    .style("opacity", 0).transition().duration(300).delay(T).style("opacity", 1);
  if (bins[0].open === "lo") s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", M.l + 3).attr("y", h - M.b - 4).text("‹");
  if (bins[bins.length - 1].open === "hi") s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", w - M.r - 3).attr("y", h - M.b - 4).attr("text-anchor", "end").text("›");
  // markers: a dashed line and its name; names sit on two rows and flip side near the right edge so they stay inside and apart
  // a lower-row name also flips when it would sit across an earlier marker's line
  const marks = (d.markers || []).filter(m => m && isFinite(+m.x)).slice(0, 3).map(m => ({ m, mx: x(Math.max(lo, Math.min(hi, +m.x))) }));
  marks.forEach(({ m, mx }, i) => {
    const col = C[m.color] || C.text, ty = 22 + (i % 2) * 13;
    s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", ty + 3).attr("y2", h - M.b).attr("stroke", col).attr("stroke-width", 1.6).attr("stroke-dasharray", "4 3").style("pointer-events", "none");
    const t = s.append("text").attr("class", "tag").attr("fill", col).attr("y", ty).text(m.label || "");
    const tw = t.node().getComputedTextLength(), crosses = r => marks.slice(0, i).some(o => o.mx !== mx && (r ? o.mx < mx && o.mx > mx - tw - 6 : o.mx > mx && o.mx < mx + tw + 6));
    let right = mx > w * 0.6;
    if (crosses(right) && !crosses(!right) && (right ? mx + tw + 4 <= w : mx - tw - 4 >= 0)) right = !right;
    t.attr("x", mx + (right ? -4 : 4)).attr("text-anchor", right ? "end" : "start");
  });
};
