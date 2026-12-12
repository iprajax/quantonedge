// bump chart: rank of each item through time (1 = best, drawn on top) — data: { t: ["2025-12-31", …], n: 18, yLabel, xLabel, valueLabel?,
//   series: [{ name, ranks: [1..n or null], values?: [number or null] (shown in the tip), color?: palette name (highlighted and labelled; others faint) }] }
// Only coloured series carry an end label (keep them to about 8); every line can be tapped for its rank and value at the nearest date.
R.bump = function (d, h) {
  const s = svg(h), t = (d.t || []).map(v => new Date(v));
  const series = (d.series || []).map(sr => ({ ...sr, pts: (sr.ranks || []).map((r, k) => ({ k, r: r == null ? null : +r, v: (sr.values || [])[k] })).filter(p => p.r != null && t[p.k] && !isNaN(t[p.k])) })).filter(sr => sr.pts.length > 1);
  if (t.length < 2 || !series.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to rank"); return; }
  const n = +d.n || d3.max(series, sr => d3.max(sr.pts, p => p.r));
  const hl = series.filter(sr => sr.color && C[sr.color]);
  const probe = s.append("text").attr("class", "val").style("font-size", "11px");
  let lw = 0; hl.forEach(sr => { probe.text(sr.name); lw = Math.max(lw, probe.node().getComputedTextLength()); }); probe.remove();
  const left = 30, right = W() - Math.min(W() * 0.34, lw + 14), top = 22, bottom = h - 30;
  const x = d3.scaleTime().domain(d3.extent(t)).range([left, right]), y = d3.scaleLinear().domain([1, n]).range([top, bottom]);
  const ticks = [1, 5, 10, 15, 20, 25, 30].filter(v => v < n - 1).concat([n]);
  ticks.forEach(v => { s.append("line").attr("x1", left).attr("x2", right).attr("y1", y(v)).attr("y2", y(v)).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").attr("x", left - 6).attr("y", y(v) + 4).attr("text-anchor", "end").text("#" + v); });
  const step = Math.max(1, Math.ceil(t.length / 5)), xt = t.filter((_, i) => (t.length - 1 - i) % step === 0);
  const gx = s.append("g").attr("transform", `translate(0,${bottom + 4})`).call(d3.axisBottom(x).tickValues(xt).tickFormat(d3.timeFormat("%b")).tickSize(3));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 10).text((d.yLabel || "Rank") + " (1 = best)");
  s.append("text").attr("class", "axl").attr("x", W() - 2).attr("y", h - 2).attr("text-anchor", "end").text(d.xLabel || "Date");

  const line = d3.line().x(p => x(t[p.k])).y(p => y(p.r)).curve(d3.curveBumpX);
  const fmtV = v => v == null || !isFinite(v) ? "" : ` · ${d.valueLabel || "value"} ${(v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1)}%`;
  const tipAt = (e, sr) => { const [mx] = d3.pointer(e, s.node()), when = x.invert(mx);
    const p = sr.pts.reduce((a, b) => Math.abs(t[b.k] - when) < Math.abs(t[a.k] - when) ? b : a), first = sr.pts[0], lastP = sr.pts[sr.pts.length - 1];
    showTip(`<b>${sr.name}</b> · ${d3.timeFormat("%d %b %Y")(t[p.k])}<br>Rank <b>#${p.r}</b> of ${n}${fmtV(p.v)}<br>#${first.r} → #${lastP.r} over the span`, Math.min(e.pageX, W() - 200), e.pageY - 30); };
  const faint = series.filter(sr => !hl.includes(sr)), order = faint.concat(hl);
  order.forEach((sr, i) => {
    const on = hl.includes(sr), col = on ? C[sr.color] : C.dim;
    const path = s.append("path").datum(sr.pts).attr("fill", "none").attr("stroke", col).attr("stroke-width", on ? 2.6 : 1.3).attr("stroke-opacity", on ? 1 : .45).attr("d", line);
    const L = path.node().getTotalLength(); path.attr("stroke-dasharray", L).attr("stroke-dashoffset", L).transition().duration(T).delay(i * 15).attr("stroke-dashoffset", 0);
    if (on) s.selectAll(null).data(sr.pts).join("circle").attr("cx", p => x(t[p.k])).attr("cy", p => y(p.r)).attr("r", 2.6).attr("fill", col).style("pointer-events", "none");
    s.append("path").datum(sr.pts).attr("fill", "none").attr("stroke", "transparent").attr("stroke-width", 10).attr("d", line).on("click", e => { e.stopPropagation(); tipAt(e, sr); });
    if (on) { const lp = sr.pts[sr.pts.length - 1];
      s.append("text").attr("class", "val").style("font-size", "11px").style("fill", col).style("pointer-events", "none").attr("x", x(t[lp.k]) + 6).attr("y", y(lp.r) + 4).text(sr.name)
        .attr("opacity", 0).transition().delay(T).duration(250).attr("opacity", 1); }
  });
};
