// flowbars — two opposing flows per row (short vs long, sold vs bought, lows vs highs), back to back from a centre line, net beside each row.
// data: { left: "Short", right: "Long", unit?: "contracts" | "₹ Cr" | "stocks", digits?: 0, yLabel?, xLabel?, netLabel?: "Net", net?: false (hide the net column),
//         leftColor?: "red", rightColor?: "green", rows: [{ label, left, right, note? }] }
// Both sides share one scale, so bar lengths compare across the centre. Each bar prints its value; the net is right minus left.
R.flowbars = function (d, h) {
  const rows = (d.rows || []).map(r => ({ label: String(r.label == null ? "" : r.label), l: Math.max(0, +r.left || 0), r: Math.max(0, +r.right || 0), note: r.note }))
    .filter(r => isFinite(r.l) && isFinite(r.r) && (r.l > 0 || r.r > 0)), s = svg(h), w = W();
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No flows to show"); return; }
  const cL = C[d.leftColor] || C.red, cR = C[d.rightColor] || C.green, unit = d.unit || "", money = unit.indexOf("₹") >= 0, dg = d.digits == null ? 0 : d.digits;
  const showNet = d.net !== false, nameL = d.left || "Left", nameR = d.right || "Right";
  const num = v => { const a = Math.abs(v), f = (x, u) => x.toFixed(x < 100 ? 1 : 0).replace(/\.0$/, "") + u;
    return money ? (a >= 100 ? Math.round(a).toLocaleString("en-IN") : a.toFixed(dg)) : a >= 1e7 ? f(a / 1e7, "Cr") : a >= 1e5 ? f(a / 1e5, "L") : a >= 1e3 ? f(a / 1e3, "K") : a.toFixed(dg); };
  const full = v => (money ? "₹" : "") + Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: Math.max(dg, money ? 1 : 0) }) + (unit ? " " + unit.replace("₹", "").trim() : "");
  const signed = v => (v > 0 ? "+" : v < 0 ? "−" : "") + num(v);
  const top = 34, bot = 34, rh = (h - top - bot) / rows.length, bh = Math.max(4, Math.min(14, rh - 6));
  // label column (left) and net column (right) are as wide as their text needs
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(r.label)); let L = 0; names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val").style("font-size", "11px"); let NW = 0;
  if (showNet) rows.forEach(r => { probe.text(signed(r.r - r.l)); NW = Math.max(NW, probe.node().getComputedTextLength()); });
  let VW = 0; rows.forEach(r => [r.l, r.r].forEach(v => { probe.text(num(v)); VW = Math.max(VW, probe.node().getComputedTextLength()); })); probe.remove();
  const x0 = L + 10, x1 = w - (showNet ? NW + 12 : 4), mid = (x0 + x1) / 2, half = Math.max(20, (x1 - x0) / 2 - VW - 6);
  const hi = d3.max(rows, r => Math.max(r.l, r.r)) || 1, sc = d3.scaleLinear().domain([0, hi]).range([0, half]);
  // mirrored value axis: both halves count up from the centre line
  // (a tick is kept only where its label has room beside its neighbour's)
  const tf = v => (money ? "₹" : "") + (money && v % 1 === 0 ? v.toLocaleString("en-IN") : num(v));
  let tk = sc.ticks(2).filter(v => v > 0); if (tk.length > 1 && sc(tk[1]) - sc(tk[0]) < 34) tk = tk.slice(-1); if (tk.length && sc(tk[0]) < 26) tk = [];
  tk.forEach(v => [-1, 1].forEach(sg => { const gx = mid + sg * sc(v);
    s.append("line").attr("x1", gx).attr("x2", gx).attr("y1", top).attr("y2", h - bot).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", gx).attr("y", h - bot + 13).attr("text-anchor", "middle").text(tf(v)); }));
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", mid).attr("y", h - bot + 13).attr("text-anchor", "middle").text("0");
  s.append("line").attr("x1", mid).attr("x2", mid).attr("y1", top - 4).attr("y2", h - bot).attr("stroke", C.muted).attr("stroke-opacity", .8);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Name");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || (unit ? `Value (${unit})` : "Value"));
  if (showNet) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text(d.netLabel || "Net");
  // legend: each side is named over its own half
  s.append("text").attr("class", "tag").attr("fill", cL).attr("x", mid - 8).attr("y", 24).attr("text-anchor", "end").text("◀ " + nameL);
  s.append("text").attr("class", "tag").attr("fill", cR).attr("x", mid + 8).attr("y", 24).text(nameR + " ▶");
  const tipOf = (e, r) => showTip(`<b>${r.label}</b><br>${nameL} ${full(r.l)} · ${nameR} ${full(r.r)}<br>Net ${r.r - r.l < 0 ? "−" : "+"}${full(r.r - r.l)}${r.note ? "<br>" + r.note : ""}`, Math.max(4, Math.min(e.pageX - 90, w - 230)), e.pageY);
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, i) => `translate(0,${top + i * rh})`);
  g.append("rect").attr("x", 0).attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", "lbl").attr("x", 0).attr("y", rh / 2 + 4).text((r, i) => names[i]);
  g.append("rect").attr("rx", 3).attr("y", (rh - bh) / 2).attr("height", bh).attr("fill", cL).attr("x", mid).attr("width", 0).on("click", tipOf)
    .transition().duration(T).delay((r, i) => i * 30).attr("x", r => mid - sc(r.l)).attr("width", r => sc(r.l));
  g.append("rect").attr("rx", 3).attr("y", (rh - bh) / 2).attr("height", bh).attr("fill", cR).attr("x", mid).attr("width", 0).on("click", tipOf)
    .transition().duration(T).delay((r, i) => i * 30).attr("width", r => sc(r.r));
  const small = rh < 16 ? "9.5px" : "11px";
  g.append("text").attr("class", "val").style("font-size", small).style("pointer-events", "none").attr("x", r => mid - sc(r.l) - 4).attr("y", rh / 2 + 4).attr("text-anchor", "end").text(r => r.l > 0 ? num(r.l) : "")
    .style("opacity", 0).transition().duration(300).delay(T).style("opacity", 1);
  g.append("text").attr("class", "val").style("font-size", small).style("pointer-events", "none").attr("x", r => mid + sc(r.r) + 4).attr("y", rh / 2 + 4).text(r => r.r > 0 ? num(r.r) : "")
    .style("opacity", 0).transition().duration(300).delay(T).style("opacity", 1);
  if (showNet) g.append("text").attr("class", "tag").style("pointer-events", "none").attr("x", w - 2).attr("y", rh / 2 + 4).attr("text-anchor", "end")
    .attr("fill", r => r.r > r.l ? cR : r.r < r.l ? cL : C.muted).text(r => signed(r.r - r.l));
};
