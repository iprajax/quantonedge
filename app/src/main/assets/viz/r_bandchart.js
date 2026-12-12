// band chart — for each category, the range a measure has covered and where one marked reading sits in it:
// thin line = lowest to highest, box = the middle half of the readings (25th to 75th percentile), tick = median, dot = the marked reading.
// data: { unit: "%", digits?: 1, yLabel, xLabel, markLabel?: "Now", signed?: true (box green / red by the sign of its median; otherwise one colour),
//   color?: "blue", items: [{ label, short? (axis text when the labels would collide), lo, q1, mid, q3, hi, mark?, n? (number of readings), note? }] }
// The marked value is printed beside its dot when columns are wide, above the column when they are narrower, and left to the tap tip when they are crowded.
R.bandchart = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "", dg = d.digits == null ? 1 : d.digits;
  const items = (d.items || []).map(i => ({ label: String(i.label), short: i.short == null ? String(i.label) : String(i.short), lo: +i.lo, q1: +i.q1, mid: +i.mid, q3: +i.q3, hi: +i.hi, mark: i.mark == null ? NaN : +i.mark, n: i.n, note: i.note }))
    .filter(i => [i.lo, i.q1, i.mid, i.q3, i.hi].every(isFinite));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough readings to draw"); return; }
  const f = v => (v < 0 ? "−" : "") + Math.abs(v).toFixed(dg) + unit, marked = items.some(i => isFinite(i.mark)), markName = d.markLabel || "Now";
  const boxCol = i => d.signed ? (i.mid > 0 ? C.green : i.mid < 0 ? C.red : C.muted) : (C[d.color] || C.blue);

  // legend: what each mark means (wraps to a second row on a narrow screen)
  const key = [["Lowest to highest", "line"], ["Middle half", "box"], ["Median", "tick"]].concat(marked ? [[markName, "dot"]] : []);
  let lx = 2, ly = 24;
  key.forEach(([k, kind]) => {
    const g = s.append("g"), t = g.append("text").attr("class", "lbl").attr("x", 17).text(k), kw = 27 + t.node().getComputedTextLength();
    if (lx + kw > w - 2 && lx > 2) { lx = 2; ly += 15; }
    g.attr("transform", `translate(${lx},${ly})`);
    if (kind === "line") g.append("line").attr("x1", 6).attr("x2", 6).attr("y1", -11).attr("y2", 1).attr("stroke", C.muted).attr("stroke-width", 1.5);
    else if (kind === "box") g.append("rect").attr("x", 1).attr("y", -10).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", d.signed ? C.muted : boxCol(items[0])).attr("fill-opacity", .35).attr("stroke", d.signed ? C.muted : boxCol(items[0]));
    else if (kind === "tick") g.append("line").attr("x1", 0).attr("x2", 12).attr("y1", -4).attr("y2", -4).attr("stroke", C.text).attr("stroke-width", 2);
    else g.append("circle").attr("cx", 6).attr("cy", -4).attr("r", 4).attr("fill", C.saffron);
    lx += kw;
  });
  const top = ly + 16, vals = items.flatMap(i => [i.lo, i.hi].concat(isFinite(i.mark) ? [i.mark] : []));
  const lo = d3.min(vals), hi = d3.max(vals), pad = (hi - lo || Math.abs(hi) || 1) * 0.1;
  const x = d3.scaleBand().domain(items.map(i => i.label)).range([M.l, w - M.r]).padding(0.28);
  const y = d3.scaleLinear().domain([lo >= 0 ? Math.max(0, lo - pad) : lo - pad, hi + pad]).nice().range([h - M.b, top]);
  const crowded = x.step() < 6.4 * d3.max(items, i => i.label.length) + 6, axisText = {}; items.forEach(i => axisText[i.label] = crowded ? i.short : i.label);
  axes(s, x, y, h, { yFmt: v => (v < 0 ? "−" : "") + (+Math.abs(v).toFixed(dg)) + unit, yTicks: 5, xValues: items.map(i => i.label), xFmt: l => axisText[l], yLabel: d.yLabel || "Value", xLabel: d.xLabel || "" });
  const [d0, d1] = y.domain(); if (d0 < 0 && d1 > 0) s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", C.muted);

  // with room between columns the marked value is printed beside its dot, and the boxes are slimmer to leave space for it
  const roomy = x.step() >= 64, above = !roomy && x.step() >= 4 + 7.6 * d3.max(items, i => isFinite(i.mark) ? f(i.mark).length : 0), bw = Math.min(x.bandwidth(), roomy ? 22 : 30), cx = i => x(i.label) + x.bandwidth() / 2;
  const g = s.selectAll("g.b").data(items).join("g").attr("class", "b");
  const wh = g.append("g").attr("stroke", C.muted).attr("stroke-width", 1.5).style("opacity", 0);
  wh.append("line").attr("x1", cx).attr("x2", cx).attr("y1", i => y(i.hi)).attr("y2", i => y(i.lo));
  wh.append("line").attr("x1", i => cx(i) - bw / 4).attr("x2", i => cx(i) + bw / 4).attr("y1", i => y(i.hi)).attr("y2", i => y(i.hi));
  wh.append("line").attr("x1", i => cx(i) - bw / 4).attr("x2", i => cx(i) + bw / 4).attr("y1", i => y(i.lo)).attr("y2", i => y(i.lo));
  wh.transition().duration(T / 2).style("opacity", 1);
  g.append("rect").attr("x", i => cx(i) - bw / 2).attr("width", bw).attr("rx", 3).attr("fill", boxCol).attr("fill-opacity", .32).attr("stroke", boxCol).attr("stroke-width", 1.5)
    .attr("y", i => y(i.mid)).attr("height", 0).transition().duration(T).delay((i, k) => k * 30).attr("y", i => y(i.q3)).attr("height", i => Math.max(1, y(i.q1) - y(i.q3)));
  g.append("line").attr("x1", i => cx(i) - bw / 2).attr("x2", i => cx(i) + bw / 2).attr("y1", i => y(i.mid)).attr("y2", i => y(i.mid)).attr("stroke", C.text).attr("stroke-width", 2);
  const mk = g.filter(i => isFinite(i.mark));
  mk.append("circle").attr("cx", cx).attr("cy", i => y(i.mark)).attr("r", 0).attr("fill", C.saffron).transition().duration(300).delay(T).attr("r", 4.5);
  if (roomy || above) mk.append("text").attr("class", "tag").attr("fill", C.saffron).attr("text-anchor", roomy ? "start" : "middle")
    .attr("x", i => roomy ? cx(i) + bw / 2 + 4 : cx(i)).attr("y", i => roomy ? y(i.mark) + 4 : y(Math.max(i.hi, i.mark)) - 8).text(i => f(i.mark))
    .style("opacity", 0).transition().duration(300).delay(T).style("opacity", 1);
  // the tip opens beside the tapped column where there is room, and in the half of the plot the column's box is not in
  const tipW = 200, side = i => cx(i) < w / 2 ? cx(i) + bw / 2 + 8 : cx(i) - bw / 2 - 8 - tipW, mid = (top + h - M.b) / 2;
  g.append("rect").attr("x", i => x(i.label) - x.step() * 0.14).attr("width", x.step()).attr("y", top).attr("height", h - M.b - top).attr("fill", "transparent")
    .on("click", (e, i) => showTip(`<b>${i.label}</b>${i.n ? " · " + i.n + " readings" : ""}<br>Low ${f(i.lo)} · high ${f(i.hi)}<br>Middle half ${f(i.q1)} to ${f(i.q3)}<br>Median <b>${f(i.mid)}</b>`
      + (isFinite(i.mark) ? ` · ${markName} <b>${f(i.mark)}</b>` : "") + (i.note ? "<br>" + i.note : ""), Math.max(4, Math.min(side(i), w - tipW - 4)), y((i.q1 + i.q3) / 2) < mid ? h - M.b - 36 : top + 44));
};
