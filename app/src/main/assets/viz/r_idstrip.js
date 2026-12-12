// identity strip — data: { name, symbol, levels: [{ k: "Macro", v: "Information Technology" }, …] (broadest first),
//   listed: "1995-02-08", asOf: "2026-12-11", facts: [{ k: "Face value", v: "₹5.00" }, …] (up to 4, shown as tiles) }
// Top: the industry ladder as indented steps. Middle: the years listed, as a bar from the listing date to today. Bottom: fact tiles.
R.idstrip = function (d, h) {
  const s = svg(h), w = W(), levels = (d.levels || []).filter(l => l && l.v), facts = (d.facts || []).filter(f => f && f.v).slice(0, 4);
  const day = d3.timeParse("%Y-%m-%d"), listed = d.listed ? day(String(d.listed).slice(0, 10)) : null, asOf = d.asOf ? day(String(d.asOf).slice(0, 10)) : null;
  if (!levels.length && !listed && !facts.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No identity data"); return; }
  const nice = d3.timeFormat("%d %b %Y");
  const fit = (t, room) => { const full = t.text(); let txt = full; while (txt.length > 4 && t.node().getComputedTextLength() > room) { txt = txt.slice(0, -1); t.text(txt.trimEnd() + "…"); } return full; };
  let y = 4;

  // the industry ladder: each level one step in, joined by an elbow
  const stepX = 14, rowH = 29;
  levels.forEach((l, i) => {
    const x = 7 + i * stepX, cy = y + 14, last = i === levels.length - 1, col = last ? C.blue : C.violet;
    if (i > 0) s.append("path").attr("d", `M${x - stepX},${cy - rowH + 5}V${cy}H${x - 5}`).attr("fill", "none").attr("stroke", C.line).attr("stroke-width", 1.5);
    const g = s.append("g").style("cursor", "pointer").on("click", e => { e.stopPropagation(); showTip(`<b>${l.k}</b><br>${l.v}`, e.pageX, e.pageY); });
    g.append("rect").attr("x", x + 8).attr("y", y).attr("width", w - x - 10).attr("height", rowH - 3).attr("fill", "transparent");
    g.append("circle").attr("cx", x).attr("cy", cy).attr("r", 0).attr("fill", col).transition().duration(T / 2).delay(i * 110).attr("r", last ? 5 : 4);
    g.append("text").attr("class", "axl").style("font-size", "10px").attr("x", x + 11).attr("y", y + 9).text(l.k);
    const t = g.append("text").attr("class", "val").attr("x", x + 11).attr("y", y + 23).style("fill", last ? C.text : C.muted).style("font-weight", last ? 600 : 500).text(l.v)
      .attr("opacity", 0); fit(t, w - x - 16); t.transition().duration(T / 2).delay(i * 110).attr("opacity", 1);
    y += rowH;
  });

  // years listed: a bar from the listing date to today, with decade ticks
  if (listed && asOf && asOf > listed) {
    y += 8;
    const yrs = (asOf - listed) / (365.25 * 864e5);
    s.append("text").attr("class", "axl").style("font-size", "10px").attr("x", 2).attr("y", y + 9).text("Listed on NSE");
    s.append("text").attr("class", "val").attr("x", w - 2).attr("y", y + 10).attr("text-anchor", "end").text(yrs.toFixed(1) + " years");
    const x = d3.scaleTime().domain([listed, asOf]).range([8, w - 8]), by = y + 22;
    s.append("rect").attr("x", 8).attr("y", by).attr("width", w - 16).attr("height", 8).attr("rx", 4).attr("fill", C.line);
    s.append("rect").attr("x", 8).attr("y", by).attr("width", 0).attr("height", 8).attr("rx", 4).attr("fill", C.blue).attr("fill-opacity", .85)
      .on("click", e => { e.stopPropagation(); showTip(`Listed <b>${nice(listed)}</b><br>${yrs.toFixed(1)} years to ${nice(asOf)}`, e.pageX, e.pageY); })
      .transition().duration(T).attr("width", w - 16);
    const span = asOf.getFullYear() - listed.getFullYear(), every = span > 40 ? 20 : span > 12 ? 10 : span > 5 ? 5 : 1;
    const ticks = d3.range(Math.ceil((listed.getFullYear() + 1) / every) * every, asOf.getFullYear() + 1, every).map(v => new Date(v, 0, 1)).filter(t => x(t) > 58 && x(t) < w - 50);
    ticks.forEach(t => { s.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", by - 2).attr("y2", by + 10).attr("stroke", C.dim);
      s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", x(t)).attr("y", by + 22).attr("text-anchor", "middle").text(t.getFullYear()); });
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", 8).attr("y", by + 22).text(listed.getFullYear());
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", w - 8).attr("y", by + 22).attr("text-anchor", "end").text("today");
    y = by + 30;
  }

  // fact tiles, two to a row
  if (facts.length) {
    y += 6;
    const tw = (w - 6) / 2, th = 34;
    facts.forEach((f, i) => {
      const x = (i % 2) * (tw + 6), ty = y + Math.floor(i / 2) * (th + 5);
      const g = s.append("g").on("click", e => { e.stopPropagation(); showTip(`${f.k}: <b>${f.v}</b>`, e.pageX, e.pageY); });
      g.append("rect").attr("x", x).attr("y", ty).attr("width", tw).attr("height", th).attr("rx", 7).attr("fill", C.line).attr("fill-opacity", .45)
        .attr("stroke", C.line).attr("opacity", 0).transition().duration(T / 2).delay(300 + i * 80).attr("opacity", 1);
      g.append("text").attr("class", "axl").style("font-size", "9.5px").attr("x", x + 8).attr("y", ty + 13).text(f.k);
      const t = g.append("text").attr("class", "val").attr("x", x + 8).attr("y", ty + 28).text(f.v); fit(t, tw - 14);
    });
  }
};
