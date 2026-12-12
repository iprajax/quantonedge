// regimeband — a line through time on a background shaded by regime (calm / normal / stormy…), with an optional
// lower strip that shows the measure deciding the regime and its two cut-off lines.
// data: { t: ["2026-11-13", …], v: [..], name, unit: "₹" | "", yLabel, xLabel,
//   regimes: [{ label: "Calm", color: "blue" | "saffron" | … | "" (left unshaded) }],
//   bands: [{ from: "2026-02-04", to: "2026-03-06", k: index into regimes }],
//   driver?: { name, v: [.. one per t], unit: "%", digits?: 1, lo, hi } }   (lo / hi = the cut-offs between regimes)
// Drag or tap to read the date, the value, the regime and the driver.
R.regimeband = function (d, h) {
  const s = svg(h), w = W(), day = v => new Date(String(v).slice(0, 10) + "T00:00:00"), V = d.v || [], D = d.driver, DV = D && D.v || [];
  const pts = (d.t || []).map((t, i) => ({ t: day(t), v: V[i] == null ? NaN : +V[i], a: DV[i] == null ? NaN : +DV[i] })).filter(p => !isNaN(+p.t) && isFinite(p.v));
  if (pts.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to map regimes"); return; }
  const regimes = (d.regimes || []).map(r => ({ label: r.label || "", c: C[r.color] || null }));
  const bands = (d.bands || []).map(b => ({ a: day(b.from), b: day(b.to), k: +b.k })).filter(b => !isNaN(+b.a) && !isNaN(+b.b) && regimes[b.k]);
  const aux = D ? pts.filter(p => isFinite(p.a)) : [];

  let lx = 2, ly = 12;
  [[d.name || "Value", null, "line"]].concat(regimes.map(r => [r.label, r.c, "box"])).forEach(([k, c, kind]) => {
    const g = s.append("g"), t = g.append("text").attr("class", "lbl").attr("x", 18).text(k), tw = 26 + t.node().getComputedTextLength();
    if (lx + tw > w - 2 && lx > 2) { lx = 2; ly += 15; }
    g.attr("transform", `translate(${lx},${ly})`);
    if (kind === "line") g.append("line").attr("x2", 14).attr("y1", -4).attr("y2", -4).attr("stroke", C.text).attr("stroke-width", 2);
    else g.append("rect").attr("y", -10).attr("width", 14).attr("height", 10).attr("rx", 2).attr("fill", c || "none").attr("fill-opacity", .45).attr("stroke", c || C.dim).attr("stroke-opacity", c ? 0 : .9);
    lx += tw;
  });

  const top = ly + 24, bottom = h - M.b, strip = aux.length > 1, split = strip ? top + (bottom - top) * 0.62 : bottom, sTop = split + 26;
  const x = d3.scaleTime().domain(d3.extent(pts, p => p.t)).range([M.l, w - M.r]);
  const y = d3.scaleLinear().domain(d3.extent(pts, p => p.v)).nice(4).range([split, top]);
  const num = v => Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-IN") : (+v).toFixed(Math.abs(v) < 100 ? 1 : 0), f = v => (d.unit || "") + num(v);
  const gy = s.append("g").attr("transform", `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(f).tickSize(-(w - M.l - M.r)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -6);
  const gx = s.append("g").attr("transform", `translate(0,${bottom})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((w - M.l - M.r) / 70))).tickFormat(dateFmt(pts)).tickSize(4));
  gx.select(".domain").attr("stroke", C.line); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  gx.selectAll(".tick:last-of-type text").each(function () { if (this.getBoundingClientRect().right > w - 2) d3.select(this).attr("text-anchor", "end").attr("dx", 6); });
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", top - 10).text(d.yLabel || "Price (₹)");
  s.append("text").attr("class", "axl").attr("x", w - M.r).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Date");

  s.selectAll("rect.rg").data(bands.filter(b => regimes[b.k].c)).join("rect").attr("class", "rg")
    .attr("x", b => x(b.a)).attr("width", b => Math.max(1, x(b.b) - x(b.a) + 1)).attr("y", top).attr("height", bottom - top)
    .attr("fill", b => regimes[b.k].c).attr("opacity", 0).transition().duration(T).attr("opacity", .2);

  drawLine(s, pts, x, y, p => p.v, C.text, false).attr("stroke-width", 1.8);
  const end = pts[pts.length - 1];
  s.append("circle").attr("cx", x(end.t)).attr("cy", y(end.v)).attr("r", 0).attr("fill", C.text).transition().duration(300).delay(900).attr("r", 3.2);

  let ya = null; const dg = D && D.digits != null ? D.digits : 1, fa = v => (+v).toFixed(dg) + (D && D.unit || "");
  if (strip) {
    const cuts = [["lo", regimes[0]], ["hi", regimes[regimes.length - 1]]].map(([k, r]) => ({ v: D[k] == null ? NaN : +D[k], c: r && r.c || C.muted })).filter(q => isFinite(q.v));
    ya = d3.scaleLinear().domain(d3.extent(aux.map(p => p.a).concat(cuts.map(q => q.v)))).range([bottom - 2, sTop]);
    s.append("text").attr("class", "axl").attr("x", 2).attr("y", sTop - 9).text(D.name || "Driver");
    cuts.forEach(q => {
      s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", ya(q.v)).attr("y2", ya(q.v)).attr("stroke", q.c).attr("stroke-width", 1.2).attr("stroke-dasharray", "4 3");
      s.append("text").attr("class", "lbl").attr("x", M.l - 6).attr("y", ya(q.v) + 4).attr("text-anchor", "end").style("fill", q.c).text(fa(q.v));
    });
    drawLine(s, aux, x, ya, p => p.a, C.violet, false).attr("stroke-width", 1.4);
  }

  const rule = s.append("line").attr("y1", top).attr("y2", bottom).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  const dot = s.append("circle").attr("r", 4).attr("fill", C.text).style("opacity", 0), dot2 = s.append("circle").attr("r", 3.2).attr("fill", C.violet).style("opacity", 0);
  s.append("rect").attr("x", 0).attr("y", top).attr("width", w).attr("height", bottom - top).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const p = pts[d3.bisector(q => q.t).center(pts, x.invert(d3.pointer(e)[0]))], hit = bands.find(b => p.t >= b.a && p.t <= b.b), r = hit && regimes[hit.k];
    rule.attr("x1", x(p.t)).attr("x2", x(p.t)).style("opacity", 1); dot.attr("cx", x(p.t)).attr("cy", y(p.v)).style("opacity", 1);
    if (ya && isFinite(p.a)) dot2.attr("cx", x(p.t)).attr("cy", ya(p.a)).style("opacity", 1); else dot2.style("opacity", 0);
    let html = `${d3.timeFormat("%d %b %Y")(p.t)} · <b>${f(p.v)}</b>`;
    if (r) html += `<br><span style="color:${r.c || C.muted}">●</span> ${r.label}`;
    if (D && isFinite(p.a)) html += `<br>${D.name || "Driver"} ${fa(p.a)}`;
    showTip(html, x(p.t) < w / 2 ? x(p.t) + 12 : Math.max(4, x(p.t) - 168), top + 50);
  }).on("pointerleave", () => { rule.style("opacity", 0); dot.style("opacity", 0); dot2.style("opacity", 0); hideTip(); });
};
