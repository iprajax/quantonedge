// chord — what two sets of things share: arcs around a circle joined by ribbons, each as wide as its value.
// data: { unit?: "₹ Cr", aLabel?: "Clients", bLabel?: "Stocks",
//   groups: [{ id, label, side?: "a" | "b", color? (name in the palette), note? }], links: [{ a, b, value, note? }] }
// With sides, "a" groups take the left half and "b" groups the right, so every ribbon crosses the circle and takes the colour of
// its "a" group. Without sides the groups share the whole circle in the order given. An arc is as long as the value of its links.
// Tap an arc to keep only its ribbons and read its total, tap a ribbon to read it, tap empty space to reset.
// Arcs and names are drawn at once and the ribbons only deepen on entry, so the chart is never blank while it animates.
R.chord = function (d, h) {
  const s = svg(h), w = W(), byId = {}, unit = d.unit || "", money = unit.indexOf("₹") >= 0, suffix = unit.replace("₹", "").trim();
  const groups = (d.groups || []).filter(g => g && g.id != null).map(g => ({ ...g, total: 0, used: 0 }));
  groups.forEach(g => byId[g.id] = g);
  const links = (d.links || []).filter(l => l && byId[l.a] && byId[l.b] && +l.value > 0).map(l => ({ ...l, v: +l.value, ga: byId[l.a], gb: byId[l.b] }));
  links.forEach(l => { l.ga.total += l.v; l.gb.total += l.v; });
  const live = groups.filter(g => g.total > 0);
  if (!links.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing shared to show"); return; }
  const tipAt = (html, x, y) => { tip.style("white-space", "normal").style("max-width", (w - 16) + "px"); showTip(html, 0, y);
    const tw = tip.node().offsetWidth; tip.style("left", Math.max(4, Math.min(x - tw / 2, w - tw - 4)) + "px"); };
  const num = v => (money ? "₹" : "") + (v >= 1000 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(v < 10 ? 2 : 1).replace(/\.?0+$/, "")) + (suffix ? " " + suffix : "");
  const sided = live.some(g => g.side === "a") && live.some(g => g.side === "b");
  const top = sided ? 22 : 8, room = Math.min(104, w * 0.25), R0 = Math.max(40, Math.min(w / 2 - room, (h - top - 12) / 2)), R1 = R0 - 9, cx = w / 2, cy = top + (h - top) / 2;
  const palette = [C.blue, C.saffron, C.violet, C.pink, "#4FC3C8", C.muted], col = g => C[g.color] || palette[g.k % palette.length];

  // arcs: each half (or the whole circle) is shared out in proportion to the totals
  const place = (gs, from, to) => { const padA = Math.min(0.045, (to - from) / gs.length / 4), k = (to - from - padA * (gs.length - 1)) / (d3.sum(gs, g => g.total) || 1); let a = from;
    gs.forEach(g => { g.a0 = a; g.a1 = a + g.total * k; g.k1 = k; a = g.a1 + padA; }); };
  if (sided) { const A = live.filter(g => g.side === "a"), B = live.filter(g => g.side !== "a"), gap = 0.16;
    A.forEach((g, i) => g.k = i); B.forEach(g => g.k = 5);
    place(B, gap, Math.PI - gap); place(A.slice().reverse(), Math.PI + gap, 2 * Math.PI - gap); }
  else { live.forEach((g, i) => g.k = i); place(live, 0, 2 * Math.PI - 0.001); }
  live.forEach(g => g.mid = (g.a0 + g.a1) / 2);
  // ribbons leave each arc in the order of where they land, so they fan out instead of crossing
  const far = (g, o) => { let t = (o.mid - g.mid + 2 * Math.PI) % (2 * Math.PI); return -t; };
  live.forEach(g => { const mine = links.filter(l => l.ga === g || l.gb === g).sort((p, q) => far(g, p.ga === g ? p.gb : p.ga) - far(g, q.ga === g ? q.gb : q.ga));
    let a = g.a0; mine.forEach(l => { const span = l.v * g.k1, seg = { startAngle: a, endAngle: a + span, radius: R1 }; a += span; if (l.ga === g) l.sa = seg; else l.sb = seg; }); });

  if (sided) { s.append("text").attr("class", "axl").attr("x", 2).attr("y", 10).text(d.aLabel || "A");
    s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 10).attr("text-anchor", "end").text(d.bLabel || "B"); }
  const reset = () => { rib.interrupt().attr("fill-opacity", 0.5); arcs.attr("opacity", 1); hideTip(); };
  s.append("rect").attr("width", w).attr("height", h).attr("fill", "transparent").on("click", reset);
  const g0 = s.append("g").attr("transform", `translate(${cx},${cy})`), ribbon = d3.ribbon(), arc = d3.arc().innerRadius(R1 + 2).outerRadius(R0).cornerRadius(2);
  const rib = g0.selectAll("path.r").data(links).join("path").attr("class", "r").attr("d", l => ribbon({ source: l.sa, target: l.sb })).attr("fill", l => col(l.ga)).attr("fill-opacity", 0.15)
    .on("click", (e, l) => { e.stopPropagation(); rib.interrupt().attr("fill-opacity", m => m === l ? 0.85 : 0.07); arcs.attr("opacity", g => g === l.ga || g === l.gb ? 1 : 0.3);
      tipAt(`<b>${l.ga.label}</b> ↔ <b>${l.gb.label}</b> · ${num(l.v)}${l.note ? "<br>" + l.note : ""}`, e.pageX, e.pageY); });
  rib.transition().duration(T).attr("fill-opacity", 0.5);
  const arcs = g0.selectAll("path.a").data(live).join("path").attr("class", "a").attr("fill", col).attr("d", g => arc({ startAngle: g.a0, endAngle: g.a1 }))
    .on("click", (e, g) => { e.stopPropagation(); rib.interrupt().attr("fill-opacity", l => l.ga === g || l.gb === g ? 0.8 : 0.05); arcs.attr("opacity", o => o === g || links.some(l => (l.ga === g && l.gb === o) || (l.gb === g && l.ga === o)) ? 1 : 0.3);
      tipAt(`<b>${g.label}</b> · ${num(g.total)}${g.note ? "<br>" + g.note : ""}`, cx + Math.sin(g.mid) * R0, cy - Math.cos(g.mid) * R0); });

  // names outside the circle, pushed apart on each side so they never overlap; a short leader when a name had to move
  const LH = 12, maxChars = Math.max(4, Math.floor((w / 2 - R0 - 12) / 5.7));
  [live.filter(g => Math.sin(g.mid) >= 0), live.filter(g => Math.sin(g.mid) < 0)].forEach((side, right) => {
    const ls = side.map(g => ({ g, y: cy - Math.cos(g.mid) * (R0 + 6) })).sort((p, q) => p.y - q.y);
    for (let i = 1; i < ls.length; i++) ls[i].y = Math.max(ls[i].y, ls[i - 1].y + LH);
    const over = ls.length ? ls[ls.length - 1].y - (h - 4) : 0;
    if (over > 0) { ls[ls.length - 1].y -= over; for (let i = ls.length - 2; i >= 0; i--) ls[i].y = Math.min(ls[i].y, ls[i + 1].y - LH); }
    ls.forEach(({ g, y }) => { const ax0 = cx + Math.sin(g.mid) * (R0 + 2), ay0 = cy - Math.cos(g.mid) * (R0 + 2), dy = y - ay0;
      const reach = Math.sqrt(Math.max(0, (R0 + 8) * (R0 + 8) - (y - cy) * (y - cy))), tx = right === 0 ? Math.max(cx + reach, ax0 + 4) : Math.min(cx - reach, ax0 - 4);
      const raw = String(g.label || ""), name = raw.length > maxChars ? raw.slice(0, maxChars - 1) + "…" : raw;
      if (Math.abs(dy) > 5) s.append("line").attr("x1", ax0).attr("y1", ay0).attr("x2", tx + (right === 0 ? -2 : 2)).attr("y2", y).attr("stroke", C.dim).attr("stroke-width", 0.8).style("pointer-events", "none");
      const t = s.append("text").attr("class", g.side === "a" ? "lbl" : "val").style("font-size", "10.5px").style("pointer-events", g.side === "a" ? "none" : null)
        .attr("x", tx).attr("y", y + 3.5).attr("text-anchor", right === 0 ? "start" : "end").text(name);
      for (let n = name.length, space = (right === 0 ? w - tx : tx) - 2; n > 3 && t.node().getComputedTextLength() > space; ) t.text(name.slice(0, --n).trimEnd() + "…"); });      // measured, so a name never runs off the edge
  });
};
