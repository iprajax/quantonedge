// areashare — how a whole (100%) is shared out, period by period, as stacked bands —
// data: { series: ["Promoters", "Foreign inst.", …], colors?: ["violet", "blue", …], yLabel?, xLabel?,
//   points: [{ t: "2026-09-30", label?: "Sep 2026", values: [13.9, 27.44, …] }] }
// Each period is scaled to 100 so the bands fill the height; the latest share is printed inside every band thick enough to hold it.
// Tap anywhere to read all the shares of the nearest period.
R.areashare = function (d, h) {
  const s = svg(h), w = W(), day = d3.timeParse("%Y-%m-%d"), names = d.series || [];
  const pts = (d.points || []).map(p => ({ ...p, t: day(String(p.t || "").slice(0, 10)), values: (p.values || []).map(v => Math.max(0, +v || 0)) }))
    .filter(p => p.t && d3.sum(p.values) > 0).sort((a, b) => a.t - b.t);
  if (pts.length < 2 || !names.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Needs at least two periods"); return; }
  const order = [C.violet, C.blue, C.saffron, C.green, C.pink, C.muted, C.red], col = k => C[(d.colors || [])[k]] || order[k % order.length];
  // legend on top, wrapping to as many lines as it needs
  let x0 = 0, yy = 10;
  names.forEach((n, k) => { const g = s.append("g"), t = g.append("text").attr("class", "lbl").attr("x", 13).attr("y", 4).text(n), lw = 22 + t.node().getComputedTextLength();
    if (x0 + lw > w && x0 > 0) { x0 = 0; yy += 16; }
    g.attr("transform", `translate(${x0},${yy})`); g.append("rect").attr("y", -5).attr("width", 9).attr("height", 9).attr("rx", 2).attr("fill", col(k)); x0 += lw; });
  const top = yy + 26, bottom = h - 30, left = 30, right = w - 4;
  const rows = pts.map(p => { const tot = d3.sum(p.values); const o = { t: p.t, label: p.label, raw: p.values }; names.forEach((n, k) => o[k] = (p.values[k] || 0) / tot * 100); return o; });
  const stack = d3.stack().keys(names.map((n, k) => k))(rows);
  const x = d3.scaleTime().domain(d3.extent(rows, r => r.t)).range([left, right]), y = d3.scaleLinear().domain([0, 100]).range([bottom, top]);
  const gy = s.append("g").attr("transform", `translate(${left},0)`).call(d3.axisLeft(y).tickValues([0, 25, 50, 75, 100]).tickFormat(v => v + "%").tickSize(3));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line); gy.selectAll("text").attr("class", "lbl").style("font-size", "10px");
  const ticks = rows.length <= 5 ? rows.map(r => r.t) : d3.range(0, rows.length, Math.ceil(rows.length / 4)).map(i => rows[i].t).concat([rows[rows.length - 1].t]);
  const fmt = (rows[rows.length - 1].t - rows[0].t) / 864e5 > 250 ? d3.timeFormat("%b '%y") : d3.timeFormat("%b");
  const gx = s.append("g").attr("transform", `translate(0,${bottom})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat(fmt).tickSize(3));
  gx.select(".domain").attr("stroke", C.line); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  gx.selectAll(".tick text").each(function (v, i, all) { const b = this.getBoundingClientRect(); if (i === all.length - 1 && b.right > w - 1) d3.select(this).attr("text-anchor", "end").attr("dx", 2); if (i === 0) d3.select(this).attr("text-anchor", "start").attr("dx", -2); });
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 3).attr("text-anchor", "end").text(d.xLabel || "Period");
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", top - 8).text(d.yLabel || "Share of the whole");
  const clip = s.append("defs").append("clipPath").attr("id", "asclip").append("rect").attr("x", left).attr("y", top - 2).attr("height", bottom - top + 4).attr("width", 0);
  const area = d3.area().x(p => x(p.data.t)).y0(p => y(p[0])).y1(p => y(p[1])).curve(d3.curveMonotoneX);
  s.append("g").attr("clip-path", "url(#asclip)").selectAll("path").data(stack).join("path").attr("d", area).attr("fill", (sr, k) => col(k)).attr("fill-opacity", .82)
    .attr("stroke", C.line).attr("stroke-width", .6);
  clip.transition().duration(T).attr("width", right - left);
  // the latest share, inside each band that is tall enough at the right edge
  const last = rows.length - 1;
  stack.forEach((sr, k) => { const p = sr[last], hh = y(p[0]) - y(p[1]); if (hh < 13) return;
    s.append("text").attr("class", "val").style("font-size", "11px").style("fill", "#fff").style("paint-order", "stroke").style("stroke", "rgba(0,0,0,.35)").style("stroke-width", "2px")
      .attr("x", right - 4).attr("y", (y(p[0]) + y(p[1])) / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none")
      .text(rows[last].raw[k].toFixed(rows[last].raw[k] >= 10 ? 1 : 2) + "%").attr("opacity", 0).transition().delay(T).duration(200).attr("opacity", 1); });
  const rule = s.append("line").attr("y1", top).attr("y2", bottom).attr("stroke", C.text).attr("stroke-opacity", .7).attr("stroke-dasharray", "2 3").style("opacity", 0);
  s.append("rect").attr("x", left).attr("y", top).attr("width", right - left).attr("height", bottom - top).attr("fill", "transparent").on("click", e => {
    e.stopPropagation(); const i = d3.bisector(r => r.t).center(rows, x.invert(d3.pointer(e)[0])), r = rows[i];
    rule.attr("x1", x(r.t)).attr("x2", x(r.t)).style("opacity", 1);
    let html = `<b>${r.label || d3.timeFormat("%d %b %Y")(r.t)}</b>`;
    names.forEach((n, k) => { html += `<br><span style="color:${col(k)}">■</span> ${n} <b>${r.raw[k].toFixed(2)}%</b>`; });
    showTip(html, x(r.t) < w / 2 ? x(r.t) + 10 : x(r.t) - 170, top + 30);
  });
};
