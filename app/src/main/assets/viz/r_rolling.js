// rolling returns over time — data: { t: ["2020-01-03", …], unit: "%", yLabel, xLabel,
//   series: [{ name, v: [number | null, …], color? }],          one value per date in t (null = not enough history yet)
//   band?: { lo, hi, label },                                    a shaded horizontal range, e.g. the middle half of all 1-year returns
//   fill?: { pos: "blue", neg: "saffron", posLabel, negLabel } } fills the first series to zero in two colours (a gap or an edge that changes sides)
// Tap or drag to read every series on one date; the latest value of each series is printed at the right edge.
R.rolling = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit == null ? "%" : d.unit, pal = [C.blue, C.saffron, C.green, C.violet];
  const t = (d.t || []).map(v => new Date(v));
  const series = (d.series || []).map((q, i) => ({ name: q.name || "", col: C[q.color] || pal[i % 4], pts: t.map((tt, k) => ({ t: tt, v: q.v && q.v[k] != null ? +q.v[k] : NaN })) }))
    .map(q => ({ ...q, ok: q.pts.filter(p => !isNaN(p.t) && isFinite(p.v)) })).filter(q => q.ok.length >= 2);
  if (!series.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history for rolling returns"); return; }
  const fill = d.fill || null, band = d.band && isFinite(+d.band.lo) && isFinite(+d.band.hi) ? d.band : null;
  const f = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + unit;
  const keys = (fill ? [[fill.posLabel || "Above zero", C[fill.pos] || C.blue], [fill.negLabel || "Below zero", C[fill.neg] || C.saffron]] : series.map(q => [q.name, q.col]))
    .concat(band && band.label ? [[band.label, C.violet, true]] : []);
  let lx = 2, row = 0; const lg = s.append("g"), ly = 26;
  keys.forEach(([k, c, area]) => { const tt = lg.append("text").attr("class", "lbl").style("font-size", "11px").text(k), tw = tt.node().getComputedTextLength();
    if (lx + 14 + tw > w - 2 && lx > 2) { lx = 2; row++; }
    lg.append("rect").attr("x", lx).attr("y", ly - (area ? 8 : 6) + row * 14).attr("width", 10).attr("height", area ? 9 : 4).attr("rx", 2).attr("fill", c).attr("opacity", area ? .35 : 1);
    tt.attr("x", lx + 14).attr("y", ly + row * 14); lx += 24 + tw; });
  const top = ly + 12 + row * 14, all = series.flatMap(q => q.ok.map(p => p.v)).concat(band ? [+band.lo, +band.hi] : []).concat([0]);
  const ok = series[0].ok, x = d3.scaleTime().domain(d3.extent(series.flatMap(q => q.ok), p => p.t)).range([M.l, w - M.r - 34]);
  const y = d3.scaleLinear().domain(d3.extent(all)).nice(4).range([h - M.b, top]);
  axes(s, x, y, h, { yFmt: v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + unit, xFmt: dateFmt(ok), xTicks: Math.max(2, Math.min(5, Math.floor((w - M.l) / 70))), yLabel: d.yLabel || "Return", xLabel: d.xLabel || "Window ending" });
  if (band) s.append("rect").attr("x", M.l).attr("width", w - M.r - 34 - M.l).attr("y", y(+band.hi)).attr("height", Math.max(1, y(+band.lo) - y(+band.hi))).attr("fill", C.violet).attr("opacity", .12);
  s.append("line").attr("x1", M.l).attr("x2", w - M.r - 34).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", C.muted).attr("stroke-opacity", .8);
  if (fill) { const ln = d3.line().defined(p => isFinite(p.v)).x(p => x(p.t)).curve(d3.curveMonotoneX), pts = series[0].pts.filter(p => !isNaN(p.t));
    const area = (lim, c) => s.append("path").datum(pts).attr("fill", c).attr("opacity", 0).attr("d", d3.area().defined(p => isFinite(p.v)).x(p => x(p.t)).y0(y(0)).y1(p => y(lim(p.v))).curve(d3.curveMonotoneX))
      .transition().duration(T).attr("opacity", .35);
    area(v => Math.max(0, v), C[fill.pos] || C.blue); area(v => Math.min(0, v), C[fill.neg] || C.saffron);
    s.append("path").datum(pts).attr("fill", "none").attr("stroke", C.text).attr("stroke-opacity", .55).attr("stroke-width", 1).attr("d", ln.y(p => y(p.v)));
  } else series.forEach(q => { const p = s.append("path").datum(q.pts.filter(p => !isNaN(p.t))).attr("fill", "none").attr("stroke", q.col).attr("stroke-width", 1.8)
      .attr("d", d3.line().defined(p => isFinite(p.v)).x(p => x(p.t)).y(p => y(p.v)).curve(d3.curveMonotoneX));
    const L = p.node().getTotalLength(); p.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(T).attr("stroke-dashoffset", 0).on("end", () => p.attr("stroke-dasharray", null)); });
  const ends = series.map(q => { const p = q.ok[q.ok.length - 1]; return { y: y(p.v), v: p.v, col: fill ? (p.v >= 0 ? C[fill.pos] || C.blue : C[fill.neg] || C.saffron) : q.col }; }).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i > 0 && e.y - ends[i - 1].y < 12) e.y = ends[i - 1].y + 12; });
  ends.forEach(e => s.append("text").attr("class", "tag").style("font-size", "10px").attr("fill", e.col).attr("x", w - 2).attr("y", Math.min(h - M.b, e.y) + 3).attr("text-anchor", "end").text(f(e.v)));
  const rule = s.append("line").attr("y1", top).attr("y2", h - M.b).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  const fmtD = d3.timeFormat("%d %b %Y"), all0 = series[0].pts.filter(p => !isNaN(p.t));
  s.append("rect").attr("x", M.l).attr("width", w - M.l).attr("height", h).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const k = d3.bisector(p => p.t).center(all0, x.invert(d3.pointer(e)[0])), tt = all0[k].t;
    rule.attr("x1", x(tt)).attr("x2", x(tt)).style("opacity", 1);
    const lines = series.map(q => { const p = q.pts.find(z => +z.t === +tt); return p && isFinite(p.v) ? `${q.name}: <b>${f(p.v)}</b>` : null; }).filter(Boolean);
    showTip(`${fmtD(tt)}<br>${lines.join("<br>") || "no value"}`, x(tt) < w / 2 ? x(tt) + 12 : x(tt) - 200, top + 30);
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
