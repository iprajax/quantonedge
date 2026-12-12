// slope — before-vs-after slopegraph highlighting direction & magnitude shifts across periods or regimes.
// data: { leftLabel, rightLabel, unit?: "%", items: [{ label, a, b, color?, textA?, textB? }] }
R.slope = function (d, h) {
  const s = svg(h), items = (d.items || []).filter(i => i && isFinite(+i.a) && isFinite(+i.b)).slice(0, 8);
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough comparison pairs"); return; }
  const u = d.unit == null ? "%" : d.unit, vals = items.flatMap(i => [+i.a, +i.b]);
  const lo = d3.min(vals), hi = d3.max(vals), pad = (hi - lo || 1) * 0.15;
  const xL = Math.max(88, W() * 0.30), xR = Math.min(W() - 88, W() * 0.70), top = 28, bot = 16;
  const y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([h - bot, top]);
  const fmt = v => (u === "%" && v > 0 ? "+" : "") + (+v).toFixed(1) + u;

  s.append("line").attr("x1", xL).attr("x2", xL).attr("y1", top - 4).attr("y2", h - bot).attr("stroke", C.line);
  s.append("line").attr("x1", xR).attr("x2", xR).attr("y1", top - 4).attr("y2", h - bot).attr("stroke", C.line);
  s.append("text").attr("class", "axl").attr("x", xL).attr("y", 14).attr("text-anchor", "middle").text(d.leftLabel || "Before");
  s.append("text").attr("class", "axl").attr("x", xR).attr("y", 14).attr("text-anchor", "middle").text(d.rightLabel || "After");

  items.forEach((it, i) => {
    const ya = y(+it.a), yb = y(+it.b), col = C[it.color] || (+it.b >= +it.a ? C.green : C.red);
    s.append("line").attr("x1", xL).attr("y1", ya).attr("x2", xL).attr("y2", ya).attr("stroke", col).attr("stroke-width", 2).attr("stroke-opacity", 0.85)
      .on("click", e => { e.stopPropagation(); showTip(`<b>${it.label}</b><br>${d.leftLabel || "A"}: ${it.textA || fmt(+it.a)} → ${d.rightLabel || "B"}: <b>${it.textB || fmt(+it.b)}</b>`, Math.min(e.pageX, W() - 190), e.pageY); })
      .transition().duration(T).delay(i * 60).attr("x2", xR).attr("y2", yb);
    s.append("circle").attr("cx", xL).attr("cy", ya).attr("r", 3.5).attr("fill", col);
    s.append("circle").attr("cx", xR).attr("cy", yb).attr("r", 3.5).attr("fill", col);
    s.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", xL - 8).attr("y", ya + 3.5).attr("text-anchor", "end")
      .text(`${(it.label || "").slice(0, 10)} ${it.textA || fmt(+it.a)}`);
    s.append("text").attr("class", "val").style("font-size", "11px").attr("fill", col).attr("x", xR + 8).attr("y", yb + 3.5).attr("text-anchor", "start")
      .text(it.textB || fmt(+it.b));
  });
};
