// tickerwall — a wall of equal tiles, one per ticker, drawn in the order given: name, today's % change (the figure and the tile's tint),
// the last value, and the session's price path with the previous close as a dashed line. Two tiles to a row show all of it on a phone;
// three to a row drop the value when it does not fit (it stays in the tap tip).
// data: { cols?: 2 | 3, unit?: "%", legend?: [pathText, baseText], items: [{ label, change?: number (% → tint), value?: text ("₹1,523.40"),
//   spark?: [n, …] (prices in time order), base?: previous close, mine?: bool (★ and a saffron edge), note?: extra text for the tap tip }] }
R.tickerwall = function (d, h) {
  const items = (d.items || []).filter(i => i && i.label), s = svg(h), w = W(), unit = d.unit == null ? "%" : d.unit;
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing on the wall yet"); return; }
  const known = i => i.change != null && isFinite(+i.change), tone = i => !known(i) || +i.change === 0 ? C.muted : +i.change > 0 ? C.green : C.red;
  const fmt = i => known(i) ? (+i.change > 0 ? "+" : +i.change < 0 ? "−" : "") + Math.abs(+i.change).toFixed(2) + unit : "—";
  const cols = Math.max(1, Math.min(d.cols || (items.length <= 8 ? 2 : 3), items.length)), nRows = Math.ceil(items.length / cols);
  const gap = 5, foot = 18, tw = (w - gap * (cols - 1)) / cols, th = (h - foot - gap * (nRows - 1)) / nRows;
  const lim = Math.max(1, d3.quantile(items.filter(known).map(i => Math.abs(+i.change)).sort(d3.ascending), 0.9) || 1), tint = d3.scaleLinear().domain([0, lim]).range([0.1, 0.34]).clamp(true);
  const tipOf = (e, i) => showTip(`<b>${i.label}</b> ${i.value ? i.value + " · " : ""}${fmt(i)}${i.note ? "<br>" + i.note : ""}`, Math.min(e.pageX, w - 190), e.pageY);
  const g = s.selectAll("g.t").data(items).join("g").attr("class", "t").attr("transform", (i, k) => `translate(${(k % cols) * (tw + gap)},${Math.floor(k / cols) * (th + gap)})`);
  g.append("rect").attr("width", tw).attr("height", th).attr("rx", 7).attr("fill", tone).attr("fill-opacity", i => known(i) ? tint(Math.abs(+i.change)) : 0.08)
    .attr("stroke", i => i.mine ? C.saffron : C.line).attr("stroke-width", i => i.mine ? 1.6 : 1).attr("opacity", 0).on("click", tipOf)
    .transition().duration(350).delay((i, k) => k * 18).attr("opacity", 1);
  // measured, so nothing is cut that fits: name left, change right; the value sits under the name (or is left to the tap tip in a narrow tile)
  const probe = s.append("text"), wOf = (cls, fs, t) => { probe.attr("class", cls).style("font-size", fs).text(t); return probe.node().getComputedTextLength(); };
  const fit = (cls, fs, t, room) => { if (wOf(cls, fs, t) <= room) return t; let k = t.length; while (k > 3 && wOf(cls, fs, t.slice(0, k) + "…") > room) k--; return t.slice(0, k) + "…"; };
  const pad = 7, inner = tw - 2 * pad, stacked = items.some(i => wOf("val", "11.5px", (i.mine ? "★" : "") + i.label) + 6 + wOf("tag", null, fmt(i)) > inner);
  const names = items.map(i => fit("val", "11.5px", (i.mine ? "★" : "") + i.label, stacked ? inner : inner - 6 - wOf("tag", null, fmt(i))));
  const y2 = 30, room = i => inner - (stacked ? 6 + wOf("tag", null, fmt(i)) : 0), text = i => i.value == null ? "" : String(i.value);
  const showValues = items.every(i => !text(i) || !known(i) || wOf("lbl", "10px", text(i)) <= room(i)), values = items.map(i => showValues && wOf("lbl", "10px", text(i)) <= room(i) ? text(i) : "");
  probe.remove();
  g.append("text").attr("class", "val").style("font-size", "11.5px").attr("x", pad).attr("y", 16).style("pointer-events", "none").text((i, k) => names[k]);
  g.append("text").attr("class", "tag").attr("fill", tone).attr("x", stacked ? pad : tw - pad).attr("y", stacked ? y2 : 16).attr("text-anchor", stacked ? "start" : "end").style("pointer-events", "none").text(fmt);
  if (th >= 50) g.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", stacked ? tw - pad : pad).attr("y", y2).attr("text-anchor", stacked ? "end" : "start").style("pointer-events", "none").text((i, k) => values[k]);
  // the session's path: every tile has its own price scale (low → high of that ticker's day, previous close included)
  const sy0 = 37, sy1 = th - 7;
  if (sy1 - sy0 >= 10) g.each(function (i) {
    const pts = (i.spark || []).map(Number).filter(isFinite); if (pts.length < 2) return;
    const base = i.base != null && isFinite(+i.base) ? +i.base : null, all = base == null ? pts : pts.concat(base), lo = d3.min(all), hi = d3.max(all);
    const x = d3.scaleLinear().domain([0, pts.length - 1]).range([7, tw - 7]), y = d3.scaleLinear().domain(lo === hi ? [lo - 1, hi + 1] : [lo, hi]).range([sy1, sy0]), t = d3.select(this);
    if (base != null) t.append("line").attr("x1", 7).attr("x2", tw - 7).attr("y1", y(base)).attr("y2", y(base)).attr("stroke", C.muted).attr("stroke-opacity", .8).attr("stroke-dasharray", "2 3").style("pointer-events", "none");
    const p = t.append("path").datum(pts).attr("fill", "none").attr("stroke", tone(i)).attr("stroke-width", 1.6).attr("stroke-linejoin", "round").style("pointer-events", "none").attr("d", d3.line().x((v, k) => x(k)).y(v => y(v)));
    const len = p.node().getTotalLength(); p.attr("stroke-dasharray", len).attr("stroke-dashoffset", len).transition().duration(T).attr("stroke-dashoffset", 0);
    t.append("circle").attr("cx", x(pts.length - 1)).attr("cy", y(pts[pts.length - 1])).attr("r", 2.2).attr("fill", tone(i)).style("pointer-events", "none");
  });
  // what the two lines mean
  const lg = d.legend || ["Price path", "Previous close"], ly = h - 4; let lx = 0;
  [[lg[0], null], [lg[1], "2 3"]].forEach(([k, dash]) => { if (!k) return;
    s.append("line").attr("x1", lx).attr("x2", lx + 14).attr("y1", ly - 3).attr("y2", ly - 3).attr("stroke", dash ? C.muted : C.text).attr("stroke-width", 1.6).attr("stroke-dasharray", dash);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + 18).attr("y", ly).text(k); lx += 32 + t.node().getComputedTextLength(); });
};
