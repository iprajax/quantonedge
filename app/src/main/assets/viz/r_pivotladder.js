// pivot ladder — price levels as rungs on one vertical price axis drawn to scale, the last price as a thick line with its own row among them,
// and beside every rung its price and its gap from the last price. The step the last price sits in is shaded.
// data: { unit: "₹" | "" (index levels), last, lastLabel?: "Last", levelLabel?: "Level", priceLabel?: "Price (₹)",
//   rungs: [{ label: "R1", value, kind: "res" | "sup" | "pivot" | "ref", name?: "Resistance 1", note?: text for the tap tip }],
//   edges?: [{ label: "52-week high", value }] }   far-away reference prices: named at the top or bottom edge with their gap, not drawn to scale
R.pivotladder = function (d, h) {
  const s = svg(h), w = W(), last = +d.last, unit = d.unit == null ? "₹" : d.unit;
  const rungs = (d.rungs || []).map(r => ({ ...r, value: +r.value })).filter(r => isFinite(r.value)).sort((a, b) => b.value - a.value);
  if (!rungs.length || !isFinite(last) || last <= 0) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No levels to show"); return; }
  const edges = (d.edges || []).map(e => ({ ...e, value: +e.value })).filter(e => isFinite(e.value));
  const above = edges.filter(e => e.value > last).sort((a, b) => b.value - a.value), below = edges.filter(e => e.value <= last).sort((a, b) => b.value - a.value);
  const light = document.body.classList.contains("light");
  const num = v => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), f = v => unit + num(v);
  const gapOf = v => (v / last - 1) * 100, gap = v => { const g = gapOf(v); return (g > 0 ? "+" : g < 0 ? "−" : "") + Math.abs(g).toFixed(2) + "%"; };
  const col = k => ({ res: C.red, sup: C.green, pivot: C.saffron })[k] || C.muted;
  const top = 30 + above.length * 15, bot = h - 10 - below.length * 15, xA = 46, xB = w - 150, xP = w - 62, xG = w - 2;
  const all = rungs.map(r => r.value).concat([last]), lo = d3.min(all), hi = d3.max(all), pad = (hi - lo || hi * 0.01) * 0.07;
  const y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([bot, top]);

  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.levelLabel || "Level");
  s.append("text").attr("class", "axl").attr("x", xP).attr("y", 9).attr("text-anchor", "end").text(d.priceLabel || (unit ? `Price (${unit})` : "Level value"));
  s.append("text").attr("class", "axl").attr("x", xG).attr("y", 9).attr("text-anchor", "end").text("vs last");
  above.forEach((e, i) => s.append("text").attr("class", "lbl").attr("x", xA).attr("y", 26 + i * 15).text(`↑ ${e.label} ${f(e.value)} · ${gap(e.value)}`));
  below.forEach((e, i) => s.append("text").attr("class", "lbl").attr("x", xA).attr("y", bot + 22 + i * 15).text(`↓ ${e.label} ${f(e.value)} · ${gap(e.value)}`));

  // the step the last price is in
  const up = rungs.filter(r => r.value > last).pop(), dn = rungs.find(r => r.value <= last);
  const y0 = up ? y(up.value) : top - 4, y1 = dn ? y(dn.value) : bot + 4;
  s.append("rect").attr("x", xA).attr("width", xB - xA).attr("y", y0).attr("height", Math.max(1, y1 - y0)).attr("fill", C.blue).attr("opacity", 0).transition().duration(T).attr("opacity", .13);
  s.append("line").attr("x1", xA).attr("x2", xA).attr("y1", top - 6).attr("y2", bot + 6).attr("stroke", C.line);

  // row texts (the rungs' and the last price's) are nudged apart when two prices are close; the lines stay at their true price
  const me = { value: last, label: d.lastLabel || "Last" }, rows = rungs.concat([me]).sort((a, b) => b.value - a.value), step = 15;
  rows.forEach((r, i) => { r.y = y(r.value); r.ly = i ? Math.max(r.y, rows[i - 1].ly + step) : r.y; });
  for (let i = rows.length - 1, lim = bot + 6; i >= 0; i--) { if (rows[i].ly > lim) rows[i].ly = lim; lim = rows[i].ly - step; }
  const tipOf = (e, r) => { e.stopPropagation(); showTip(`<b>${r.name || r.label}</b> ${f(r.value)}<br>${gap(r.value)} from ${me.label.toLowerCase()} ${f(last)}${r.note ? "<br>" + r.note : ""}`,
    Math.max(4, Math.min(e.pageX - 90, w - 216)), r.ly + (r.ly > h / 2 ? -22 : 62)); };
  const g = s.selectAll("g.rung").data(rungs).join("g").attr("class", "rung");
  g.append("line").attr("x1", xA).attr("x2", xA).attr("y1", r => r.y).attr("y2", r => r.y).attr("stroke", r => col(r.kind)).attr("stroke-width", r => r.kind === "pivot" ? 2 : 1.5)
    .attr("stroke-dasharray", r => r.kind === "ref" ? "3 3" : null).transition().duration(T).delay((r, i) => i * 45).attr("x2", xB);
  g.filter(r => Math.abs(r.ly - r.y) > 2).append("line").attr("x1", xB).attr("x2", xB + 8).attr("y1", r => r.y).attr("y2", r => r.ly - 4).attr("stroke", r => col(r.kind)).attr("stroke-opacity", .6);
  g.append("text").attr("class", "tag").attr("fill", r => col(r.kind)).attr("x", 2).attr("y", r => r.ly + 4).text(r => r.label);
  g.append("text").attr("class", "val").attr("x", xP).attr("y", r => r.ly + 4).attr("text-anchor", "end").text(r => f(r.value));
  g.append("text").attr("class", "lbl").attr("x", xG).attr("y", r => r.ly + 4).attr("text-anchor", "end").text(r => gap(r.value));
  g.append("rect").attr("x", 0).attr("width", w).attr("y", r => r.ly - 8).attr("height", 16).attr("fill", "transparent").on("click", tipOf);

  // the last price: a thick line at its true height, and its value in a pill in the price column
  const m = s.append("g").style("opacity", 0).style("pointer-events", "none");
  m.append("line").attr("x1", xA - 6).attr("x2", xB).attr("y1", me.y).attr("y2", me.y).attr("stroke", C.text).attr("stroke-width", 2.5);
  m.append("circle").attr("cx", xA - 6).attr("cy", me.y).attr("r", 3.5).attr("fill", C.text);
  if (Math.abs(me.ly - me.y) > 2) m.append("line").attr("x1", xB).attr("x2", xB + 8).attr("y1", me.y).attr("y2", me.ly - 4).attr("stroke", C.text).attr("stroke-opacity", .6);
  m.append("text").attr("class", "tag").attr("fill", C.text).attr("x", 2).attr("y", me.ly + 4).text(me.label);
  const pill = m.append("rect").attr("y", me.ly - 8).attr("height", 16).attr("rx", 8).attr("fill", C.text);
  const pt = m.append("text").attr("x", xP).attr("y", me.ly + 4).attr("text-anchor", "end").style("font-size", "12.5px").style("font-weight", 700).attr("fill", light ? "#FFFFFF" : "#11151E").text(f(last));
  const tw = pt.node().getComputedTextLength(); pill.attr("x", xP - tw - 7).attr("width", tw + 13);
  m.transition().duration(300).delay(T).style("opacity", 1);
};
