// ladderbars — a ladder of consecutive ranges on one value axis: each rung is a bar from its start to its end, one row per rung,
// so the steps read like a staircase (tax slabs, liquidity tiers, maturity buckets).
// data: { xLabel, unit?: "inr" | "%" | "" (how axis values are printed), rungs: [{ label, from, to, text? (printed at the right of the row),
//   color?: palette name, note? (extra line in the tap tip) }], marker?: { value, label } }   (marker = a vertical "you are here" line)
R.ladderbars = function (d, h) {
  const s = svg(h), w = W(), rungs = (d.rungs || []).map(r => ({ ...r, a: +r.from, b: +r.to })).filter(r => isFinite(r.a) && isFinite(r.b) && r.b > r.a);
  if (!rungs.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const unit = d.unit || "", mk = d.marker && isFinite(+d.marker.value) ? +d.marker.value : null;
  const num = v => Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-IN") : String(+(+v).toFixed(1));
  const fmt = v => unit === "inr" ? ax(v) : unit === "%" ? num(v) + "%" : num(v);
  const full = v => unit === "inr" ? short(v) : fmt(v);
  const L = 8, Rt = 8, top = mk != null ? 30 : 12, bot = 38, rh = (h - top - bot) / rungs.length, bar = Math.max(6, Math.min(12, rh - 18));
  const lo = d3.min(rungs, r => r.a), hi = Math.max(d3.max(rungs, r => r.b), mk != null ? mk : -Infinity);
  const probe = s.append("text").attr("class", "val"), VW = d3.max(rungs, r => probe.text(r.text || "").node().getComputedTextLength()) || 0; probe.remove();
  const x = d3.scaleLinear().domain([lo, hi]).range([L, w - Rt - (VW ? VW + 10 : 0)]);
  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(d3.axisBottom(x).ticks(4).tickFormat(fmt).tickSize(-(h - top - bot)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", 10);
  gx.selectAll(".tick:first-of-type text").attr("text-anchor", "start"); gx.selectAll(".tick:last-of-type text").each(function () { if (this.getBoundingClientRect().right > w - 2) d3.select(this).attr("text-anchor", "end"); });
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Value");
  const palette = [C.blue, C.violet, C.saffron, C.pink], col = (r, i) => C[r.color] || palette[i % palette.length];
  const tipOf = (e, r) => showTip(`<b>${r.label || ""}</b><br>${full(r.a)} to ${full(r.b)}${r.text ? " · <b>" + r.text + "</b>" : ""}${r.note ? "<br>" + r.note : ""}`, Math.min(e.pageX, w - 190), e.pageY);
  const g = s.selectAll("g.rung").data(rungs).join("g").attr("class", "rung").attr("transform", (r, i) => `translate(0,${top + i * rh})`);
  g.append("rect").attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tipOf);
  const val = g.append("text").attr("class", "val").attr("x", w - Rt).attr("y", 12).attr("text-anchor", "end").style("pointer-events", "none").text(r => r.text || "");
  // the name sits above its bar and is cut to the room left of the value; bars and the marker stay clear of the value column
  g.append("text").attr("class", "lbl").attr("x", L).attr("y", 12).style("pointer-events", "none").text(r => r.label || "").each(function (r, i) {
    const room = w - L - Rt - 8 - val.nodes()[i].getComputedTextLength(); let t = r.label || "", k = t.length;
    while (k > 3 && this.getComputedTextLength() > room) d3.select(this).text(t.slice(0, --k) + "…"); });
  g.append("rect").attr("rx", 3).attr("y", 17).attr("height", bar).attr("x", r => x(r.a)).attr("width", 0).attr("fill", col).on("click", tipOf)
    .transition().duration(T).delay((r, i) => i * 70).attr("width", r => Math.max(2, x(r.b) - x(r.a)));
  // risers: a dashed drop from the end of one rung to the start of the next
  rungs.forEach((r, i) => { if (i === rungs.length - 1 || Math.abs(rungs[i + 1].a - r.b) > 1e-9) return;
    s.append("line").attr("x1", x(r.b)).attr("x2", x(r.b)).attr("y1", top + i * rh + 17 + bar).attr("y2", top + (i + 1) * rh + 17).attr("stroke", C.muted).attr("stroke-dasharray", "2 2").style("pointer-events", "none"); });
  if (mk != null) { const mx = x(mk), right = mx > w / 2;
    s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", 20).attr("y2", h - bot).attr("stroke", C.text).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3").style("pointer-events", "none");
    s.append("text").attr("class", "tag").attr("fill", C.text).attr("x", right ? Math.min(mx, w - 2) : Math.max(mx, 2)).attr("y", 13).attr("text-anchor", right ? "end" : "start").text(`${d.marker.label || ""} ${full(mk)}`.trim()); }
};
