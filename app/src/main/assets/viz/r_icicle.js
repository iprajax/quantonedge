// icicle (two columns of a partition) — data: { unit: "₹ Cr/day", sizeLabel, colorLabel,
//   root: { name, children: [{ name, full?, children: [{ name, value (size), change (% → colour), note? }] }] } }
// Left column: groups, right column: their members; heights follow value, colour follows change (red falling, green rising).
R.icicle = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "";
  const groups = ((d.root || {}).children || []).map(g => ({ ...g, children: (g.children || []).filter(c => isFinite(+c.value) && +c.value > 0) })).filter(g => g.children.length);
  if (!groups.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No members to show"); return; }
  const root = d3.hierarchy({ name: (d.root || {}).name || "", children: groups }).sum(n => n.children ? 0 : +n.value).sort((a, b) => b.value - a.value);
  const top = 16, legH = 40, H = h - top - legH, cw = Math.round(w * 0.36), total = root.value;
  d3.partition().size([H, 2])(root);
  root.children.forEach(g => { const ch = g.children.filter(c => isFinite(+c.data.change)); g.change = ch.length ? d3.sum(ch, c => +c.data.change * c.value) / d3.sum(ch, c => c.value) : null; });
  const leaves = root.leaves(), chg = leaves.map(l => +l.data.change).filter(isFinite);
  const lim = Math.max(3, Math.ceil(d3.quantile(chg.map(Math.abs).sort(d3.ascending), 0.9) || 3));
  const colour = v => v == null || !isFinite(v) ? "#3a4656" : d3.scaleLinear().domain([-lim, 0, lim]).range([C.red, "#3a4656", C.green]).clamp(true)(v);
  const pct = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + "%";
  const amt = v => Math.round(v).toLocaleString("en-IN") + (unit ? " " + unit : "");
  const share = v => (v / total * 100).toFixed(v / total >= .1 ? 0 : 1) + "%";
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 10).text("Industry");
  s.append("text").attr("class", "axl").attr("x", cw + 4).attr("y", 10).text("Member");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 10).attr("text-anchor", "end").text("Change");
  const nodes = root.descendants().filter(n => n.depth > 0);
  const nx = n => n.depth === 1 ? 0 : cw + 2, nw = n => n.depth === 1 ? cw - 2 : w - cw - 2;
  const tipOf = (e, n) => { const c = n.depth === 1 ? n.change : +n.data.change;
    showTip(`<b>${n.data.full || n.data.name}</b>${n.data.note ? "<br>" + n.data.note : ""}<br>${amt(n.value)} · ${share(n.value)} of all${c != null && isFinite(c) ? " · " + pct(c) : ""}`, Math.min(e.pageX, w - 230), e.pageY); };
  const g = s.selectAll("g.n").data(nodes).join("g").attr("class", "n").attr("transform", n => `translate(${nx(n)},${top + n.x0})`);
  g.append("rect").attr("height", n => Math.max(0, n.x1 - n.x0 - 1)).attr("width", 0).attr("rx", 2)
    .attr("fill", n => colour(n.depth === 1 ? n.change : +n.data.change)).attr("fill-opacity", n => n.depth === 1 ? .75 : 1).on("click", tipOf)
    .transition().duration(T).delay(n => n.depth === 1 ? 0 : 150).attr("width", nw);
  const txt = (sel, x, anchor, f, bold) => sel.filter(n => n.x1 - n.x0 >= 13).append("text").attr("x", x).attr("y", n => Math.min((n.x1 - n.x0) / 2 + 4, 15)).attr("text-anchor", anchor)
    .style("font-size", "11px").style("font-weight", bold ? 600 : 400).style("fill", "#fff").style("pointer-events", "none").text(f);
  txt(g.filter(n => n.depth === 1), 5, "start", n => n.data.name + (n.x1 - n.x0 >= 36 ? "" : " " + share(n.value)), true);
  g.filter(n => n.depth === 1 && n.x1 - n.x0 >= 36).append("text").attr("x", 5).attr("y", 29).style("font-size", "10px").style("fill", "#fff").style("opacity", .85).style("pointer-events", "none").text(n => share(n.value) + " of trading");
  txt(g.filter(n => n.depth === 2), 5, "start", n => n.data.name, true);
  txt(g.filter(n => n.depth === 2 && isFinite(+n.data.change)), w - cw - 7, "end", n => pct(+n.data.change), false);
  // colour key and what the size means
  const ky = h - legH + 14, kw = Math.min(120, w * 0.4), gr = s.append("defs").append("linearGradient").attr("id", "icg");
  [[0, C.red], [.5, "#3a4656"], [1, C.green]].forEach(([o, c]) => gr.append("stop").attr("offset", o).attr("stop-color", c));
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", 2).attr("y", ky + 3).text("−" + lim + "%");
  const kx = 34; s.append("rect").attr("x", kx).attr("y", ky - 4).attr("width", kw).attr("height", 7).attr("rx", 3).attr("fill", "url(#icg)");
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", kx + kw + 4).attr("y", ky + 3).text("+" + lim + "%");
  if (d.colorLabel) s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", w - 1).attr("y", ky + 3).attr("text-anchor", "end").text(d.colorLabel.replace(/^Colour:\s*/i, ""));
  if (d.sizeLabel) s.append("text").attr("class", "axl").attr("x", 2).attr("y", h - 3).text(d.sizeLabel);
};
