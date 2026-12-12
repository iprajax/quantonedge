// act wheel: one spoke per kind of event, grouped into coloured sectors — data: { centre: "235", centreLabel: "filings", unit: "filings", listLabel?: "Top acts",
//   groups: [{ label: "Deals", color: "blue" | "violet" | "green" | "saffron" | "pink" | "red" | "muted",
//              items: [{ label: "Acquisition", value: 27, name?: full name for the tap tip }] }] }
// A spoke's length is its count on a linear scale from the inner ring (the dashed rings are the scale, with their numbers). The longest
// spokes are listed beside the wheel with their counts, the key underneath gives each group's total, and a tap on any spoke shows its exact number and share.
R.actwheel = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "";
  const groups = (d.groups || []).map(g => ({ ...g, items: (g.items || []).map(i => ({ ...i, value: +i.value })).filter(i => i.value > 0) })).filter(g => g.items.length);
  const spokes = groups.flatMap((g, k) => g.items.map(i => ({ ...i, g, k }))), total = d3.sum(spokes, i => i.value);
  if (!spokes.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing beyond routine filings"); return; }
  const colour = g => C[g.color] || C.blue;

  // key: group · total, wrapped under the wheel
  const key = s.append("g"); let kx = 2, ky = 0;
  groups.forEach(g => { const e = key.append("g"), n = d3.sum(g.items, i => i.value);
    e.append("circle").attr("cx", 4).attr("cy", -3.5).attr("r", 3.5).attr("fill", colour(g));
    const t = e.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", 11).text(g.label + " "); t.append("tspan").attr("class", "val").style("font-size", "10.5px").text(n);
    const tw = 11 + t.node().getComputedTextLength() + 9; if (kx + tw > w && kx > 2) { kx = 2; ky += 16; }
    e.attr("transform", `translate(${kx},${ky})`); kx += tw; });
  const keyH = ky + 22; key.attr("transform", `translate(0,${h - keyH + 16})`);

  const R1 = Math.max(36, Math.min(w * 0.27, (h - keyH) / 2 - 12)), R0 = Math.max(20, R1 * 0.32), cx = R1 + 8, cy = (h - keyH) / 2 + 2;
  const gap = groups.length > 1 ? 0.09 : 0, step = (2 * Math.PI - gap * groups.length) / spokes.length, max = d3.max(spokes, i => i.value);
  const r = d3.scaleLinear().domain([0, max]).range([R0 + 2, R1]);
  let a = gap / 2; groups.forEach((g, k) => { g.a0 = a; spokes.filter(i => i.k === k).forEach(i => { i.a0 = a; i.a1 = a + step; a += step; }); g.a1 = a; a += gap; });
  const g = s.append("g").attr("transform", `translate(${cx},${cy})`);
  // the scale: a ring at half and at the full length, each with its number
  const rings = max >= 4 ? [Math.round(max / 2), max] : [max], halo = document.body.classList.contains("light") ? "rgba(255,255,255,.9)" : "rgba(17,21,30,.9)";
  rings.forEach(v => g.append("circle").attr("r", r(v)).attr("fill", "none").attr("stroke", C.muted).attr("stroke-opacity", .45).attr("stroke-dasharray", "2 3"));
  g.selectAll("path.grp").data(groups).join("path").attr("class", "grp").attr("fill", colour)
    .attr("d", q => d3.arc().innerRadius(R1 + 3).outerRadius(R1 + 5.5).cornerRadius(1)({ startAngle: q.a0, endAngle: q.a1 }));
  const tap = (e, i) => { e.stopPropagation(); const p = i.value / total * 100;
    showTip(`<b>${i.name || i.label}</b> ${i.value} ${unit}<br>${i.g.label} · ${p >= 10 ? p.toFixed(0) : p.toFixed(1)}% of the wheel`, Math.max(4, Math.min(e.pageX - 50, w - 200)), e.pageY); };
  const arc = d3.arc().innerRadius(R0).cornerRadius(2).padAngle(Math.min(0.03, step * 0.18)).padRadius(R1);
  g.selectAll("path.hit").data(spokes).join("path").attr("class", "hit").attr("fill", C.text).attr("opacity", .04)
    .attr("d", i => arc({ startAngle: i.a0, endAngle: i.a1, outerRadius: R1 })).on("click", tap);
  g.selectAll("path.sp").data(spokes).join("path").attr("class", "sp").attr("fill", i => colour(i.g)).on("click", tap)
    .transition().duration(T).delay((i, k) => k * 18).attrTween("d", i => { const f = d3.interpolate(R0 + 1, r(i.value)); return t => arc({ startAngle: i.a0, endAngle: i.a1, outerRadius: f(t) }); });
  rings.forEach(v => g.append("text").attr("class", "lbl").style("font-size", "9px").style("paint-order", "stroke").attr("stroke", halo).attr("stroke-width", 2.5)
    .attr("text-anchor", "middle").attr("y", -r(v) + 3).style("pointer-events", "none").text(v));
  const centre = String(d.centre == null ? total : d.centre);
  g.append("text").attr("class", "big").attr("text-anchor", "middle").attr("y", d.centreLabel ? 1 : 5).style("font-size", Math.max(10, Math.min(18, R0 * 2.4 / Math.max(2, centre.length))) + "px").text(centre);
  if (d.centreLabel) g.append("text").attr("class", "lbl").attr("text-anchor", "middle").attr("y", 12).style("font-size", "8.5px").text(d.centreLabel);

  // the longest spokes, named with their numbers
  const lx = cx + R1 + 20, top = spokes.slice().sort((p, q) => q.value - p.value).slice(0, Math.max(3, Math.min(8, Math.floor((h - keyH - 26) / 19)))), rowH = Math.min(22, (h - keyH - 26) / top.length);
  const y0 = Math.max(24, cy - rowH * top.length / 2 + 12);
  const head = s.append("text").attr("class", "axl").attr("x", lx).attr("y", y0 - 14).text(d.listLabel || "Longest spokes");
  const unitHead = s.append("text").attr("class", "axl").attr("x", w - 1).attr("y", y0 - 14).attr("text-anchor", "end").text(unit);
  if (lx + head.node().getComputedTextLength() + 10 > w - 1 - unitHead.node().getComputedTextLength()) unitHead.remove();
  const row = s.selectAll("g.top").data(top).join("g").attr("class", "top").attr("transform", (i, k) => `translate(0,${y0 + k * rowH})`).attr("opacity", 0).on("click", tap);
  row.append("rect").attr("x", lx - 2).attr("y", -6).attr("width", w - lx + 2).attr("height", rowH).attr("fill", "transparent");
  row.append("circle").attr("cx", lx + 4).attr("cy", 4).attr("r", 4).attr("fill", i => colour(i.g));
  const val = row.append("text").attr("class", "val").attr("x", w - 1).attr("y", 8).attr("text-anchor", "end").style("pointer-events", "none").text(i => i.value);
  row.append("text").attr("class", "lbl").attr("x", lx + 13).attr("y", 8).style("pointer-events", "none").text(i => i.label).each(function (i, k) {
    const room = w - 1 - val.nodes()[k].getComputedTextLength() - 6 - (lx + 13); let t = String(i.label), n = t.length;
    while (n > 3 && this.getComputedTextLength() > room) this.textContent = t.slice(0, --n) + "…"; });
  row.transition().duration(350).delay((i, k) => 250 + k * 60).attr("opacity", 1);
};
