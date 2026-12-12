// beeswarm — every item as one dot on a value axis; dots pile up sideways where values crowd, so the pile shows the distribution.
// data: { xLabel, unit?: "₹" (rupee axis and tips) | "%" | "", log?: true (needs values above zero), lanes?: ["One-way", …] (one row per lane),
//   legend?: [[text, colour name]], refs?: [{ value, label }] (dashed markers, e.g. the median),
//   points: [{ label, value, lane?, color?, note?, tag?: true (print the label beside the dot) }] }
// Tap anywhere: the nearest dot is ringed and read out. Dots sit in place from the first frame and only grow in, so the chart is never blank.
R.beeswarm = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "", money = unit.indexOf("₹") >= 0;
  let pts = (d.points || []).map(p => ({ ...p, v: +p.value })).filter(p => isFinite(p.v));
  const log = !!d.log && pts.length > 0 && pts.every(p => p.v > 0);
  if (!pts.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to plot"); return; }
  const lanes = (d.lanes || []).filter(k => pts.some(p => p.lane === k)), many = lanes.length > 0;
  if (many) pts = pts.filter(p => lanes.indexOf(p.lane) >= 0);
  const fmt = v => money ? short(v) : (Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-IN") : (+v.toFixed(2)).toString()) + unit;
  const tick = v => money ? ax(v) : (Math.abs(v) >= 1000 ? d3.format(".2s")(v) : +v.toFixed(2)) + unit;
  const tipAt = (html, x, y) => { tip.style("white-space", "normal").style("max-width", (w - 16) + "px"); showTip(html, 0, y);
    const tw = tip.node().offsetWidth; tip.style("left", Math.max(4, Math.min(x - tw / 2, w - tw - 4)) + "px"); };
  const top = (d.legend ? 18 : 4) + ((d.refs || []).some(q => q.label) ? 14 : 12), bot = 36, L = many ? Math.min(92, 10 + 6.2 * d3.max(lanes, k => k.length)) : 14, right = w - 14;
  const ext = d3.extent(pts, p => p.v), x = (log ? d3.scaleLog() : d3.scaleLinear()).domain(ext[0] === ext[1] ? [ext[0] * 0.5 || -1, ext[1] * 2 || 1] : ext).range([L + 8, right - 6]);
  if (!log) x.nice();
  // value axis: grid, tick values, name
  const powers = log ? d3.range(Math.ceil(Math.log10(x.domain()[0])), Math.floor(Math.log10(x.domain()[1])) + 1).map(k => Math.pow(10, k)) : null;
  const every = powers ? Math.max(1, Math.ceil(powers.length / Math.max(2, Math.floor((right - L) / 52)))) : 1;
  const axis = d3.axisBottom(x).tickFormat(tick).tickSize(-(h - top - bot));
  if (powers && powers.length > 1) axis.tickValues(powers.filter((p, i) => (powers.length - 1 - i) % every === 0)); else axis.ticks(w < 400 ? 4 : 5);
  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(axis);
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text((d.xLabel || "Value") + (log ? " · log scale" : ""));
  let lx = 2; (d.legend || []).forEach(([k, c]) => { s.append("circle").attr("cx", lx + 5).attr("cy", 8).attr("r", 4.5).attr("fill", C[c] || c);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", lx + 13).attr("y", 12).text(k); lx += 24 + t.node().getComputedTextLength(); });

  // each lane: place dots left to right, each at the free height nearest the lane's centre line. A lane is as tall as its pile needs,
  // and the dots shrink until every lane fits.
  const rows = many ? lanes : [null], avail = h - top - bot;
  const dodge = (list, r) => { const placed = [], gap2 = (2 * r + 0.8) * (2 * r + 0.8), step = r * 0.55; let worst = 0;
    list.forEach(p => { let k = 0, y = 0; for (; k < 400; k++) { y = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * step;
        if (!placed.some(q => q.px - p.px > -2 * r - 1 && (q.px - p.px) * (q.px - p.px) + (q.dy - y) * (q.dy - y) < gap2)) break; }
      p.dy = y; placed.push(p); worst = Math.max(worst, Math.abs(y) + r); }); return worst; };
  pts.forEach(p => p.px = x(p.v));
  const groups = rows.map(k => pts.filter(p => !many || p.lane === k).sort((a, b) => a.px - b.px));
  let r = 5, need = [];
  for (const size of [5, 4.2, 3.5, 2.9, 2.4, 2]) { r = size; need = groups.map(g => Math.max(many ? 48 : 34, 2 * dodge(g, r) + 10)); if (d3.sum(need) <= avail) break; }
  const fit = avail / d3.sum(need), bands = []; let by = top;
  need.forEach(n => { bands.push([by, by + n * fit]); by += n * fit; });
  groups.forEach((g, i) => { const [b0, b1] = bands[i], cy = (b0 + b1) / 2; g.forEach(p => p.py = Math.max(b0 + r, Math.min(b1 - r, cy + p.dy * Math.min(1, fit)))); });
  rows.forEach((k, i) => { if (i > 0) s.append("line").attr("x1", 0).attr("x2", w).attr("y1", bands[i][0]).attr("y2", bands[i][0]).attr("stroke", C.line).attr("stroke-opacity", .7);
    if (k != null) s.append("text").attr("class", "lbl").attr("x", 2).attr("y", (bands[i][0] + bands[i][1]) / 2 + 4).text(k); });
  // reference markers (e.g. the median): a dashed line through every lane, named in the strip above the plot so the name never covers a dot
  (d.refs || []).filter(q => isFinite(+q.value) && (!log || +q.value > 0)).forEach(q => { const rx = x(+q.value); if (rx < L || rx > right) return;
    s.append("line").attr("x1", rx).attr("x2", rx).attr("y1", top - 2).attr("y2", h - bot).attr("stroke", C.saffron).attr("stroke-dasharray", "4 3").attr("stroke-width", 1.4).style("pointer-events", "none");
    if (!q.label) return;
    const t = s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("y", top - 5).attr("text-anchor", "middle").style("pointer-events", "none").text(q.label), half = t.node().getComputedTextLength() / 2;
    t.attr("x", Math.max(half + 1, Math.min(w - half - 1, rx))); });

  const col = p => C[p.color] || p.color || C.blue;
  s.selectAll("circle.p").data(pts).join("circle").attr("class", "p").attr("cx", p => p.px).attr("cy", p => p.py).attr("r", r * 0.55).attr("fill", col).attr("fill-opacity", 0.35).attr("stroke", col).attr("stroke-width", 0.8)
    .style("pointer-events", "none").transition().duration(T * 0.8).attr("r", r).attr("fill-opacity", 0.72);
  // printed labels for tagged dots: beside the dot, or above / below it on a short leader, in the first spot clear of every other dot
  const boxes = pts.map(p => [p.px - r, p.py - r, p.px + r, p.py + r, p]), hit = (a, b, m) => a[0] - m < b[2] && a[2] + m > b[0] && a[1] - m < b[3] && a[3] + m > b[1];
  const probe = s.append("text").attr("class", "val").style("font-size", "10px").style("visibility", "hidden");
  pts.filter(p => p.tag).slice(0, 6).forEach(p => { const txt = String(p.label || "").slice(0, 12), tw = probe.text(txt).node().getComputedTextLength() + 3, ax0 = Math.max(L, Math.min(w - 1 - tw, p.px - tw / 2));
    const spots = [[p.px + r + 3, p.py - 6], [p.px - r - 3 - tw, p.py - 6]].concat([14, 26, 38, 50, 62].flatMap(k => [[ax0, p.py - r - k], [ax0, p.py + r + k - 12]]))
      .map(([a, b]) => [a, b, a + tw, b + 12]).filter(b => b[0] >= L && b[2] <= w - 1 && b[1] >= top - 4 && b[3] <= h - bot);
    const ok = spots.find(b => !boxes.some(o => o[4] !== p && hit(b, o, o[4] ? 3 : 1)));
    if (!ok) return; boxes.push([...ok, null]);
    const up = ok[3] <= p.py - r, gap = up ? p.py - r - ok[3] : ok[1] - p.py - r;
    if (gap > 4 && (up || ok[1] >= p.py + r)) s.append("line").attr("x1", p.px).attr("x2", Math.max(ok[0] + 3, Math.min(ok[2] - 3, p.px))).attr("y1", up ? p.py - r - 1 : p.py + r + 1).attr("y2", up ? ok[3] - 1 : ok[1] + 1)
      .attr("stroke", C.muted).attr("stroke-width", 0.8).attr("opacity", 0.9).style("pointer-events", "none");
    s.append("text").attr("class", "val").style("font-size", "10px").style("pointer-events", "none").attr("x", ok[0] + 1).attr("y", ok[1] + 10).text(txt); });
  probe.remove();
  const ring = s.append("circle").attr("r", r + 3).attr("fill", "none").attr("stroke", C.text).attr("stroke-width", 1.5).style("pointer-events", "none").style("opacity", 0);
  const finder = d3.Delaunay.from(pts, p => p.px, p => p.py);
  s.append("rect").attr("width", w).attr("height", h).attr("fill", "transparent").on("click", e => { const [mx, my] = d3.pointer(e), p = pts[finder.find(mx, my)];
    if (!p || Math.hypot(p.px - mx, p.py - my) > 34) { ring.style("opacity", 0); hideTip(); return; }
    ring.attr("cx", p.px).attr("cy", p.py).style("opacity", 1);
    tipAt(`<b>${p.label || ""}</b> · ${fmt(p.v)}${p.note ? "<br>" + p.note : ""}`, p.px, p.py - r); });
};
