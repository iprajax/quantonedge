// flow river — items on a time axis, in lanes: one mark per item, or per bucket of items (mark area = count); marks that bunch are set side by side.
// data: { lanes: ["Results", …], xLabel?, yLabel?, sizeLabel?: "Bigger = more filings",
//   points: [{ t: "2026-12-11T18:30" (wall-clock time) | "2026-12-11" (day only), lane, n?: count (default 1), label,
//              when?: "Fri 11 Dec, 16:00–20:00" (text for the tap tip when the mark stands for a window of time),
//              tone?: "up" | "down" | "warn" | "flat" (colour; default = the lane's colour), mine?: true (ringed) }] }
// Each lane prints its total on the right; on a clock axis midnight is ruled and labelled with the date. Tap a mark for its time, count and label.
R.flowriver = function (d, h) {
  const s = svg(h), w = W(), lanes = (d.lanes || []).map(String), hasTime = v => String(v || "").length > 10;
  const parse = v => { const t = String(v || ""); return d3.timeParse("%Y-%m-%dT%H:%M")(t.slice(0, 16)) || d3.timeParse("%Y-%m-%d")(t.slice(0, 10)); };
  const pts = (d.points || []).map(p => ({ ...p, t: parse(p.t), n: Math.max(1, +p.n || 1), clock: hasTime(p.t) })).filter(p => p.t && lanes.indexOf(String(p.lane)) >= 0).sort((a, b) => a.t - b.t);
  if (!pts.length || !lanes.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing dated to draw"); return; }
  const clock = pts.some(p => p.clock), toned = pts.some(p => p.tone), top = 18, bot = 38, right = 30;
  const clip = (t, n) => t.length > n ? t.slice(0, n - 1) + "…" : t, names = lanes.map(k => clip(k, 19));
  const L = Math.min(124, 12 + 6.4 * d3.max(names, k => k.length)), band = (h - top - bot) / lanes.length;
  const span = pts[pts.length - 1].t - pts[0].t, pad = Math.max(clock ? 36e5 : 432e5, span * 0.05);
  const x = d3.scaleTime().domain([new Date(+pts[0].t - pad), new Date(+pts[pts.length - 1].t + pad)]).range([L + 10, w - right - 8]);
  const days = Array.from(new Set(pts.map(p => +d3.timeDay.floor(p.t)))).map(v => new Date(v));
  const fmt = !clock ? d3.timeFormat(span > 300 * 864e5 ? "%b '%y" : "%d %b") : span >= 5 * 864e5 ? d3.timeFormat("%d %b")
    : t => d3.timeFormat(t.getHours() || t.getMinutes() ? "%H:%M" : "%a %d %b")(t);
  const axis = !clock && days.length <= 5 ? d3.axisBottom(x).tickValues(days) : d3.axisBottom(x).ticks(w < 420 ? 3 : 5);
  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(axis.tickFormat(fmt).tickSize(4));
  gx.select(".domain").attr("stroke", C.line); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  // keep only tick labels that clear the one before them and the chart's edges
  let lastRight = -Infinity; gx.selectAll(".tick").each(function () { const t = d3.select(this).select("text"), b = t.node().getBBox(),
    cx = +d3.select(this).attr("transform").match(/translate\(([-\d.]+)/)[1], l = cx + b.x, r = cx + b.x + b.width;
    if (l < lastRight + 6 || r > w - 1 || l < 0) d3.select(this).remove(); else lastRight = r; });
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel || "Type");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || (clock ? "Time" : "Date"));
  if (d.sizeLabel) s.append("text").attr("class", "axl").attr("x", 2).attr("y", h - 4).text(d.sizeLabel);
  // midnight rules when the clock axis crosses days, so "yesterday evening" and "this morning" read apart
  if (clock && span < 5 * 864e5) d3.timeDay.range(d3.timeDay.ceil(x.domain()[0]), x.domain()[1]).forEach(m =>
    s.append("line").attr("x1", x(m)).attr("x2", x(m)).attr("y1", top - 4).attr("y2", h - bot).attr("stroke", C.dim).attr("stroke-opacity", .45).attr("stroke-dasharray", "1 4"));
  const cols = [C.blue, C.saffron, C.violet, C.green, C.pink, C.muted], tones = { up: C.green, down: C.red, warn: C.saffron, flat: C.muted };
  const col = p => tones[p.tone] || cols[lanes.indexOf(String(p.lane)) % cols.length];
  const maxN = d3.max(pts, p => p.n), rMax = Math.max(4, Math.min(13, band / 2 - 2)), rMin = Math.min(maxN > 1 ? 3.4 : 5, rMax);
  const rr = d3.scaleSqrt().domain([1, Math.max(2, maxN)]).range([rMin, rMax]);
  lanes.forEach((k, i) => { const cy = top + i * band + band / 2, mine = pts.filter(p => String(p.lane) === k);
    s.append("line").attr("x1", L).attr("x2", w - right).attr("y1", cy).attr("y2", cy).attr("stroke", C.line).attr("stroke-opacity", .6).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").attr("x", 0).attr("y", cy + 4).style("fill", toned ? (tones[(mine[0] || {}).tone] || C.muted) : cols[i % cols.length]).text(names[i]);
    s.append("text").attr("class", "val").attr("x", w - 2).attr("y", cy + 4).attr("text-anchor", "end").style("font-size", "11.5px").text(d3.sum(mine, p => p.n));
    // side-by-side placement inside the lane: the first free slot above or below the centre line
    const placed = [];
    mine.forEach(p => { p.r = maxN > 1 ? rr(p.n) : rMin; p.cx = x(p.t); const room = band / 2 - p.r - 1, step = p.r * 2 + 1, tries = [0];
      for (let k2 = 1; k2 * step <= room + 0.5; k2++) tries.push(-k2 * step, k2 * step);
      const free = tries.find(dy => !placed.some(q => Math.hypot(q.cx - p.cx, q.cy - (cy + dy)) < q.r + p.r + 0.5));
      p.cy = cy + (free == null ? 0 : free); placed.push(p); }); });
  const when = p => p.when || (p.clock ? d3.timeFormat("%a %d %b, %H:%M")(p.t) : d3.timeFormat("%d %b %Y")(p.t));
  const tap = (e, p) => { e.stopPropagation(); const text = clip(String(p.label || ""), 46), head = `${when(p)} · ${clip(String(p.lane), 18)}${p.n > 1 ? " · " + p.n : ""}`;
    showTip(`<b>${head}</b><br>${text}`, Math.max(4, Math.min(e.pageX, w - 12 - 6.3 * Math.max(head.length, text.length))), e.pageY); };
  s.selectAll("circle.e").data(pts).join("circle").attr("class", "e").attr("cx", p => p.cx).attr("cy", p => p.cy).attr("fill", col).attr("fill-opacity", .82)
    .attr("stroke", p => p.mine ? C.text : C.bg).attr("stroke-width", p => p.mine ? 2 : 1).attr("r", 0).on("click", tap)
    .transition().duration(300).delay((p, i) => Math.min(i * 10, T - 300)).attr("r", p => p.r);
  s.selectAll("text.n").data(pts.filter(p => p.n > 1 && p.r >= 7.5)).join("text").attr("class", "n").attr("x", p => p.cx).attr("y", p => p.cy + 3.3).attr("text-anchor", "middle")
    .style("font-size", "9.5px").style("font-weight", 700).style("fill", "#fff").style("pointer-events", "none").text(p => p.n)
    .attr("opacity", 0).transition().delay(T - 250).duration(250).attr("opacity", 1);
};
