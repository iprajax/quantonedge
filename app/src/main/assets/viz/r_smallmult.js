// small multiples: one small line panel per series, on ONE shared value scale (shared: true) or each on its own — data:
// { cols: 2, shared: true, x: "date" | "year", ref?: 0 (dashed level in every panel), yLabel, xLabel,
//   items: [{ label, t: ["2025-12-15", …] or [2005, …], v: [n or null, …], value: "text at top right", tone?: "up" | "down" | "warn" | "blue",
//             ref?: level for this panel only, refLabel?, prefix?, suffix?, digits? }] }
// Shared scale: the area between the line and the reference level is shaded, so sizes compare across panels.
R.smallmult = function (d, h) {
  const s = svg(h), isYear = d.x === "year";
  const items = (d.items || []).map(it => ({ ...it, pts: (it.t || []).map((t, i) => ({ t: isYear ? +t : new Date(t), v: it.v[i] == null ? NaN : +it.v[i] })).filter(p => isFinite(p.v) && !isNaN(+p.t)) })).filter(it => it.pts.length > 1);
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to draw"); return; }
  const cols = Math.max(1, Math.min(d.cols || 2, items.length)), nr = Math.ceil(items.length / cols), shared = !!d.shared;
  const L = shared ? 34 : 4, top = 16, bottom = 16, gapX = 10, gapY = 6;
  const pw = (W() - L - gapX * (cols - 1)) / cols, ph = (h - top - bottom - gapY * (nr - 1)) / nr;
  const refOf = it => it.ref != null ? +it.ref : d.ref != null ? +d.ref : null;
  const ext = pts => d3.extent(pts, p => p.v);
  const all = items.flatMap(it => it.pts.map(p => p.v).concat(refOf(it) == null ? [] : [refOf(it)]));
  const sy = shared ? d3.scaleLinear().domain(d3.extent(all)).nice(3) : null;
  const ticks = shared ? (() => { const tk = sy.ticks(3), st = tk.length > 3 ? 2 : 1, z = tk.indexOf(0); return tk.filter((v, i) => i % st === (z >= 0 ? z % st : 0)); })() : [];
  const tone = it => ({ up: C.green, down: C.red, warn: C.saffron, blue: C.blue, violet: C.violet })[it.tone] || C.blue;
  const num = (it, v) => (it.prefix || "") + (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : (+v).toFixed(it.digits == null ? 1 : it.digits)).replace("-", "\u2212") + (it.suffix || "");
  const tx = isYear ? (v => String(v)) : d3.timeFormat("%b ’%y"), tipT = isYear ? (v => String(v)) : d3.timeFormat("%d %b %Y");
  if (d.yLabel) s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel);
  items.forEach((it, k) => {
    const c = k % cols, r = Math.floor(k / cols), x0 = L + c * (pw + gapX), y0 = top + r * (ph + gapY) + 14, y1 = top + r * (ph + gapY) + ph;
    const g = s.append("g"), col = tone(it), ref = refOf(it);
    const x = (isYear ? d3.scaleLinear() : d3.scaleTime()).domain(d3.extent(it.pts, p => p.t)).range([x0 + 2, x0 + pw - 2]);
    const own = ext(it.pts.concat(ref == null ? [] : [{ v: ref }])); if (own[0] === own[1]) { own[0] -= 1; own[1] += 1; }
    const y = (shared ? sy.copy() : d3.scaleLinear().domain(own)).range([y1, y0 + (shared ? 4 : 16)]);
    g.append("rect").attr("x", x0).attr("y", y0 - 14).attr("width", pw).attr("height", y1 - y0 + 16).attr("rx", 6).attr("fill", C.line).attr("fill-opacity", 0.22);
    g.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x0 + 5).attr("y", y0 - 2).text(it.label);
    g.append("text").attr("class", "tag").style("font-size", "10.5px").attr("fill", col).attr("x", x0 + pw - 4).attr("y", y0 - 2).attr("text-anchor", "end").text(it.value || num(it, it.pts[it.pts.length - 1].v));
    if (shared && c === 0) ticks.forEach(v => { const yy = y(v); if (yy < y0 || yy > y1 + 1) return;
      s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", L - 4).attr("y", yy + 3.5).attr("text-anchor", "end").text(num({ suffix: d.unit || it.suffix, digits: 0 }, v)); });
    if (shared) ticks.forEach(v => { const yy = y(v); if (yy >= y0 && yy <= y1 + 1) g.append("line").attr("x1", x0).attr("x2", x0 + pw).attr("y1", yy).attr("y2", yy).attr("stroke", C.line).attr("stroke-dasharray", "2 3"); });
    if (ref != null) g.append("line").attr("x1", x0).attr("x2", x0 + pw).attr("y1", y(ref)).attr("y2", y(ref)).attr("stroke", C.muted).attr("stroke-opacity", 0.8).attr("stroke-dasharray", "4 3");
    if (!shared) { const lo = d3.min(it.pts, p => p.v), hi = d3.max(it.pts, p => p.v);
      g.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", x0 + 5).attr("y", y0 + 9).text("range " + num(it, lo) + " – " + num(it, hi)); }
    if (ref != null) g.append("path").datum(it.pts).attr("fill", col).attr("fill-opacity", 0.14)
      .attr("d", d3.area().x(p => x(p.t)).y0(y(ref)).y1(p => y(p.v)).curve(d3.curveMonotoneX));
    g.append("path").datum(it.pts).attr("fill", "none").attr("stroke", col).attr("stroke-width", 1.8).attr("d", d3.line().x(p => x(p.t)).y(p => y(p.v)).curve(d3.curveMonotoneX));
    const e = it.pts[it.pts.length - 1]; g.append("circle").attr("cx", x(e.t)).attr("cy", y(e.v)).attr("r", 2.5).attr("fill", col);
    if (r === nr - 1 || k + cols >= items.length) {
      g.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", x0 + 2).attr("y", y1 + 13).text(tx(it.pts[0].t));
      g.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", x0 + pw - 2).attr("y", y1 + 13).attr("text-anchor", "end").text(tx(e.t));
    }
    const dot = g.append("circle").attr("r", 3.5).attr("fill", col).attr("stroke", C.text).attr("stroke-width", 1).style("opacity", 0);
    g.append("rect").attr("x", x0).attr("y", y0 - 14).attr("width", pw).attr("height", y1 - y0 + 16).attr("fill", "transparent").on("pointermove pointerdown", ev => {
      const p = it.pts[d3.bisector(q => q.t).center(it.pts, x.invert(d3.pointer(ev, s.node())[0]))];
      dot.attr("cx", x(p.t)).attr("cy", y(p.v)).style("opacity", 1);
      showTip(`${it.label} · ${tipT(p.t)}<br><b>${num(it, p.v)}</b>${ref != null && it.refLabel ? `<br>${it.refLabel}` : ""}`, ev.pageX, ev.pageY);
    }).on("pointerleave", () => { dot.style("opacity", 0); hideTip(); });
  });
};
