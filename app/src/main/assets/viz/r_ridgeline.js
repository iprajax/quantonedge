// ridgeline — one distribution per row on a shared value axis (returns by month, gaps by horizon): how the whole spread shifts from row to row.
// data: { xLabel, yLabel?: "Month", unit?: "%", lo (left edge of the first band), step (band width), edge?: true (the end bands hold everything beyond the axis),
//         countLabel?: "stocks", zero?: { value, label } (vertical reference line; ridges are green when their median is right of it, red when left),
//         rows: [{ label, counts: [n per band], median?, p10?, p90?, note? }] }   rows run top to bottom; the last one is the latest and is drawn bolder
R.ridgeline = function (d, h) {
  const s = svg(h), w = W(), lo = +d.lo, step = +d.step;
  const rows = (d.rows || []).map(r => ({ ...r, counts: (r.counts || []).map(v => +v || 0) })).map(r => ({ ...r, total: d3.sum(r.counts) })).filter(r => r.total > 0);
  if (!rows.length || !isFinite(lo) || !(step > 0)) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history"); return; }
  const n = d3.max(rows, r => r.counts.length), hi = lo + n * step, unit = d.unit == null ? "%" : d.unit, what = d.countLabel || "items";
  const zero = d.zero && isFinite(+d.zero.value) ? +d.zero.value : null;
  const sg = v => (v > 0 ? "+" : v < 0 ? "−" : "") + (+Math.abs(v).toFixed(1)), f = v => sg(v) + unit;
  const hasMed = rows.some(r => r.median != null && isFinite(+r.median));
  const probe = s.append("text").attr("class", "lbl").style("font-size", "11px"); let L = 0;
  rows.forEach(r => { probe.text(r.label); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "tag").style("font-size", null); let Rg = 10;
  if (hasMed) rows.forEach(r => { if (r.median != null && isFinite(+r.median)) { probe.text(f(+r.median)); Rg = Math.max(Rg, probe.node().getComputedTextLength() + 8); } });
  probe.remove();
  L = Math.min(L, w * 0.28) + 10;
  const top = 22, bot = 38;
  const amp = Math.min(46, 2 * (h - top - bot) / rows.length), gapY = rows.length > 1 ? (h - top - bot - amp) / (rows.length - 1) : 0;
  const base = i => top + amp + i * gapY, peak = d3.max(rows, r => d3.max(r.counts) / r.total);
  const x = d3.scaleLinear().domain([lo, hi]).range([L, w - Rg]), ht = v => amp * v / peak;
  const tone = r => zero == null || r.median == null || !isFinite(+r.median) ? C.blue : +r.median > zero ? C.green : +r.median < zero ? C.red : C.blue;

  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel || "");
  if (hasMed) s.append("text").attr("class", "axl").attr("x", w).attr("y", 9).attr("text-anchor", "end").text("Median");
  // value axis: five (or, when narrow, three) evenly spaced values; with edge bands the two ends read "that or beyond"
  const nt = (w - Rg - L) / 4 >= 46 ? 4 : 2, ticks = d3.range(nt + 1).map(k => lo + (hi - lo) * k / nt), axisY = h - bot;
  s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", axisY).attr("y2", axisY).attr("stroke", C.line);
  ticks.forEach((v, k) => {
    s.append("line").attr("x1", x(v)).attr("x2", x(v)).attr("y1", top).attr("y2", axisY + 4).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x(v)).attr("y", axisY + 15).attr("text-anchor", k === 0 ? "start" : k === nt ? "end" : "middle")
      .text((d.edge && k === 0 ? "≤" : d.edge && k === nt ? "≥" : "") + (v === 0 ? "0" : sg(v)) + (unit.trim() === "%" ? "%" : "")); });
  s.append("text").attr("class", "axl").attr("x", w).attr("y", h - 4).attr("text-anchor", "end").text((d.xLabel || "Value") + (unit.trim() && unit.trim() !== "%" ? ` (${unit.trim()})` : ""));
  if (zero != null && zero >= lo && zero <= hi) {
    s.append("line").attr("x1", x(zero)).attr("x2", x(zero)).attr("y1", top - 4).attr("y2", axisY).attr("stroke", C.muted).attr("stroke-dasharray", "4 3");
    if (d.zero.label) s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x(zero)).attr("y", 12).attr("text-anchor", "middle").text(d.zero.label);
  }

  const shape = (r, k) => { const pts = [[lo, 0]].concat(r.counts.map((c, j) => [lo + (j + .5) * step, k * c / r.total]), [[hi, 0]]);
    return d3.area().x(p => x(p[0])).y0(0).y1(p => -ht(p[1])).curve(d3.curveMonotoneX)(pts); };
  rows.forEach((r, i) => {
    const c = tone(r), latest = i === rows.length - 1, g = s.append("g").attr("transform", `translate(0,${base(i)})`);
    g.append("path").attr("fill", c).attr("fill-opacity", latest ? .5 : .32).attr("stroke", c).attr("stroke-width", latest ? 1.8 : 1.1).attr("stroke-opacity", .95)
      .attr("d", shape(r, 0)).transition().duration(T - 150).delay(i * 12).attr("d", shape(r, 1));
    g.append("text").attr("class", latest ? "val" : "lbl").style("font-size", "11px").attr("x", L - 8).attr("y", -2).attr("text-anchor", "end").style("pointer-events", "none").text(r.label);
    if (r.median != null && isFinite(+r.median)) {
      const mx = x(Math.max(lo, Math.min(hi, +r.median)));
      g.append("line").attr("x1", mx).attr("x2", mx).attr("y1", 0).attr("y2", -9).attr("stroke", C.text).attr("stroke-width", 1.6);
      g.append("text").attr("class", "tag").attr("fill", c).attr("x", w).attr("y", -2).attr("text-anchor", "end").style("pointer-events", "none").text(f(+r.median));
    }
  });
  // one tap strip per row (ridges overlap, so the strip just above a baseline belongs to that row)
  rows.forEach((r, i) => {
    const y1 = base(i), y0 = i ? base(i - 1) : top;
    s.append("rect").attr("x", 0).attr("y", y0).attr("width", w).attr("height", Math.max(8, y1 - y0)).attr("fill", "transparent").on("click", e => {
      const j = Math.max(0, Math.min(r.counts.length - 1, Math.floor((x.invert(d3.pointer(e)[0]) - lo) / step))), a = lo + j * step, b = a + step;
      const band = d.edge && j === 0 ? `${f(b)} or less` : d.edge && j === r.counts.length - 1 ? `${f(a)} or more` : `${f(a)} to ${f(b)}`;
      let html = `<b>${r.label}</b> · ${r.total} ${what}`;
      if (r.median != null && isFinite(+r.median)) html += `<br>Median <b>${f(+r.median)}</b>`;
      if (r.p10 != null && r.p90 != null) html += `<br>Middle 80%: ${f(+r.p10)} to ${f(+r.p90)}`;
      html += `<br>${r.counts[j]} ${what} at ${band}`;
      if (r.note) html += `<br>${r.note}`;
      showTip(html, Math.max(0, Math.min(e.pageX - 80, w - 240)), e.pageY);
    });
  });
};
