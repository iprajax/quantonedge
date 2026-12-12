// glide — how a whole splits between a few parts along a numeric axis (age, years to a goal), as stacked bands, with a "you are here" marker.
// data: { xLabel, yLabel, unit?: "%", series: ["Equity", "Debt", "Gold"], colors?: ["blue", "violet", "saffron"],
//   points: [{ x, values: [a, b, c] }], marker?: { x, label } }   (band thickness = the part's share at that x; the marker prints each share there)
R.glide = function (d, h) {
  const s = svg(h), w = W(), names = d.series || [], unit = d.unit == null ? "%" : d.unit;
  const pts = (d.points || []).map(p => ({ x: +p.x, v: (p.values || []).map(v => Math.max(0, +v || 0)) })).filter(p => isFinite(p.x) && p.v.length >= names.length).sort((a, b) => a.x - b.x);
  if (pts.length < 2 || !names.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough data to draw"); return; }
  const palette = [C.blue, C.violet, C.saffron, C.pink], cols = names.map((n, i) => C[(d.colors || [])[i]] || palette[i % palette.length]);
  const mk = d.marker && isFinite(+d.marker.x) ? +d.marker.x : null, top = M.t + 20 + (mk != null ? 14 : 0), keys = d3.range(names.length);
  const x = d3.scaleLinear().domain(d3.extent(pts, p => p.x)).range([M.l, w - M.r]);
  const y = d3.scaleLinear().domain([0, d3.max(pts, p => d3.sum(p.v))]).range([h - M.b, top]);
  const num = v => String(+(+v).toFixed(1)) + unit;
  axes(s, x, y, h, { yFmt: v => v + unit, xFmt: v => v, xTicks: Math.max(2, Math.min(6, Math.floor((w - M.l - M.r) / 44))), yLabel: d.yLabel || "Share", xLabel: d.xLabel || "" });
  const clip = s.append("defs").append("clipPath").attr("id", "glide-clip").append("rect").attr("x", M.l).attr("y", 0).attr("height", h).attr("width", 0);
  clip.transition().duration(T).attr("width", w - M.l);
  const g = s.append("g").attr("clip-path", "url(#glide-clip)");
  d3.stack().keys(keys).value((p, k) => p.v[k])(pts).forEach((band, k) => {
    g.append("path").datum(band).attr("fill", cols[k]).attr("fill-opacity", .5).attr("d", d3.area().x(q => x(q.data.x)).y0(q => y(q[0])).y1(q => y(q[1])));
    g.append("path").datum(band).attr("fill", "none").attr("stroke", cols[k]).attr("stroke-width", 1.4).attr("d", d3.line().x(q => x(q.data.x)).y(q => y(q[1]))); });
  let lx = M.l; names.forEach((n, k) => { s.append("rect").attr("x", lx).attr("y", M.t - 6).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", cols[k]).attr("fill-opacity", .75);
    const t = s.append("text").attr("class", "lbl").attr("x", lx + 14).attr("y", M.t + 3).text(n); lx += 24 + t.node().getComputedTextLength(); });
  const at = v => pts.reduce((a, b) => Math.abs(b.x - v) < Math.abs(a.x - v) ? b : a, pts[0]);
  if (mk != null) { const p = at(mk), mx = x(p.x), right = mx > (M.l + w - M.r) / 2; let acc = 0;
    s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", top - 4).attr("y2", h - M.b).attr("stroke", C.text).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3").style("pointer-events", "none");
    s.append("text").attr("class", "tag").attr("fill", C.text).attr("x", mx).attr("y", top - 8).attr("text-anchor", right ? "end" : "start").text(d.marker.label || "");
    p.v.slice(0, names.length).forEach((v, k) => { const mid = y(acc + v / 2); acc += v; if (Math.abs(y(acc - v) - y(acc)) < 13) return;
      s.append("text").attr("class", "val").attr("x", mx + (right ? -6 : 6)).attr("y", mid + 4).attr("text-anchor", right ? "end" : "start").style("pointer-events", "none").text(num(v)); }); }
  const rule = s.append("line").attr("y1", top).attr("y2", h - M.b).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0).style("pointer-events", "none");
  s.append("rect").attr("x", M.l).attr("y", top).attr("width", w - M.l - M.r).attr("height", h - M.b - top).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const p = at(x.invert(d3.pointer(e)[0]));
    rule.attr("x1", x(p.x)).attr("x2", x(p.x)).style("opacity", 1);
    showTip(`<b>${d.xLabel || "x"} ${p.x}</b>` + names.map((n, k) => `<br><span style="color:${cols[k]}">●</span> ${n} <b>${num(p.v[k])}</b>`).join(""), x(p.x) < w / 2 ? x(p.x) + 12 : x(p.x) - 150, top + 30);
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
