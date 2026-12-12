// polarmonth — the twelve calendar months as spokes of a dial — data:
// { unit: "%", current?: 0–11, from?, to?, months: [{ label: "Jan", avg, median, up, n, values: [[year, %], …] }] }
// Wedge: the month's average return, outward and green above the zero ring, inward and red below it. Tick across the wedge: the median.
// Outside each spoke: years up out of years counted. Tap a month to read it in the centre (with its best and worst year in a tip).
R.polarmonth = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit == null ? "%" : d.unit;
  const ms = (d.months || []).filter(m => m && isFinite(+m.avg)).map(m => ({ ...m, avg: +m.avg, values: (m.values || []).filter(p => isFinite(+p[1])).map(p => [p[0], +p[1]]) }));
  if (ms.length < 3) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough months to draw"); return; }
  const f1 = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + unit;
  const marks = ms.flatMap(m => [m.avg, isFinite(+m.median) ? +m.median : m.avg]);
  const lo = Math.min(0, d3.min(marks)) * 1.1, hi = Math.max(0, d3.max(marks)) * 1.1 || 1;
  const cx = w / 2, cy = h / 2 + 2, Rr = Math.min(w / 2 - 46, h / 2 - 48), r0 = Rr * 0.3;
  const r = d3.scaleLinear().domain([lo, hi]).range([r0, Rr]).clamp(true), z = r(0), n = ms.length, step = 2 * Math.PI / 12;
  const g = s.append("g").attr("transform", `translate(${cx},${cy})`);
  const ticks = r.ticks(3).filter(t => r(t) > r0 + 4 || t === 0);
  ticks.forEach(t => { g.append("circle").attr("r", r(t)).attr("fill", "none").attr("stroke", t === 0 ? C.muted : C.line).attr("stroke-width", t === 0 ? 1.2 : 1).attr("stroke-dasharray", t === 0 ? null : "2 3");
 });
  const ang = m => (+m.index) * step;
  ms.forEach((m, i) => { m.index = d.months.indexOf(d.months.find(q => q.label === m.label)); if (m.index < 0) m.index = i; });
  const arc = d3.arc().startAngle(m => ang(m) - step * 0.4).endAngle(m => ang(m) + step * 0.4).padAngle(0.01).cornerRadius(2);
  const cur = isFinite(+d.current) ? ms.find(m => m.index === +d.current) : null;
  const wedges = g.selectAll("path.wd").data(ms).join("path").attr("class", "wd")
    .attr("fill", m => m.avg >= 0 ? C.green : C.red).attr("fill-opacity", m => m === cur ? .95 : .7)
    .attr("stroke", m => m === cur ? C.text : "none").attr("stroke-width", 1.2)
    .attr("d", m => arc({ ...m, innerRadius: z, outerRadius: z }));
  wedges.transition().duration(T).attrTween("d", m => { const it = d3.interpolate(z, r(m.avg));
    return t => { const e = it(t); return arc({ ...m, innerRadius: Math.min(z, e), outerRadius: Math.max(z, e) }); }; });
  ms.filter(m => isFinite(+m.median)).forEach(m => { const a0 = ang(m) - step * 0.34, a1 = ang(m) + step * 0.34, rr = r(+m.median);
    g.append("path").attr("d", d3.arc().innerRadius(rr - 1).outerRadius(rr + 1).startAngle(a0).endAngle(a1)()).attr("fill", C.text).attr("opacity", 0)
      .style("pointer-events", "none").transition().duration(300).delay(T * 0.7).attr("opacity", .85); });
  ms.forEach(m => { const a = ang(m), lr = Rr + 13, sx = Math.sin(a), sy = -Math.cos(a), anchor = Math.abs(sx) < 0.3 ? "middle" : sx > 0 ? "start" : "end";
    g.append("text").attr("class", "lbl").attr("x", sx * lr).attr("y", sy * lr + 2).attr("text-anchor", anchor).style("font-weight", m === cur ? 700 : null).style("fill", m === cur ? C.text : null).text(m.label);
    if (isFinite(+m.up) && isFinite(+m.n)) g.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", sx * lr).attr("y", sy * lr + 13).attr("text-anchor", anchor).text(`${m.up}/${m.n}`); });
  const c1 = g.append("text").attr("class", "val").attr("text-anchor", "middle").attr("y", -3), c2 = g.append("text").attr("class", "lbl").style("font-size", "10px").attr("text-anchor", "middle").attr("y", 11);
  const show = m => { c1.text(`${m.label} ${f1(m.avg)}`); c2.text(isFinite(+m.up) ? `up ${m.up} of ${m.n}` : ""); };
  if (cur) show(cur); else { c1.text("Avg by month"); }
  const hit = d3.arc().innerRadius(r0 * 0.6).outerRadius(Rr + 24).startAngle(m => ang(m) - step / 2).endAngle(m => ang(m) + step / 2);
  g.selectAll("path.hit").data(ms).join("path").attr("class", "hit").attr("d", hit).attr("fill", "transparent").on("click", (e, m) => {
    show(m); wedges.attr("stroke", q => q === m ? C.text : "none");
    const best = m.values.reduce((a, b) => b[1] > a[1] ? b : a, m.values[0] || [0, 0]), worst = m.values.reduce((a, b) => b[1] < a[1] ? b : a, m.values[0] || [0, 0]);
    showTip(`<b>${m.label}</b> · average ${f1(m.avg)}${isFinite(+m.median) ? ` · median ${f1(+m.median)}` : ""}<br>up ${m.up} of ${m.n} · best ${f1(best[1])} (${best[0]}) · worst ${f1(worst[1])} (${worst[0]})`, Math.max(4, Math.min(e.pageX - 120, w - 260)), e.pageY);
  });
  const rings = ticks.filter(t => t !== 0).map(f1).join(", ");
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", 2).attr("y", h - 4).text(`Solid ring 0${unit}` + (rings ? ` · dashed ${rings}` : ""));
  if (d.from && d.to) s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(`Month · ${d.from}–${d.to}`);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text("Radius: return " + unit);
};
