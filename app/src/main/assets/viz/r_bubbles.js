// packed bubbles in group rings — data: { unit: "headlines", colorBy: "group" | "tone",
//   groups: [{ name, color?: "violet" | "blue" | … (colorBy group), items: [{ label, short?: shorter text drawn in the bubble, value, tone?: −1…1 (colorBy tone), note? }] }] }
// Bubble area = value. Each group is a ring; colour is the group's (named in the legend) or the item's tone (red … grey … green, rings named on their rim).
// A bubble prints its label only when the whole label fits, and its value when there is room; tap any bubble or ring for the exact figure.
R.bubbles = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "", byTone = d.colorBy === "tone";
  const pal = [C.violet, C.blue, C.saffron, C.pink, C.green, C.muted, C.red, C.dim];
  const groups = (d.groups || []).map((g, k) => ({ name: String(g.name || ""), col: C[g.color] || pal[k % pal.length],
    children: (g.items || []).filter(i => isFinite(+i.value) && +i.value > 0).map(i => ({ ...i, value: +i.value })) })).filter(g => g.children.length);
  if (!groups.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const toneCol = d3.scaleLinear().domain([-1, 0, 1]).range([C.red, C.dim, C.green]).clamp(true);
  const fill = n => byTone ? toneCol(+n.data.tone || 0) : n.parent.data.col;
  const wrap = t => { const out = []; let line = ""; String(t || "").split(" ").forEach(x => { if ((line + " " + x).trim().length > 38 && line) { out.push(line); line = x; } else line = (line + " " + x).trim(); });
    if (line) out.push(line); return out.slice(0, 3).join("<br>") + (out.length > 3 ? "…" : ""); };
  const amount = v => v + (unit ? " " + unit : "");

  // legend at the bottom, wrapped onto as many lines as it needs
  const items = byTone ? [["Downbeat", C.red], ["Mixed / neutral", C.dim], ["Upbeat", C.green]] : groups.map(g => [g.name, g.col]);
  const lg = s.append("g"), rows = [[]]; let x0 = 0;
  items.forEach(([k, c]) => { const t = lg.append("text").attr("class", "lbl").style("font-size", "10.5px").text(k), tw = t.node().getComputedTextLength() + 18;
    if (x0 + tw > w && x0 > 0) { rows.push([]); x0 = 0; } rows[rows.length - 1].push({ t, c, x: x0 }); x0 += tw + 6; });
  const legH = rows.length * 14 + 4, ph = h - legH;
  rows.forEach((r, i) => r.forEach(({ t, c, x }) => { const y = ph + 12 + i * 14;
    lg.append("circle").attr("cx", x + 5).attr("cy", y - 4).attr("r", 4.5).attr("fill", c); t.attr("x", x + 13).attr("y", y); }));

  const root = d3.hierarchy({ children: groups }).sum(n => n.children ? 0 : n.value).sort((a, b) => b.value - a.value);
  d3.pack().size([w, ph]).padding(n => n.depth === 0 ? 5 : 2)(root);
  const tap = (e, html) => { e.stopPropagation(); showTip(html, Math.min(e.pageX, w - 200), e.pageY); };
  const rings = root.children || [];
  s.selectAll("circle.g").data(rings).join("circle").attr("class", "g").attr("cx", n => n.x).attr("cy", n => n.y).attr("r", n => n.r)
    .attr("fill", n => byTone ? C.line : n.data.col).attr("fill-opacity", byTone ? 0.22 : 0.08).attr("stroke", n => byTone ? C.muted : n.data.col).attr("stroke-opacity", .55).attr("stroke-width", 1)
    .on("click", (e, n) => tap(e, `<b>${n.data.name}</b> · ${amount(n.value)} · ${n.children.length} item${n.children.length > 1 ? "s" : ""}`));
  const leaves = root.leaves();
  const g = s.selectAll("g.b").data(leaves).join("g").attr("class", "b").attr("transform", n => `translate(${n.x},${n.y})`);
  g.append("circle").attr("r", 0).attr("fill", fill).attr("fill-opacity", .88).attr("stroke", n => byTone ? "none" : fill(n)).attr("stroke-width", 1)
    .on("click", (e, n) => tap(e, `<b>${n.data.label}</b> · ${n.parent.data.name}<br>${amount(n.data.value)}${byTone ? " · net tone " + ((+n.data.tone || 0) > 0 ? "+" : "") + Math.round((+n.data.tone || 0) * 100) + "%" : ""}${n.data.note ? "<br>" + wrap(n.data.note) : ""}`))
    .transition().duration(T).delay((n, i) => i * 12).attr("r", n => n.r);
  const probe = s.append("text").style("font-size", "10.5px").style("font-weight", 600), wide = {};
  const fits = (t, px) => { if (wide[t] == null) wide[t] = probe.text(t).node().getComputedTextLength(); return wide[t] <= px; };
  const name = n => String(n.data.short || n.data.label), named = n => fits(name(n), 2 * n.r - 6);
  g.filter(n => n.r >= 12 && named(n)).append("text").attr("text-anchor", "middle").attr("y", n => n.r >= 20 ? -1 : 4).style("font-size", "10.5px").style("font-weight", 600)
    .style("fill", "#fff").style("pointer-events", "none").text(name);
  g.filter(n => n.r >= 20 || (n.r >= 9 && !named(n))).append("text").attr("text-anchor", "middle").attr("y", n => named(n) ? 12 : 4).style("font-size", "10px").style("fill", "#fff")
    .style("opacity", .85).style("pointer-events", "none").text(n => n.data.value);
  // in tone mode the rings carry the group names (colour already means tone): on the rim, drawn last so bubbles never cover them
  if (byTone) rings.filter(n => n.r >= 24).forEach(n => {
    const t = n.data.name; if (!fits(t, Math.min(2 * n.r - 4, 170))) return;
    const y = Math.max(7, n.y - n.r + 2), lab = s.append("g").style("pointer-events", "none");
    const txt = lab.append("text").attr("x", n.x).attr("y", y + 3.5).attr("text-anchor", "middle").attr("class", "val").style("font-size", "10px").text(t);
    const bw = txt.node().getComputedTextLength() + 8;
    lab.insert("rect", "text").attr("x", n.x - bw / 2).attr("y", y - 6).attr("width", bw).attr("height", 13).attr("rx", 6)
      .attr("fill", C.line).attr("fill-opacity", 0.95).attr("stroke", C.muted).attr("stroke-opacity", .6);
  });
  probe.remove();
};
