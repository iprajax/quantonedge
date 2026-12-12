// term curve: one value per expiry against time to expiry, on a √-time axis so the near expiries are not squeezed together — data:
// { unit: "%" | "", digits?, yLabel, xLabel, name?: what the line is,
//   points: [{ days, label: "15 Dec", value, low?, high?, low2?, high2?, note? }],
//   band?: "Straddle break-evens", band2?: "1σ by ATM IV",   (names of low…high and low2…high2; with bands the chart is a cone)
//   shape?: "range",                                           (draw low…high as one separate bar per expiry, evenly spaced, instead of a cone)
//   refs?: [{ value, label, color? }],                         (horizontal reference lines, e.g. India VIX)
//   start?: { value, label } }                                  (the level today: a dashed line carries it across, and a cone opens from it at 0 days)
// Every expiry is a dot with its value; tap one for its details.
R.termcurve = function (d, h) {
  const s = svg(h), w = W(), dg = d.digits == null ? (d.unit === "%" ? 1 : 0) : d.digits, unit = d.unit || "";
  const pts = (d.points || []).map(p => ({ ...p, t: +p.days, v: +p.value })).filter(p => isFinite(p.t) && p.t >= 0 && isFinite(p.v)).sort((a, b) => a.t - b.t);
  if (!pts.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No expiry has a value to plot"); return; }
  // animate to the final attributes; a plain timer sets them outright if animation frames never arrive (a throttled or headless WebView)
  const settle = [], anim = (sel, attrs, dur, delay) => { let t = sel.transition().duration(dur).delay(delay || 0); for (const k in attrs) t = t.attr(k, attrs[k]);
    settle.push(() => { sel.interrupt(); for (const k in attrs) sel.attr(k, attrs[k]); }); return sel; };
  setTimeout(() => settle.forEach(f => f()), 1800);
  const fmt = v => (+v).toLocaleString("en-IN", { minimumFractionDigits: dg, maximumFractionDigits: dg }) + (unit === "%" ? "%" : "");
  const has = k => pts.some(p => p[k] != null && isFinite(+p[k])), cone = has("low") && has("high"), cone2 = cone && has("low2") && has("high2"), bars = cone && d.shape === "range", vc = bars ? C.violet : C.blue;
  const refs = (d.refs || []).filter(r => r && isFinite(+r.value)), start = d.start && isFinite(+d.start.value) ? d.start : null;
  const ys = pts.flatMap(p => [p.v, p.low, p.high, p.low2, p.high2]).concat(refs.map(r => r.value), start ? [start.value] : []).filter(v => v != null && isFinite(+v)).map(Number);
  const y0 = d3.min(ys), y1 = d3.max(ys), padY = (y1 - y0) * 0.14 || Math.abs(y1) * 0.05 || 1;
  // key: what each mark is, wrapped onto another line when it does not fit
  const keys = (d.name ? [{ t: d.name, c: vc, k: bars ? "dot" : cone ? "dots" : "line" }] : []).concat(cone ? [{ t: d.band || "Range", c: C.blue, k: "band" }] : [],
    cone2 ? [{ t: d.band2 || "Wider range", c: C.violet, k: "dash" }] : [], start ? [{ t: start.label || fmt(start.value), c: C.text, k: "dash" }] : []);
  let kx = M.l, kr = 0;
  keys.forEach(k => { const t = s.append("text").attr("class", "lbl").text(k.t), tw = t.node().getComputedTextLength();
    if (kx > M.l && kx + 18 + tw > w - 2) { kx = M.l; kr++; }
    const ky = M.t + 8 + kr * 14; t.attr("x", kx + 18).attr("y", ky);
    if (k.k === "band") s.append("rect").attr("x", kx + 1).attr("y", ky - 8).attr("width", 12).attr("height", 8).attr("rx", 2).attr("fill", k.c).attr("fill-opacity", .28).attr("stroke", k.c).attr("stroke-width", 1.2);
    else if (k.k === "dot") s.append("circle").attr("cx", kx + 7).attr("cy", ky - 3.5).attr("r", 3.5).attr("fill", k.c);
    else s.append("line").attr("x1", kx).attr("x2", kx + 14).attr("y1", ky - 3.5).attr("y2", ky - 3.5).attr("stroke", k.c).attr("stroke-width", k.k === "line" ? 2.2 : 1.3).attr("stroke-dasharray", k.k === "line" ? null : k.k === "dots" ? "2 3" : "4 3");
    kx += 28 + tw; });
  const top = M.t + (keys.length ? 22 + kr * 14 : 10), bot = 50, right = w - M.r - 8;
  const xs = d3.scaleSqrt().domain([0, d3.max(pts, p => p.t) || 1]).range([M.l, right]), xb = d3.scalePoint().domain(pts.map(p => p.t)).range([M.l, right]).padding(.6), x = bars ? t => xb(t) : xs;
  const y = d3.scaleLinear().domain([y0 - padY, y1 + padY]).nice(4).range([h - bot, top]);
  const gy = s.append("g").attr("transform", `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v => (+v).toLocaleString("en-IN") + (unit === "%" ? "%" : "")).tickSize(-(right - M.l)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -6);
  s.append("line").attr("x1", M.l).attr("x2", right).attr("y1", h - bot).attr("y2", h - bot).attr("stroke", C.line);
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel || "Value");
  s.append("text").attr("class", "axl").attr("x", w - M.r).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Expiry (days away)");
  // expiry ticks: a label per point, dropped to a second line when two would collide
  const ends = [-1e9, -1e9];
  pts.forEach(p => { const px = x(p.t), lab = p.label || (p.t + "d");
    s.append("line").attr("x1", px).attr("x2", px).attr("y1", h - bot).attr("y2", h - bot + 4).attr("stroke", C.muted);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("text-anchor", "middle").attr("x", px).text(lab), tw = t.node().getComputedTextLength();
    const cx = Math.max(M.l - 20 + tw / 2, Math.min(px, w - 2 - tw / 2)), row = cx - tw / 2 > ends[0] + 4 ? 0 : cx - tw / 2 > ends[1] + 4 ? 1 : -1;
    if (row < 0) { t.remove(); return; }
    ends[row] = cx + tw / 2; t.attr("x", cx).attr("y", h - bot + 15 + row * 12); });
  const tagBg = document.body.classList.contains("light") ? "#FFFFFF" : C.bg;
  // reference lines, labelled at the left end, one above its line and the next below when they are close
  const rs = refs.slice().sort((a, b) => b.value - a.value);
  rs.forEach((r, i) => { const ry = y(r.value), col = C[r.color] || C.saffron, near = i > 0 && Math.abs(y(rs[i - 1].value) - ry) < 14;
    s.append("line").attr("x1", M.l).attr("x2", right).attr("y1", ry).attr("y2", ry).attr("stroke", col).attr("stroke-width", 1.5).attr("stroke-dasharray", "5 4").attr("opacity", .9);
    s.append("text").attr("class", "tag").attr("fill", col).attr("x", right).attr("y", near ? ry + 12 : ry - 4).attr("text-anchor", "end").text(r.label || fmt(r.value)); });
  if (start) { const sy = y(start.value);
    s.append("line").attr("x1", M.l).attr("x2", right).attr("y1", sy).attr("y2", sy).attr("stroke", C.text).attr("stroke-width", 1).attr("stroke-dasharray", "4 3").attr("opacity", .8); }
  const origin = start && !bars ? [{ t: 0, v: +start.value, low: +start.value, high: +start.value, low2: +start.value, high2: +start.value }] : [];
  const fade = sel => anim(sel.attr("opacity", 0), { opacity: 1 }, T);
  const area = (lo, hi, col, op) => { const ps = origin.concat(pts.filter(p => p[lo] != null && p[hi] != null && isFinite(+p[lo]) && isFinite(+p[hi])));
    if (ps.length < 2) return;
    fade(s.append("path").datum(ps).attr("fill", col).attr("fill-opacity", op).attr("d", d3.area().x(p => x(p.t)).y0(p => y(+p[lo])).y1(p => y(+p[hi]))));
    [lo, hi].forEach(k => fade(s.append("path").datum(ps).attr("fill", "none").attr("stroke", col).attr("stroke-width", col === C.blue ? 1.6 : 1.2).attr("stroke-dasharray", col === C.blue ? null : "4 3")
      .attr("d", d3.line().x(p => x(p.t)).y(p => y(+p[k]))))); };
  if (bars) anim(s.selectAll("rect.b").data(pts.filter(p => p.low != null && p.high != null)).join("rect").attr("class", "b").attr("x", p => x(p.t) - 8).attr("width", 16).attr("rx", 5)
    .attr("fill", C.blue).attr("fill-opacity", .28).attr("stroke", C.blue).attr("stroke-width", 1.5).attr("y", p => y((+p.low + +p.high) / 2)).attr("height", 0),
    { y: p => y(+p.high), height: p => Math.max(3, y(+p.low) - y(+p.high)) }, T, (p, i) => i * 70);
  else { if (cone2) area("low2", "high2", C.violet, .1);
    if (cone) area("low", "high", C.blue, .2);
    const line = origin.concat(pts);
    if (line.length > 1) { const p = s.append("path").datum(line).attr("fill", "none").attr("stroke", C.blue).attr("stroke-width", cone ? 1.2 : 2.2).attr("stroke-dasharray", cone ? "2 3" : null)
        .attr("d", d3.line().x(q => x(q.t)).y(q => y(q.v)).curve(d3.curveMonotoneX));
      if (cone) fade(p); else { const len = p.node().getTotalLength(); anim(p.attr("stroke-dasharray", len).attr("stroke-dashoffset", len), { "stroke-dashoffset": 0 }, T); } } }
  anim(s.selectAll("circle.p").data(pts).join("circle").attr("class", "p").attr("cx", p => x(p.t)).attr("cy", p => y(p.v)).attr("fill", vc).attr("stroke", tagBg).attr("stroke-width", 1.5)
    .style("pointer-events", "none").attr("r", 0), { r: cone && !bars ? 2.5 : 4 }, 300, (p, i) => 250 + i * 60);
  // value labels: the line's value at each dot, or a cone's edges; one is skipped when it would run into the one before it
  const put = (get, dy, anchorEnd) => { let last = -1e9; pts.forEach((p, i) => { const v = get(p); if (v == null || !isFinite(+v)) return;
    const txt = fmt(+v), tw = txt.length * 5.8, px = x(p.t), lx = Math.max(M.l + tw / 2 + 2, Math.min(px, w - 2 - tw / 2));
    if (lx - tw / 2 < last + 5) return; last = lx + tw / 2;
    anim(s.append("text").attr("class", "val").style("font-size", "10px").style("pointer-events", "none").style("paint-order", "stroke").attr("stroke", tagBg).attr("stroke-width", 2.5).attr("stroke-opacity", .8)
      .attr("x", lx).attr("y", y(+v) + dy).attr("text-anchor", "middle").text(txt).attr("opacity", 0), { opacity: 1 }, 300, T); }); };
  if (cone) { put(p => p.high, -6); put(p => p.low, 14); } else put(p => p.v, -9);
  // tap: the nearest expiry
  const cur = s.append("line").attr("y1", top).attr("y2", h - bot).attr("stroke", C.muted).attr("stroke-width", 1).attr("opacity", 0).style("pointer-events", "none");
  s.append("rect").attr("x", M.l - 10).attr("y", top).attr("width", right - M.l + 20).attr("height", h - bot - top).attr("fill", "transparent").on("click", e => {
    const mx = d3.pointer(e)[0], p = pts.reduce((a, b) => Math.abs(x(b.t) - mx) < Math.abs(x(a.t) - mx) ? b : a, pts[0]);
    cur.attr("x1", x(p.t)).attr("x2", x(p.t)).attr("opacity", .7);
    const days = p.t === 0 ? "today" : p.t === 1 ? "1 day" : p.t + " days";
    showTip(`<b>${p.label || ""} · ${days}</b><br>` + [cone && p.low != null && p.high != null ? `${d.band || "Range"} ${fmt(+p.low)} – ${fmt(+p.high)}` : "", cone2 && p.low2 != null && p.high2 != null ? `${d.band2 || "Wider"} ${fmt(+p.low2)} – ${fmt(+p.high2)}` : "",
      `${d.name || "Value"} ${fmt(p.v)}`, p.note || ""].filter(Boolean).join("<br>"), Math.max(4, Math.min(e.pageX - 80, w - 230)), e.pageY - 20); });
};
