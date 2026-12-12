// waffle — a whole split into parts as 100 squares (one square ≈ 1%), with a legend of exact values —
// data: { unit: "%" | "" (counts, printed as whole numbers), total?: "label of the whole", items: [{ label, value, color?: "violet" | "blue" | "saffron" | "green" | "pink" | "muted" | "dim", note? }] }
// Squares are shared out by largest remainder so they always add up to 100; a part too small for one square is still listed.
R.waffle = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).map(i => ({ ...i, value: +i.value })).filter(i => isFinite(i.value) && i.value > 0);
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const order = [C.violet, C.blue, C.saffron, C.green, C.pink, C.muted, C.red, C.dim], col = (i, k) => C[i.color] || order[k % order.length];
  const sum = d3.sum(items, i => i.value), unit = d.unit == null ? "%" : d.unit;
  const raw = items.map(i => i.value / sum * 100), cells = raw.map(Math.floor);
  raw.map((v, k) => [v - Math.floor(v), k]).sort((a, b) => b[0] - a[0]).slice(0, 100 - d3.sum(cells)).forEach(([, k]) => cells[k]++);
  const owner = []; cells.forEach((n, k) => { for (let j = 0; j < n; j++) owner.push(k); });
  const fmt = v => (Number.isInteger(v) ? v.toLocaleString("en-IN") : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)) + (unit === "%" ? "%" : unit ? " " + unit : "");
  const top = d.total ? 18 : 4, side = Math.min(h - top - 4, w * 0.46), gap = 2, cs = (side - gap * 9) / 10;
  if (d.total) s.append("text").attr("class", "axl").attr("x", 0).attr("y", 10).text(d.total);
  const tipOf = (e, k) => { e.stopPropagation(); showTip(`<b>${items[k].label}</b> ${fmt(items[k].value)} · ${cells[k]} of 100 squares${items[k].note ? "<br>" + items[k].note : ""}`, e.pageX, e.pageY); };
  const sq = s.selectAll("rect.q").data(owner).join("rect").attr("class", "q")
    .attr("x", (k, i) => (i % 10) * (cs + gap)).attr("y", (k, i) => top + Math.floor(i / 10) * (cs + gap))
    .attr("width", cs).attr("height", cs).attr("rx", Math.min(3, cs / 4)).attr("fill", k => col(items[k], k)).attr("opacity", 0)
    .on("click", (e, k) => tipOf(e, k));
  sq.transition().duration(220).delay((k, i) => i * 4).attr("opacity", 1);
  // legend: colour, name, exact value — the row is tappable and lights up its squares
  const lx = side + 12, rows = Math.max(1, items.length), rh = Math.min(22, (h - top) / rows), y0 = top + Math.max(0, (side - rh * rows) / 2);
  const probe = s.append("text").attr("class", "val");
  const vw = d3.max(items, i => { probe.text(fmt(i.value)); return probe.node().getComputedTextLength(); }) + 2; probe.remove();
  const g = s.selectAll("g.lg").data(items).join("g").attr("class", "lg").attr("transform", (i, k) => `translate(0,${y0 + k * rh})`);
  g.append("rect").attr("x", lx).attr("width", w - lx).attr("height", rh).attr("fill", "transparent")
    .on("click", (e, i) => { const k = items.indexOf(i); sq.attr("opacity", o => o === k ? 1 : 0.25); tipOf(e, k); });
  g.append("rect").attr("x", lx).attr("y", rh / 2 - 5).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", (i, k) => col(i, k)).style("pointer-events", "none");
  g.append("text").attr("class", "val").attr("x", w - 1).attr("y", rh / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none").text(i => fmt(i.value));
  g.append("text").attr("class", "lbl").attr("x", lx + 15).attr("y", rh / 2 + 4).style("pointer-events", "none").text(i => i.label).each(function (i) {
    const room = w - 1 - vw - 6 - (lx + 15); let t = String(i.label), n = t.length;
    while (n > 3 && this.getComputedTextLength() > room) this.textContent = t.slice(0, --n) + "…"; });
  s.on("click", () => sq.attr("opacity", 1));
};
