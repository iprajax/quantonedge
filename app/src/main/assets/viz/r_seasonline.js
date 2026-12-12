// seasonline — this year's path through the calendar against the average past year — data:
// { xLabel, yLabel, year, avgName, bandName, nowName, avg: [[dayOfYear, %], …], band: [[dayOfYear, low %, high %], …], now: [[dayOfYear, %], …] }
// x is the day of the year (1–366) with month ticks; the band is where the middle half of past years stood; the bold line is this year.
R.seasonline = function (d, h) {
  const s = svg(h), w = W();
  const pair = a => (a || []).map(p => ({ t: +p[0], v: +p[1] })).filter(p => isFinite(p.t) && isFinite(p.v));
  const avg = pair(d.avg), now = pair(d.now), band = (d.band || []).map(p => ({ t: +p[0], lo: +p[1], hi: +p[2] })).filter(p => isFinite(p.t) && isFinite(p.lo) && isFinite(p.hi));
  if (avg.length < 2 && now.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough years to draw"); return; }
  const f1 = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + "%";
  const vals = avg.map(p => p.v).concat(now.map(p => p.v), band.map(p => p.lo), band.map(p => p.hi), [0]);
  const top = M.t + 30, right = 52;
  const x = d3.scaleLinear().domain([1, 366]).range([M.l, w - right]);
  const y = d3.scaleLinear().domain(d3.extent(vals)).nice(5).range([h - M.b, top]);
  const yr = +d.year || 2001, starts = [0, 3, 6, 9].map(m => d3.timeDay.count(new Date(yr, 0, 1), new Date(yr, m, 1)) + 1);
  axes(s, x, y, h, { yFmt: v => (+v.toFixed(1)) + "%", yLabel: d.yLabel || "Change (%)", xLabel: d.xLabel || "Month",
    xValues: starts, xFmt: v => ["Jan", "Apr", "Jul", "Oct"][starts.indexOf(v)] || "" });
  s.append("line").attr("x1", M.l).attr("x2", w - right).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", C.muted).attr("stroke-opacity", .7);
  if (band.length > 1) s.append("path").datum(band).attr("fill", C.blue).attr("opacity", 0).attr("d", d3.area().x(p => x(p.t)).y0(p => y(p.lo)).y1(p => y(p.hi)).curve(d3.curveMonotoneX))
    .transition().duration(T).attr("opacity", .16);
  const line = d3.line().x(p => x(p.t)).y(p => y(p.v)).curve(d3.curveMonotoneX);
  if (avg.length > 1) s.append("path").datum(avg).attr("fill", "none").attr("stroke", C.blue).attr("stroke-width", 2).attr("stroke-dasharray", "5 4").attr("d", line);
  if (now.length > 1) { const p = s.append("path").datum(now).attr("fill", "none").attr("stroke", C.saffron).attr("stroke-width", 2.6).attr("d", line), L = p.node().getTotalLength();
    p.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(T).attr("stroke-dashoffset", 0); }
  const end = (pts, col, label) => { if (!pts.length) return null; const p = pts[pts.length - 1];
    s.append("circle").attr("cx", x(p.t)).attr("cy", y(p.v)).attr("r", 3.2).attr("fill", col);
    return { y: y(p.v), col, text: f1(p.v), label, x: x(p.t) }; };
  const tags = [end(now, C.saffron), end(avg, C.blue)].filter(Boolean);
  if (tags.length === 2 && Math.abs(tags[0].y - tags[1].y) < 13) { const up = tags[0].y <= tags[1].y ? 0 : 1; tags[up].y -= 7; tags[1 - up].y += 7; }
  tags.forEach(t => s.append("text").attr("class", "tag").attr("fill", t.col).attr("x", w - 1).attr("text-anchor", "end").attr("y", t.y + 4).text(t.text));
  const key = [[d.nowName || "This year", C.saffron, false], [d.avgName || "Average", C.blue, true]];
  legend(s, key, M.t + 2);
  if (band.length > 1) { const t = s.append("text").attr("class", "lbl").attr("x", M.l + 18).attr("y", M.t + 18).text(d.bandName || "Middle half");
    s.append("rect").attr("x", M.l).attr("y", M.t + 9).attr("width", 14).attr("height", 10).attr("rx", 2).attr("fill", C.blue).attr("opacity", .25); }
  const day = t => d3.timeFormat("%d %b")(new Date(yr, 0, t));
  const near = (pts, t) => pts.length ? pts.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a) : null;
  const rule = s.append("line").attr("y1", top).attr("y2", h - M.b).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  s.append("rect").attr("x", M.l).attr("y", top).attr("width", w - right - M.l).attr("height", h - M.b - top).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const t = x.invert(d3.pointer(e)[0]), a = near(avg, t), b = near(band, t), n = now.length && t <= now[now.length - 1].t + 4 ? near(now, t) : null;
    rule.attr("x1", x(t)).attr("x2", x(t)).style("opacity", 1);
    showTip(`<b>${day(Math.round(t))}</b>` + (n ? ` · ${d.nowName || "This year"} <b>${f1(n.v)}</b>` : "") + (a ? `<br>Average ${f1(a.v)}` : "") + (b ? ` · middle half ${f1(b.lo)} to ${f1(b.hi)}` : ""), Math.max(4, Math.min(x(t) - 90, w - 230)), y(n ? n.v : a ? a.v : 0));
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
