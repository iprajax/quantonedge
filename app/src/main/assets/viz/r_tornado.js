// tornado — one low-to-high range per row around a common centre line, widest range on top, with a dot for where the row is now.
// data: { unit: "₹" | "%" | "", digits?, centre?: 0, centreLabel?: "Your cost", lowLabel, highLabel, nowLabel?,
//         legend?: [text right of the centre, text left of it] (default ["Gain", "Loss"]), xLabel, yLabel,
//         rows: [{ label, low, high, now?, note?: extra text for the tap tip }] }
// Each bar runs from low to high: red left of the centre, green right of it. Rows are sorted here by (high − low).
// The dot's value is printed at the right; the value axis is at the bottom. Tap a row for all three figures.
R.tornado = function (d, h) {
  const s = svg(h), w = W(), c0 = isFinite(+d.centre) ? +d.centre : 0;
  const rows = (d.rows || []).map(r => ({ label: String(r.label == null ? "" : r.label), low: Math.min(+r.low, +r.high), high: Math.max(+r.low, +r.high), now: r.now == null ? null : +r.now, note: r.note }))
    .filter(r => isFinite(r.low) && isFinite(r.high)).sort((a, b) => (b.high - b.low) - (a.high - a.low));
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No ranges to show"); return; }
  const unit = d.unit || "", dg = d.digits == null ? 1 : +d.digits, sign = v => v > c0 ? "+" : v < c0 ? "−" : "";
  const fmt = v => sign(v) + (unit === "₹" ? ax(Math.abs(v)) : Math.abs(v).toFixed(dg) + unit), tick = v => (v < 0 ? "−" : "") + (unit === "₹" ? ax(Math.abs(v)) : +Math.abs(v).toFixed(4) + unit);
  const lg = d.legend || ["Gain", "Loss"], hasNow = rows.some(r => r.now != null && isFinite(r.now)), top = 34, bottom = 36, bh = (h - top - bottom) / rows.length, bar = Math.max(4, Math.min(12, bh - 6));
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(r.label)); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  let VW = 0; if (hasNow) { probe.attr("class", "val").style("font-size", "11px"); rows.forEach(r => { if (r.now != null) { probe.text(fmt(r.now)); VW = Math.max(VW, probe.node().getComputedTextLength()); } }); VW += 8; } probe.remove();
  const all = rows.flatMap(r => [r.low, r.high].concat(r.now == null ? [] : [r.now])).concat([c0]), lo = d3.min(all), hi = d3.max(all);
  const x = d3.scaleLinear().domain(lo === hi ? [lo - 1, hi + 1] : [lo, hi]).nice(4).range([L + 10, w - VW - 6]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).ticks(3).tickFormat(tick).tickSize(-(h - top - bottom)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("line").attr("x1", x(c0)).attr("x2", x(c0)).attr("y1", top - 3).attr("y2", h - bottom).attr("stroke", C.muted).attr("stroke-opacity", .9);
  if (d.centreLabel) s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", Math.max(L + 10, Math.min(w - VW - 6, x(c0)))).attr("y", top - 7).attr("text-anchor", "middle").text(d.centreLabel);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Row");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || (unit ? `Range (${unit})` : "Range"));
  // legend, top right: what the two colours and the dot mean
  let rx = w - 2; const key = (text, draw) => { const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", rx).attr("y", 9).attr("text-anchor", "end").text(text);
    rx -= t.node().getComputedTextLength() + 5; draw(rx - 4); rx -= 16; };
  if (hasNow) key(d.nowLabel || "Now", cx => s.append("circle").attr("cx", cx).attr("cy", 5.5).attr("r", 3.5).attr("fill", C.text));
  if (rows.some(r => r.low < c0)) key(lg[1], cx => s.append("rect").attr("x", cx - 4).attr("y", 2).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", C.red));
  if (rows.some(r => r.high > c0)) key(lg[0], cx => s.append("rect").attr("x", cx - 4).attr("y", 2).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", C.green));
  const tipOf = (e, r) => showTip(`<b>${r.label}</b>${r.now == null ? "" : " · " + (d.nowLabel || "Now") + " " + fmt(r.now)}<br>${d.lowLabel || "Low"} ${fmt(r.low)} · ${d.highLabel || "High"} ${fmt(r.high)}${r.note ? "<br>" + r.note : ""}`, Math.min(e.pageX, w - 200), e.pageY);
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, k) => `translate(0,${top + k * bh})`);
  g.append("rect").attr("x", 0).attr("width", w).attr("height", bh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", "lbl").attr("y", bh / 2 + 4).style("pointer-events", "none").text((r, k) => names[k]);
  const part = (cls, colour, a, b) => g.filter(r => b(r) > a(r)).append("rect").attr("class", cls).attr("rx", 3).attr("y", (bh - bar) / 2).attr("height", bar).attr("fill", colour).attr("fill-opacity", .85)
    .attr("x", x(c0)).attr("width", 0).style("pointer-events", "none").transition().duration(T).delay((r, k) => Math.min(k * 30, 360)).attr("x", r => x(a(r))).attr("width", r => Math.max(1.5, x(b(r)) - x(a(r))));
  part("lo", C.red, r => r.low, r => Math.min(r.high, c0));
  part("hi", C.green, r => Math.max(r.low, c0), r => r.high);
  if (hasNow) {
    g.filter(r => r.now != null && isFinite(r.now)).append("circle").attr("cy", bh / 2).attr("r", Math.min(4.5, bar / 2 + 1.5)).attr("fill", C.text).attr("stroke", C.bg).attr("stroke-opacity", .5).attr("stroke-width", 1)
      .style("pointer-events", "none").attr("cx", x(c0)).transition().duration(T).attr("cx", r => x(r.now));
    g.filter(r => r.now != null && isFinite(r.now)).append("text").attr("class", "val").style("font-size", "11px").style("pointer-events", "none").attr("x", w).attr("text-anchor", "end").attr("y", bh / 2 + 4)
      .style("fill", r => r.now > c0 ? C.green : r.now < c0 ? C.red : C.text).text(r => fmt(r.now));
  }
};
