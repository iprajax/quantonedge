// orbit — things that hold one centre, on concentric rings by family — data: { centre: "INFY", sub?, unit: "%", valueLabel: "1Y return",
//   rings: [{ name: "Broad", items: [{ label, value (number, or null when unknown) }] }] }   (first ring innermost)
// A dot's colour is its value on a red–grey–green scale (grey ring = no value); each ring is named with its count.
R.orbit = function (d, h) {
  const s = svg(h), w = W(), rings = (d.rings || []).map(r => ({ name: r.name, items: (r.items || []).filter(i => i && i.label) })).filter(r => r.items.length);
  if (!rings.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to place"); return; }
  const unit = d.unit || "", fmt = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + unit;
  const legendH = 30, cx = w / 2, cy = (h - legendH) / 2 + 2, R = Math.min(w / 2 - 10, (h - legendH) / 2 - 4), R0 = 24;
  const gap = (R - R0) / rings.length, rad = k => R0 + gap * (k + 0.75), dotR = Math.max(3.5, Math.min(6, gap / 3.2));
  const vals = rings.flatMap(r => r.items.map(i => i.value)).filter(v => v != null && isFinite(+v)).map(Number);
  const m = Math.max(1, d3.max(vals, v => Math.abs(v)) || 1);
  const col = d3.scaleLinear().domain([-m, 0, m]).range([C.red, C.dim, C.green]).clamp(true);

  rings.forEach((r, k) => {
    const rr = rad(k);
    s.append("circle").attr("cx", cx).attr("cy", cy).attr("r", rr).attr("fill", "none").attr("stroke", C.line).attr("stroke-dasharray", "2 3");
    const t = s.append("text").attr("class", "axl").style("font-size", "9.5px").attr("x", cx).attr("y", cy - rr + 3.5).attr("text-anchor", "middle").text(r.name + " · " + r.items.length);
    const tw = t.node().getComputedTextLength();
    // dots go round the ring, leaving room for its name at the top
    const skip = Math.min(Math.PI, (tw + 8 + 2 * dotR) / rr), n = r.items.length, span = 2 * Math.PI - skip;
    r.items.forEach((it, i) => {
      const a = -Math.PI / 2 + skip / 2 + span * (i + 0.5) / n;
      it.x = cx + Math.cos(a) * rr; it.y = cy + Math.sin(a) * rr; it.ring = r.name;
    });
  });

  const dots = rings.flatMap(r => r.items);
  s.selectAll("circle.dot").data(dots).join("circle").attr("class", "dot").attr("cx", cx).attr("cy", cy).attr("r", dotR)
    .attr("fill", i => i.value == null ? "none" : col(+i.value)).attr("stroke", i => i.value == null ? C.muted : col(+i.value)).attr("stroke-width", 1.5)
    .style("cursor", "pointer")
    .on("click", (e, i) => { e.stopPropagation(); showTip(`<b>${i.label}</b> · ${i.ring}<br>${d.valueLabel || "Value"}: <b>${i.value == null ? "no data" : fmt(+i.value)}</b>`, Math.min(e.pageX, w - 190), e.pageY); })
    .transition().duration(T).delay((i, k) => k * 12).attr("cx", i => i.x).attr("cy", i => i.y);

  s.append("circle").attr("cx", cx).attr("cy", cy).attr("r", R0 - 2).attr("fill", C.blue).attr("fill-opacity", .16).attr("stroke", C.blue).attr("stroke-width", 1.5);
  const ct = s.append("text").attr("class", "val").attr("x", cx).attr("y", cy + 4).attr("text-anchor", "middle").text(d.centre || "");
  if (ct.node().getComputedTextLength() > (R0 - 4) * 2) ct.style("font-size", "10px");

  // colour legend: worst → 0 → best, and what a hollow dot means
  const ly = h - legendH + 12, lw = Math.min(120, w * 0.4), lx = 2;
  const grad = s.append("defs").append("linearGradient").attr("id", "orbitGrad");
  [[0, C.red], [50, C.dim], [100, C.green]].forEach(([o, c]) => grad.append("stop").attr("offset", o + "%").attr("stop-color", c));
  s.append("rect").attr("x", lx).attr("y", ly).attr("width", lw).attr("height", 6).attr("rx", 3).attr("fill", "url(#orbitGrad)");
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx).attr("y", ly + 18).text(fmt(-m));
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + lw).attr("y", ly + 18).attr("text-anchor", "end").text(fmt(m));
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + lw + 8).attr("y", ly + 7).text(d.valueLabel || "Value");
  if (dots.some(i => i.value == null)) {
    s.append("circle").attr("cx", lx + lw + 12).attr("cy", ly + 15).attr("r", 4).attr("fill", "none").attr("stroke", C.muted).attr("stroke-width", 1.5);
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + lw + 20).attr("y", ly + 18).text("no data");
  }
  if (d.sub) s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", w - 2).attr("y", ly + 18).attr("text-anchor", "end").text(d.sub);
};
