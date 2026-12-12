// rank ladder — data: { unit: "%" | "₹ Cr" | "" , digits?, plain?: true (no + sign, for levels such as a yield), xLabel, yLabel, ref?: { value, label } (a dashed line, e.g. the category median),
//   items: [{ rank, label, value, color? (palette name; default green/red by sign, blue when nothing is negative), hl?: bool, note? }] }
// One row per item with its rank, name, a bar from zero and the value; a "· · ·" row marks skipped ranks (top and bottom of a long list).
R.rankbars = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).filter(i => i && isFinite(+i.value)).map(i => ({ ...i, value: +i.value }));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to rank"); return; }
  const unit = d.unit || "", dg = d.digits == null ? 1 : d.digits, ref = d.ref && isFinite(+d.ref.value) ? { value: +d.ref.value, label: d.ref.label || "" } : null;
  const num = v => Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: dg, maximumFractionDigits: dg });
  const sg = v => v < 0 ? "−" : v > 0 && !d.plain ? "+" : "";
  const fmt = v => unit === "%" ? sg(v) + num(v) + "%" : (v < 0 ? "−" : "") + (unit.indexOf("₹") === 0 ? "₹" + num(v) + unit.slice(1) : num(v) + (unit ? " " + unit : ""));
  const tick = v => unit === "%" ? sg(v) + Math.abs(v) + "%" : (v < 0 ? "−" : "") + d3.format("~s")(Math.abs(v));
  const signed = items.some(i => i.value < 0), col = i => C[i.color] || (!signed ? C.blue : i.value >= 0 ? C.green : C.red);
  const rows = []; items.forEach((i, k) => { if (k > 0 && i.rank != null && items[k - 1].rank != null && i.rank - items[k - 1].rank > 1) rows.push({ gap: true }); rows.push(i); });
  const top = ref ? 34 : 22, bottom = 34, rh = (h - top - bottom) / rows.length, bar = Math.max(5, Math.min(13, rh - 5));
  const ranked = items.some(i => i.rank != null), RW = ranked ? 22 : 0;
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.36);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = items.map(i => cut(String(i.label || "")));
  let L = 0; names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val").style("font-size", "11px"); let VW = 0; items.forEach(i => { probe.text(fmt(i.value)); VW = Math.max(VW, probe.node().getComputedTextLength()); }); probe.remove();
  const vals = items.map(i => i.value).concat(ref ? [ref.value] : []), lo = Math.min(0, d3.min(vals)), hi = Math.max(0, d3.max(vals));
  const x0 = RW + L + 8, x1 = w - VW - 6, x = d3.scaleLinear().domain(lo === hi ? [0, 1] : [lo, hi]).nice(3).range([x0, x1]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((x1 - x0) / 58))).tickFormat(tick).tickSize(-(h - top - bottom)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .5).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  s.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", top - 4).attr("y2", h - bottom).attr("stroke", C.muted).attr("stroke-opacity", .7);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Rank");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Value");
  const tipOf = (e, i) => showTip(`${i.rank != null ? "#" + i.rank + " " : ""}<b>${i.label}</b> ${fmt(i.value)}${i.note ? "<br>" + i.note : ""}`, Math.min(e.pageX, w - 200), e.pageY);
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, k) => `translate(0,${top + k * rh})`);
  g.filter(r => r.gap).append("text").attr("class", "lbl").attr("x", RW + L / 2).attr("y", rh / 2 + 4).attr("text-anchor", "middle").text("· · ·");
  const it = g.filter(r => !r.gap);
  it.append("rect").attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tipOf);
  if (ranked) it.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", RW - 6).attr("y", rh / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none").text(i => i.rank != null ? i.rank : "");
  it.append("text").attr("class", i => i.hl ? "val" : "lbl").style("font-size", "11px").attr("x", RW).attr("y", rh / 2 + 4).style("pointer-events", "none").text(i => names[items.indexOf(i)]);
  it.append("rect").attr("rx", 3).attr("y", (rh - bar) / 2).attr("height", bar).attr("x", x(0)).attr("width", 0).attr("fill", col).attr("fill-opacity", i => i.hl ? 1 : .78).on("click", tipOf)
    .transition().duration(T).delay((i, k) => k * 25).attr("x", i => x(Math.min(0, i.value))).attr("width", i => Math.max(1.5, Math.abs(x(i.value) - x(0))));
  it.append("text").attr("class", "val").style("font-size", "11px").attr("x", w - 2).attr("text-anchor", "end").attr("y", rh / 2 + 4).style("pointer-events", "none").text(i => fmt(i.value));
  if (ref) { const rx = x(ref.value);
    s.append("line").attr("x1", rx).attr("x2", rx).attr("y1", top - 6).attr("y2", h - bottom).attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
    const t = s.append("text").attr("class", "tag").attr("fill", C.saffron).attr("y", top - 10).text(ref.label), tw = t.node().getComputedTextLength();
    t.attr("x", Math.max(2, Math.min(rx - tw / 2, w - tw - 2))); }
};
