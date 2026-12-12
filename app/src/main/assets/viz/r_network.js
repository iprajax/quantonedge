// network — who is joined to whom: nodes tied by weighted links, laid out once by a force simulation (no loop afterwards).
// data: { hubLabel?: "stock", leafLabel?: "client", sizeLabel?: "size = deal value", legend?: [[text, colour name]],
//   nodes: [{ id, label, short? (label printed on the chart), kind?: "hub" (square, always labelled) | "leaf" (circle), value, color?, note?,
//     tag?: true (a leaf to label before the larger ones) }],
//   links: [{ a, b, value, color?, note? }] }
// Node area and link width follow `value`. Leaves are labelled where there is room: tagged ones first, then the largest.
// Tap a node to light up its links and read it, tap a link to read it, tap empty space to reset.
// Everything is in place from the first frame; on entry the nodes only grow and the links deepen, so the chart is never blank.
R.network = function (d, h) {
  const s = svg(h), w = W(), byId = {};
  const nodes = (d.nodes || []).filter(n => n && n.id != null).map(n => ({ ...n, v: Math.max(0, +n.value || 0), hub: n.kind === "hub" }));
  nodes.forEach(n => byId[n.id] = n);
  const links = (d.links || []).filter(l => l && byId[l.a] && byId[l.b] && +l.value > 0).map(l => ({ ...l, v: +l.value, source: byId[l.a], target: byId[l.b] }));
  const live = nodes.filter(n => links.some(l => l.source === n || l.target === n));
  if (!links.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No links to draw"); return; }
  const tipAt = (html, x, y) => { tip.style("white-space", "normal").style("max-width", (w - 16) + "px"); showTip(html, 0, y);
    const tw = tip.node().offsetWidth; tip.style("left", Math.max(4, Math.min(x - tw / 2, w - tw - 4)) + "px"); };
  const top = 34, pad = 8, bottom = h - 14;
  const rr = d3.scaleSqrt().domain([0, d3.max(live, n => n.v) || 1]).range([4, live.length > 45 ? 14 : 17]), rad = n => rr(n.v);
  const lw = d3.scaleSqrt().domain([0, d3.max(links, l => l.v) || 1]).range([0.8, links.length > 30 ? 4.5 : 6]);
  const col = (o, base) => C[o.color] || base;

  // layout: a fixed number of simulation steps, nodes kept inside the frame, then stretched to use the whole frame
  const box = n => { n.x = Math.max(pad + rad(n), Math.min(w - pad - rad(n), n.x)); n.y = Math.max(top + rad(n), Math.min(bottom - rad(n), n.y)); };
  const sim = d3.forceSimulation(live)
    .force("link", d3.forceLink(links).distance(l => 20 + rad(l.source) + rad(l.target)).strength(0.35))
    .force("charge", d3.forceManyBody().strength(n => -55 - rad(n) * 7).distanceMax(110))     // short reach: separate groups pack beside each other instead of fleeing to the edges
    .force("collide", d3.forceCollide(n => rad(n) + (n.hub ? 10 : 4)).iterations(2))
    .force("x", d3.forceX(w / 2).strength(0.06)).force("y", d3.forceY((top + bottom) / 2).strength(0.07)).stop();
  live.forEach((n, i) => { const a = i * 2.39996, q = 12 * Math.sqrt(i + 0.5); n.x = w / 2 + q * Math.cos(a) * 1.5; n.y = (top + bottom) / 2 + q * Math.sin(a); });
  for (let i = 0; i < 320; i++) { sim.tick(); live.forEach(box); }
  const ex = d3.extent(live, n => n.x), ey = d3.extent(live, n => n.y), maxR = d3.max(live, rad);
  const fx = d3.scaleLinear().domain(ex[0] === ex[1] ? [ex[0] - 1, ex[1] + 1] : ex).range([pad + maxR + 4, w - pad - maxR - 4]);
  const fy = d3.scaleLinear().domain(ey[0] === ey[1] ? [ey[0] - 1, ey[1] + 1] : ey).range([top + maxR, bottom - maxR - 12]);
  live.forEach(n => { n.x = fx(n.x); n.y = fy(n.y); });

  // what the marks mean
  const hubs = live.some(n => n.hub), leaves = live.some(n => !n.hub); let kx = 2;
  if (hubs) { s.append("rect").attr("x", kx).attr("y", 2).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", C.blue).style("pointer-events", "none");
    const t = s.append("text").attr("class", "axl").attr("x", kx + 12).attr("y", 10).text(d.hubLabel || "hub"); kx += 22 + t.node().getComputedTextLength(); }
  if (leaves) { s.append("circle").attr("cx", kx + 4).attr("cy", 6).attr("r", 4).attr("fill", C.muted);
    const t = s.append("text").attr("class", "axl").attr("x", kx + 12).attr("y", 10).text(d.leafLabel || "node"); kx += 22 + t.node().getComputedTextLength(); }
  if (d.sizeLabel) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 10).attr("text-anchor", "end").text(d.sizeLabel);
  let lx = 2; (d.legend || []).forEach(([k, c]) => { s.append("line").attr("x1", lx).attr("x2", lx + 14).attr("y1", 21).attr("y2", 21).attr("stroke", C[c] || c).attr("stroke-width", 3).attr("stroke-linecap", "round");
    const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", lx + 19).attr("y", 25).text(k); lx += 30 + t.node().getComputedTextLength(); });

  const reset = () => { line.interrupt().attr("stroke-opacity", 0.5); mark.attr("opacity", 1); text.attr("opacity", 1); hideTip(); };
  s.append("rect").attr("y", top - 6).attr("width", w).attr("height", h - top + 6).attr("fill", "transparent").on("click", reset);
  const focus = keep => { line.interrupt().attr("stroke-opacity", l => keep(l.source) && keep(l.target) ? 0.85 : 0.07); mark.attr("opacity", n => keep(n) ? 1 : 0.15); text.attr("opacity", t => keep(t.n) ? 1 : 0.12); };
  const gl = s.append("g"), line = gl.selectAll("line.v").data(links).join("line").attr("class", "v").attr("x1", l => l.source.x).attr("y1", l => l.source.y).attr("x2", l => l.target.x).attr("y2", l => l.target.y)
    .attr("stroke", l => col(l, C.muted)).attr("stroke-width", l => lw(l.v)).attr("stroke-linecap", "round").attr("stroke-opacity", 0.2).style("pointer-events", "none");
  line.transition().duration(T).attr("stroke-opacity", 0.5);
  gl.selectAll("line.t").data(links).join("line").attr("class", "t").attr("x1", l => l.source.x).attr("y1", l => l.source.y).attr("x2", l => l.target.x).attr("y2", l => l.target.y)
    .attr("stroke", "transparent").attr("stroke-width", 12)
    .on("click", (e, l) => { e.stopPropagation(); focus(n => n === l.source || n === l.target);
      tipAt(`<b>${l.source.label}</b> ↔ <b>${l.target.label}</b>${l.note ? "<br>" + l.note : ""}`, e.pageX, e.pageY); });
  const near = n => { const set = new Set([n]); links.forEach(l => { if (l.source === n) set.add(l.target); if (l.target === n) set.add(l.source); }); return set; };
  const tap = (e, n) => { e.stopPropagation(); const set = near(n); focus(m => set.has(m)); tipAt(`<b>${n.label}</b>${n.note ? "<br>" + n.note : ""}`, n.x, n.y - rad(n)); };
  const order = live.slice().sort((a, b) => rad(b) - rad(a)), gn = s.append("g");
  const mark = gn.selectAll("path").data(order).join("path").attr("transform", n => `translate(${n.x},${n.y})`)
    .attr("fill", n => col(n, n.hub ? C.blue : C.muted)).attr("fill-opacity", n => n.hub ? 0.9 : 0.6).attr("stroke", n => col(n, n.hub ? C.blue : C.muted)).attr("stroke-width", 1.4).on("click", tap);
  const shape = (n, k) => { const r = rad(n) * k; if (!n.hub) return `M${-r},0a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
    const q = r * 0.9, c = Math.min(3, q / 2); return `M${-q + c},${-q}H${q - c}Q${q},${-q} ${q},${-q + c}V${q - c}Q${q},${q} ${q - c},${q}H${-q + c}Q${-q},${q} ${-q},${q - c}V${-q + c}Q${-q},${-q} ${-q + c},${-q}Z`; };
  mark.attr("d", n => shape(n, 0.6)).transition().duration(T * 0.7).attrTween("d", n => t => shape(n, 0.6 + 0.4 * t));

  // labels: every hub, then tagged leaves, then the largest leaves, each in the first free spot around its node.
  // A hub is always named: when nothing is free its name may cover a leaf, but never another name or hub.
  const boxes = order.map(n => { const r = rad(n) + 1; return [n.x - r, n.y - r, n.x + r, n.y + r, n]; }), hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const leafOrder = order.filter(n => !n.hub).sort((a, b) => (b.tag ? 1 : 0) - (a.tag ? 1 : 0)), placed = [];
  const want = order.filter(n => n.hub).concat(leafOrder.slice(0, d.leafLabels == null ? 10 : +d.leafLabels)), probe = s.append("text").style("visibility", "hidden");
  want.forEach(n => { const raw = String(n.short || n.label || ""), txt = raw.length > 15 ? raw.slice(0, 14) + "…" : raw, r = rad(n), th = 12;
    const tw = probe.attr("class", n.hub ? "val" : "lbl").style("font-size", n.hub ? "10.5px" : "9.5px").text(txt).node().getComputedTextLength() + 3;
    const inX = a => Math.max(1, Math.min(w - 1 - tw, a));
    const spots = [[n.x - tw / 2, n.y + r + 2], [n.x - tw / 2, n.y - r - th - 1], [n.x + r + 3, n.y - th / 2], [n.x - r - 3 - tw, n.y - th / 2], [inX(n.x - tw / 2), n.y + r + 2], [inX(n.x - tw / 2), n.y - r - th - 1]]
      .map(([a, b]) => [a, b, a + tw, b + th]).filter(b => b[0] >= 1 && b[2] <= w - 1 && b[1] >= top - 8 && b[3] <= h - 1);
    const ok = spots.find(b => !boxes.some(o => o[4] !== n && hit(b, o))) || (n.hub ? spots.find(b => !boxes.some(o => o[4] !== n && (!o[4] || o[4].hub) && hit(b, o))) || spots[0] : null);
    if (!ok) return; boxes.push([...ok, null]); placed.push({ n, txt, x: ok[0] + 1, y: ok[1] + 10 }); });
  probe.remove();
  const text = s.append("g").selectAll("text").data(placed).join("text").attr("class", t => t.n.hub ? "val" : "lbl").style("font-size", t => t.n.hub ? "10.5px" : "9.5px")
    .style("pointer-events", t => t.n.hub ? null : "none").attr("x", t => t.x).attr("y", t => t.y).text(t => t.txt);
};
