// areaband — two lines over time with the gap between them filled: green where A is above B, red where A is below.
// data: { t: ["2026-11-13", …], a: [..], b: [..], aName, bName, aColor?: "blue", bColor?: "saffron", unit?: "%", digits?: 1,
//         min?, max? (fixed ends of the value axis; either may be given alone), thresholds?: [{ value, label }] (drawn when inside the axis),
//         upLabel?, downLabel? (what the green and red fills mean, for the legend), yLabel, xLabel }
R.areaband = function (d, h) {
  const s = svg(h), w = W(), A = d.a || [], B = d.b || [];
  const num = v => v == null || !isFinite(+v) ? null : +v;
  const all = (d.t || []).map((v, i) => ({ t: new Date(v), a: num(A[i]), b: num(B[i]) })).filter(p => !isNaN(p.t) && p.a != null);
  if (all.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history"); return; }
  const withB = all.filter(p => p.b != null), ca = C[d.aColor] || C.blue, cb = C[d.bColor] || C.saffron;
  const dg = d.digits == null ? 1 : d.digits, unit = d.unit || "";
  const f = v => (v < 0 ? "−" : "") + Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: dg, maximumFractionDigits: dg }) + unit;
  const tick = v => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e5 ? +(a / 1e5).toFixed(1) + "L" : a >= 1e4 ? +(a / 1e3).toFixed(0) + "K" : a.toLocaleString("en-IN")) + unit; };

  // legend: the two lines, then what each fill colour means; wraps to a second row when it has to
  const keys = [[d.aName || "A", ca, "line"], [d.bName || "B", cb, "line"]];
  if (d.upLabel) keys.push([d.upLabel, C.green, "box"]);
  if (d.downLabel) keys.push([d.downLabel, C.red, "box"]);
  let kx = 2, ky = 24;
  keys.forEach(([k, c, kind]) => {
    const g = s.append("g"), tx = g.append("text").attr("class", "lbl").attr("x", 18).text(k), kw = 28 + tx.node().getComputedTextLength();
    if (kx + kw > w - 2 && kx > 2) { kx = 2; ky += 15; }
    g.attr("transform", `translate(${kx},${ky})`);
    if (kind === "box") g.append("rect").attr("y", -9).attr("width", 14).attr("height", 9).attr("rx", 2).attr("fill", c).attr("opacity", .45);
    else g.append("line").attr("x2", 14).attr("y1", -3).attr("y2", -3).attr("stroke", c).attr("stroke-width", 2);
    kx += kw;
  });

  const top = ky + 12, bottom = h - M.b, mr = 46, th = (d.thresholds || []).filter(q => q && isFinite(+q.value));
  const vals = all.map(p => p.a).concat(withB.map(p => p.b));
  let lo = d3.min(vals), hi = d3.max(vals);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08, fixLo = d.min != null && isFinite(+d.min), fixHi = d.max != null && isFinite(+d.max);
  lo = fixLo ? Math.min(+d.min, lo) : lo - pad; hi = fixHi ? Math.max(+d.max, hi) : hi + pad;
  const x = d3.scaleTime().domain(d3.extent(all, p => p.t)).range([M.l, w - mr]);
  const y = d3.scaleLinear().domain([lo, hi]).range([bottom, top]);
  if (!fixLo || !fixHi) { y.nice(4); if (fixLo) y.domain([lo, y.domain()[1]]); if (fixHi) y.domain([y.domain()[0], hi]); }
  const r0 = M.r; M.r = mr;
  try { axes(s, x, y, h, { yFmt: tick, yTicks: 4, xFmt: dateFmt(all), xTicks: Math.max(3, Math.floor((w - M.l - mr) / 60)), yLabel: d.yLabel || "Value", xLabel: d.xLabel || "Date" }); } finally { M.r = r0; }
  const [y0, y1] = y.domain();
  th.filter(q => +q.value >= y0 && +q.value <= y1).forEach(q => { const yy = y(+q.value);
    s.append("line").attr("x1", M.l).attr("x2", w - mr).attr("y1", yy).attr("y2", yy).attr("stroke", C.muted).attr("stroke-dasharray", "4 3");
  });

  // the gap, clipped to the side of line B it lies on: above B → green, below B → red
  const defs = s.append("defs"), edge = (id, base) => defs.append("clipPath").attr("id", id).append("path").datum(withB)
    .attr("d", d3.area().x(p => x(p.t)).y0(base).y1(p => y(p.b)));
  edge("ab-over", 0); edge("ab-under", h);
  const reveal = defs.append("clipPath").attr("id", "ab-reveal").append("rect").attr("x", 0).attr("y", 0).attr("height", h).attr("width", M.l);
  reveal.transition().duration(T).attr("width", w);
  const g = s.append("g").attr("clip-path", "url(#ab-reveal)");
  const gap = d3.area().x(p => x(p.t)).y0(p => y(p.b)).y1(p => y(p.a));
  g.append("g").attr("clip-path", "url(#ab-over)").append("path").datum(withB).attr("fill", C.green).attr("fill-opacity", .3).attr("d", gap);
  g.append("g").attr("clip-path", "url(#ab-under)").append("path").datum(withB).attr("fill", C.red).attr("fill-opacity", .3).attr("d", gap);
  if (withB.length > 1) g.append("path").datum(withB).attr("fill", "none").attr("stroke", cb).attr("stroke-width", 1.5).attr("d", d3.line().x(p => x(p.t)).y(p => y(p.b)));
  g.append("path").datum(all).attr("fill", "none").attr("stroke", ca).attr("stroke-width", 1.8).attr("d", d3.line().x(p => x(p.t)).y(p => y(p.a)));

  th.filter(q => q.label && +q.value >= y0 && +q.value <= y1).forEach(q => { const yy = y(+q.value);
    s.append("text").attr("class", "lbl").style("font-size", "10.5px").style("font-weight", 600).attr("x", M.l + 4).attr("y", yy - 4 < top + 9 ? yy + 12 : yy - 4).text(q.label); });

  // last values in the right margin, kept apart
  const end = all[all.length - 1], ends = [{ v: end.a, c: ca }].concat(end.b != null ? [{ v: end.b, c: cb }] : []).map(e => ({ ...e, y: y(e.v) })).sort((p, q) => p.y - q.y);
  ends.forEach((e, i) => { e.ly = Math.min(bottom, Math.max(top + 8, e.y + 4)); if (i && e.ly < ends[i - 1].ly + 12) e.ly = ends[i - 1].ly + 12; });
  if (ends.length > 1 && ends[1].ly > bottom) { ends[1].ly = bottom; ends[0].ly = Math.min(ends[0].ly, bottom - 12); }
  ends.forEach(e => { s.append("circle").attr("cx", x(end.t)).attr("cy", e.y).attr("r", 3).attr("fill", e.c);
    s.append("text").attr("class", "tag").attr("fill", e.c).attr("x", w - mr + 6).attr("y", e.ly).text(tick(Math.abs(e.v) >= 100 ? Math.round(e.v) : +e.v.toFixed(dg))); });

  const rule = s.append("line").attr("y1", top).attr("y2", bottom).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  s.append("rect").attr("width", w).attr("height", h).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const p = all[d3.bisector(q => q.t).center(all, x.invert(d3.pointer(e)[0]))];
    rule.attr("x1", x(p.t)).attr("x2", x(p.t)).style("opacity", 1);
    let html = `${d3.timeFormat("%d %b %Y")(p.t)}<br><span style="color:${ca}">●</span> ${d.aName || "A"} <b>${f(p.a)}</b>`;
    if (p.b != null) html += `<br><span style="color:${cb}">●</span> ${d.bName || "B"} <b>${f(p.b)}</b><br>Gap <b>${p.a - p.b > 0 ? "+" : ""}${f(p.a - p.b)}</b>`;
    showTip(html, x(p.t) < w / 2 ? x(p.t) + 12 : x(p.t) - 162, top + 60);
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
