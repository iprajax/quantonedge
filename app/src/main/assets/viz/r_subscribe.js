// subscription meter — data: { xLabel, items: [{ label, times (shares bid ÷ shares on offer), sub?: small text after the label ("a · b" parts), bold?: true for the total row }] }
// One bar per investor category on a shared scale; a tick on every bar marks 1× (the quota is fully bid).
// A bar that stops short of the tick is under-subscribed (saffron); one that passes it is fully bid (blue).
// Up to 8× the scale is linear; beyond that it is linear to 1× and logarithmic after, so 0.6× and 150× both stay readable.
R.subscribe = function (d, h) {
  const items = (d.items || []).map(i => ({ ...i, times: +i.times })).filter(i => isFinite(i.times) && i.times >= 0), s = svg(h), w = W();
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No bids to show"); return; }
  const fmt = v => (v >= 100 ? v.toFixed(0) : v.toFixed(2)) + "×";
  const top = 20, bottom = 34, base = h - bottom, bh = (base - top) / items.length, bar = Math.max(6, Math.min(12, bh - 20));
  const max = Math.max(1.25, d3.max(items, i => i.times)), log = max > 8;
  const x0 = 2, x1 = w - 4, knee = x0 + (x1 - x0) * 0.2, top10 = Math.pow(10, Math.ceil(Math.log10(max) - 1e-9));
  const lin = d3.scaleLinear().domain([0, max]).nice(4).range([x0, x1]);
  const x = v => !log ? lin(v) : v <= 1 ? x0 + (knee - x0) * v : knee + (x1 - knee) * Math.log(v) / Math.log(top10);
  const ticks = log ? [0, 1].concat([2, 5, 10, 20, 50, 100, 200, 500, 1000].filter(t => t <= top10 && (t === 10 || t === 100 || t === 1000 || top10 <= 100))) : lin.ticks(5);
  if (ticks.indexOf(1) < 0) ticks.push(1);
  ticks.forEach(t => s.append("text").attr("class", t === 1 ? "val" : "lbl").style("font-size", "10.5px").attr("x", x(t)).attr("y", base + 13)
    .attr("text-anchor", t === 0 ? "start" : x(t) > w - 24 ? "end" : "middle").text(t === 0 ? "0" : t + "×"));
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text((d.xLabel || "Times subscribed") + (log ? " · log after 1×" : ""));
  let kx = 0;
  [["Fully bid (1× or more)", C.blue], ["Short of 1×", C.saffron]].forEach(([k, c]) => {
    s.append("rect").attr("x", kx).attr("y", 2).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", c).style("pointer-events", "none");
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", kx + 12).attr("y", 10).text(k); kx += 12 + t.node().getComputedTextLength() + 14; });
  const tipOf = (e, i) => showTip(`<b>${i.label}</b> ${fmt(i.times)}${i.sub ? " · " + i.sub : ""}`, e.pageX, e.pageY);
  const g = s.selectAll("g.r").data(items).join("g").attr("class", "r").attr("transform", (i, k) => `translate(0,${top + k * bh})`);
  g.append("rect").attr("x", 0).attr("width", w).attr("height", bh).attr("fill", "transparent").on("click", tipOf);
  const ty = Math.max(11, bh - bar - 10), by = ty + 5;
  g.each(function (i) {
    const row = d3.select(this), col = i.times >= 1 ? C.blue : C.saffron;
    const value = row.append("text").attr("class", "val").attr("x", w - 2).attr("y", ty).attr("text-anchor", "end").style("pointer-events", "none").style("fill", col).text(fmt(i.times));
    const name = row.append("text").attr("class", i.bold ? "val" : "lbl").attr("x", x0).attr("y", ty).style("pointer-events", "none").text(i.label || "");
    const room = w - 2 - value.node().getComputedTextLength() - 10;
    let nm = String(i.label || ""); while (nm.length > 4 && x0 + name.node().getComputedTextLength() > room) { nm = nm.slice(0, -1); name.text(nm.trimEnd() + "…"); }
    const after = x0 + name.node().getComputedTextLength() + 7, parts = String(i.sub || "").split(" · ").filter(Boolean);
    if (parts.length) { const sub = row.append("text").attr("class", "lbl").attr("x", after).attr("y", ty).style("font-size", "10px").style("fill", C.dim).style("pointer-events", "none").text(parts.join(" · "));
      while (parts.length && after + sub.node().getComputedTextLength() > room) { parts.pop(); sub.text(parts.join(" · ")); } }
    row.append("rect").attr("x", x0).attr("y", by).attr("width", x1 - x0).attr("height", bar).attr("rx", 3).attr("fill", C.line).attr("fill-opacity", .5).style("pointer-events", "none");
    row.append("rect").attr("x", x0).attr("y", by).attr("height", bar).attr("rx", 3).attr("width", Math.max(2, x(i.times) - x0)).attr("fill", col).attr("fill-opacity", i.bold ? 1 : .85).style("pointer-events", "none")
      .attr("opacity", .55).transition().duration(T).attr("opacity", 1);
    row.append("line").attr("x1", x(1)).attr("x2", x(1)).attr("y1", by - 3).attr("y2", by + bar + 3).attr("stroke", C.text).attr("stroke-width", 1.6).style("pointer-events", "none");
  });
};
