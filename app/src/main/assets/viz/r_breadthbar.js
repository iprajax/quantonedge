// breadthbar — how many members of each group rose, were unchanged and fell: one full-width bar per row, split green / grey / red,
// the two counts printed beside it, and an optional figure for the group itself (e.g. the index's own % change) on the right.
// data: { yLabel, xLabel, valueLabel?: "Index today", unit?: "%" | "", digits?, legend?: [upText, flatText, downText],
//   rows: [{ label, up, down, flat?, value?: number, note?: extra text for the tap tip }] }
// Rows are drawn in the order given. A row with no members counted draws an empty track.
R.breadthbar = function (d, h) {
  const num = v => (isFinite(+v) && +v > 0 ? +v : 0);
  const rows = (d.rows || []).filter(r => r && r.label != null).map(r => ({ ...r, up: num(r.up), down: num(r.down), flat: num(r.flat) })), s = svg(h), w = W();
  if (!rows.some(r => r.up + r.down + r.flat > 0)) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No advances or declines to show"); return; }
  const unit = d.unit == null ? "%" : d.unit, dg = d.digits == null ? 2 : d.digits, lg = d.legend || ["Rose", "Unchanged", "Fell"];
  const hasVal = rows.some(r => r.value != null && isFinite(+r.value));
  const fmt = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(dg) + unit;
  const top = 20, bottom = 36, rh = (h - top - bottom) / rows.length, bar = Math.max(5, Math.min(14, rh - 5)), small = rh < 17;
  const probe = s.append("text").attr("class", "lbl").style("font-size", small ? "11px" : null), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(String(r.label))); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  const width = t => { probe.attr("class", "val").text(t); return probe.node().getComputedTextLength(); };
  const CW = Math.max(18, d3.max(rows, r => Math.max(width(r.up), width(r.down)))) + 6;
  const VW = hasVal ? d3.max(rows, r => r.value != null && isFinite(+r.value) ? width(fmt(+r.value)) : 0) + 10 : 0;
  probe.remove();
  const x0 = L + 8 + CW, x1 = w - VW - CW, x = d3.scaleLinear().domain([0, 100]).range([x0, x1]);
  // share axis (bottom), the half-way line, and both axis names
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).tickValues(x1 - x0 < 150 ? [0, 50, 100] : [0, 25, 50, 75, 100]).tickFormat(v => v + "%").tickSize(4));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl").attr("dy", 4);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Group");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Share of members");
  if (hasVal && d.valueLabel) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text(d.valueLabel);
  let lx = 0; [[lg[0], C.green], [lg[1], C.dim], [lg[2], C.red]].forEach(([k, c]) => { if (!k) return;
    s.append("rect").attr("x", lx).attr("y", h - 12).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", c).style("pointer-events", "none");
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + 11).attr("y", h - 4).text(k); lx += 21 + t.node().getComputedTextLength(); });
  const share = (r, k) => { const n = r.up + r.down + r.flat; return n ? r[k] / n * 100 : 0; };
  const tipOf = (e, r) => { const n = r.up + r.down + r.flat;
    showTip(`<b>${r.label}</b> ${n ? `${r.up} ${lg[0].toLowerCase()} · ${r.down} ${lg[2].toLowerCase()}` + (r.flat ? ` · ${r.flat} ${lg[1].toLowerCase()}` : "") + ` (${share(r, "up").toFixed(0)}% ${lg[0].toLowerCase()})` : "no members counted"}` +
      (r.value != null && isFinite(+r.value) ? `<br>${d.valueLabel || "Value"} <b>${fmt(+r.value)}</b>` : "") + (r.note ? `<br>${r.note}` : ""), Math.min(e.pageX, w - 210), e.pageY); };
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, k) => `translate(0,${top + k * rh})`);
  g.append("rect").attr("x", 0).attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tipOf);
  const fs = small ? "11px" : null, ty = rh / 2 + 4;
  g.append("text").attr("class", "lbl").style("font-size", fs).attr("y", ty).style("pointer-events", "none").text((r, k) => names[k]);
  g.append("rect").attr("x", x0).attr("y", (rh - bar) / 2).attr("width", x1 - x0).attr("height", bar).attr("rx", 3).attr("fill", C.line).attr("fill-opacity", .5).style("pointer-events", "none");
  const seg = (key, col, from) => g.append("rect").attr("y", (rh - bar) / 2).attr("height", bar).attr("fill", col).attr("x", x0).attr("width", 0).on("click", tipOf)
    .transition().duration(T).delay((r, k) => k * 25).attr("x", r => x(from(r))).attr("width", r => Math.max(0, x(from(r) + share(r, key)) - x(from(r)) - (share(r, key) > 0 ? 1 : 0)));
  seg("up", C.green, () => 0); seg("flat", C.dim, r => share(r, "up")); seg("down", C.red, r => share(r, "up") + share(r, "flat"));
  s.append("line").attr("x1", x(50)).attr("x2", x(50)).attr("y1", top - 2).attr("y2", h - bottom).attr("stroke", C.text).attr("stroke-opacity", .55).attr("stroke-dasharray", "3 3").style("pointer-events", "none");
  const count = (key, col, anchor, at) => g.append("text").attr("class", "val").style("font-size", fs).style("fill", col).attr("x", at).attr("y", ty).attr("text-anchor", anchor).style("pointer-events", "none")
    .text(r => r.up + r.down + r.flat ? r[key] : "–");
  count("up", C.green, "end", x0 - 5); count("down", C.red, "start", x1 + 5);
  if (hasVal) g.append("text").attr("class", "val").style("font-size", fs).attr("x", w).attr("y", ty).attr("text-anchor", "end").style("pointer-events", "none")
    .style("fill", r => +r.value > 0 ? C.green : +r.value < 0 ? C.red : C.muted).text(r => r.value != null && isFinite(+r.value) ? fmt(+r.value) : "");
};
