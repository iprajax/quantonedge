// arc diagram of who acted on whom — data: { unit?: "₹ Cr", legend?: [[label, colourName]],
//   nodes: [{ id, label, sub? (e.g. the NSE symbol) }], links: [{ from, to, label, color?: "violet" | …, value?: number, note? }] }
// Parties are listed top to bottom on the left; each link is an arc on the right from the side that acts (from) to its
// counterparty (to), with an arrowhead at the counterparty. A larger value draws a thicker arc. Tap an arc or a party for detail.
R.arcs = function (d, h) {
  const s = svg(h), w = W(), nodes = (d.nodes || []).filter(n => n && n.id != null), byId = {};
  nodes.forEach((n, i) => byId[n.id] = { ...n, i });
  const links = (d.links || []).filter(l => byId[l.from] && byId[l.to] && l.from !== l.to);
  if (!links.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No two-sided deals to draw"); return; }
  const leg = d.legend || [], unit = d.unit || "", top = leg.length ? 26 : 8, bottom = 6;
  if (leg.length) { let x0 = 0, y0 = 10; leg.forEach(([k, c]) => { const t = s.append("text").attr("class", "lbl").style("font-size", "10.5px").text(k), tw = t.node().getComputedTextLength() + 24;
    if (x0 + tw > w && x0 > 0) { x0 = 0; y0 += 13; } s.append("line").attr("x1", x0).attr("x2", x0 + 12).attr("y1", y0 - 3.5).attr("y2", y0 - 3.5).attr("stroke", C[c] || c).attr("stroke-width", 3);
    t.attr("x", x0 + 16).attr("y", y0); x0 += tw; }); }
  const rh = (h - top - bottom) / nodes.length, y = n => top + (n.i + .5) * rh;
  const L = Math.min(Math.floor(w * 0.42), 150), x0 = L + 8, room = w - x0 - 4;
  const probe = s.append("text").attr("class", "lbl").style("font-size", "11px");
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > L - 4) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = Object.values(byId).map(n => cut(String(n.label || n.id))); probe.remove();
  const vmax = d3.max(links, l => +l.value || 0) || 0, width = l => vmax && +l.value > 0 ? 1.6 + 3.4 * Math.sqrt(+l.value / vmax) : 1.6;
  const bulge = l => Math.min(room * 0.9, 12 + 22 * Math.abs(byId[l.to].i - byId[l.from].i));
  const col = l => C[l.color] || C.blue, money = unit.indexOf("₹") >= 0;
  const fmtV = v => (money ? "₹" : "") + Math.round(v).toLocaleString("en-IN") + (unit.replace("₹", "").trim() ? " " + unit.replace("₹", "").trim() : "");
  const tip = (e, html) => { e.stopPropagation(); showTip(html, Math.min(e.pageX, w - 210), e.pageY); };
  const wrap = t => String(t || "").replace(/(.{1,40})(\s|$)/g, "$1<br>").replace(/<br>$/, "");
  const defs = s.append("defs");
  links.forEach((l, k) => defs.append("marker").attr("id", "arw" + k).attr("viewBox", "0 0 10 10").attr("refX", 9).attr("refY", 5).attr("markerWidth", 6).attr("markerHeight", 6)
    .attr("markerUnits", "userSpaceOnUse").attr("orient", "auto").append("path").attr("d", "M0,0L10,5L0,10z").attr("fill", col(l)));
  // party rows: name right-aligned against the arc gutter, a dot where arcs start and end
  const rows = s.selectAll("g.n").data(Object.values(byId)).join("g").attr("class", "n").attr("transform", n => `translate(0,${y(n)})`);
  rows.append("line").attr("x1", 0).attr("x2", w).attr("stroke", C.line).attr("stroke-opacity", .45).attr("stroke-dasharray", "2 3");
  rows.append("text").attr("x", L).attr("y", 4).attr("text-anchor", "end").attr("class", n => n.sub ? "val" : "lbl").style("font-size", "11px").text((n, k) => names[k]);
  rows.append("circle").attr("cx", x0).attr("r", 3).attr("fill", C.muted);
  rows.append("rect").attr("width", x0 + 4).attr("y", -rh / 2).attr("height", rh).attr("fill", "transparent")
    .on("click", (e, n) => tip(e, `<b>${n.label}</b>${n.sub ? " · NSE " + n.sub : " · not an NSE-listed name"}<br>` +
      links.filter(l => l.from === n.id || l.to === n.id).map(l => `${l.from === n.id ? "→ " + byId[l.to].label : "← " + byId[l.from].label} (${l.label})`).join("<br>")));
  // arcs: drawn from the actor to the counterparty, growing out once
  const path = l => { const a = y(byId[l.from]), b = y(byId[l.to]), bx = bulge(l);
    return `M${x0},${a} C${x0 + bx * 1.33},${a} ${x0 + bx * 1.33},${b} ${x0 + 2},${b}`; };
  const arcs = s.selectAll("path.a").data(links).join("path").attr("class", "a").attr("d", path).attr("fill", "none").attr("stroke", col).attr("stroke-width", width)
    .attr("stroke-opacity", .85).attr("marker-end", (l, k) => `url(#arw${k})`);
  arcs.each(function () { const n = this.getTotalLength(); d3.select(this).attr("stroke-dasharray", n + " " + n).attr("stroke-dashoffset", n); })
    .transition().duration(T).delay((l, k) => k * 60).attr("stroke-dashoffset", 0).on("end", function () { d3.select(this).attr("stroke-dasharray", null); });
  s.selectAll("path.hit").data(links).join("path").attr("class", "hit").attr("d", path).attr("fill", "none").attr("stroke", "transparent").attr("stroke-width", 14)
    .on("click", (e, l) => tip(e, `<b>${byId[l.from].label} → ${byId[l.to].label}</b><br>${l.label}${+l.value > 0 ? " · " + fmtV(+l.value) : ""}${l.note ? "<br>" + wrap(l.note) : ""}`));
  // act label at each arc's apex (the amount is in the tip), where it fits and does not collide with one already placed
  const placed = [];
  links.forEach(l => { const a = y(byId[l.from]), b = y(byId[l.to]), ym = (a + b) / 2 + 3.5, xa = x0 + bulge(l) + 6;
    const t = String(l.label || "");
    const lab = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", xa).attr("y", ym).style("fill", col(l)).style("pointer-events", "none").text(t);
    let k = t.length; while (k > 4 && xa + lab.node().getComputedTextLength() > w - 2) lab.text(t.slice(0, --k) + "…");
    if (xa + lab.node().getComputedTextLength() > w - 2 || placed.some(p => Math.abs(p - ym) < 11)) lab.remove(); else placed.push(ym); });
};
