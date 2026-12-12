// dot plot — data: { scale: "linear" | "log" | "time", unit: "%" | "₹ Cr" | …, digits, xLabel, yLabel, valueLabel?: header of the right-hand text column,
//   zero?: value of a reference line, zeroLabel, clamp?: [lo, hi] (dots beyond are drawn hollow at the edge; the tip keeps the true value),
//   today?: "yyyy-mm-dd" (time scale: dashed marker), join?: true (link a row's dots with a line, no stacking), link?: true (row labels are stock symbols and stay tappable),
//   legend?: [[text, colour name, hollow?]], markLabel?: legend text for the rows' tick mark,
//   rows: [{ label, value?: text printed at the right, tone?, note?, mark?: tick (e.g. the median), from?, to?: a range bar,
//            dots: [{ v (number, or "yyyy-mm-dd" on a time scale), label, note, tone, ring?: hollow, big?: larger }] }] }
// One row per group, one dot per item at its value. Crowded rows are stacked into a swarm so every dot stays visible.
// Marks are drawn in place and only fade in, so a chart caught before its entry animation is still complete.
R.dotplot = function (d, h) {
  const time = d.scale === "time", log = d.scale === "log", s = svg(h), w = W(), unit = d.unit || "";
  const val = v => v == null || v === "" ? NaN : time ? +new Date(v + "T00:00:00") : +v, good = v => isFinite(v) && (!log || v > 0);
  const rows = (d.rows || []).map(r => ({ ...r, mark: val(r.mark), from: val(r.from), to: val(r.to), dots: (r.dots || []).map(p => ({ ...p, x: val(p.v) })).filter(p => good(p.x)) }));
  const zero = val(d.zero), today = val(d.today), all = rows.flatMap(r => r.dots.map(p => p.x).concat([r.mark, r.from, r.to])).filter(good);
  if (!all.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const tone = t => ({ up: C.green, down: C.red, flat: C.blue })[t] || C[t] || C.blue;
  const dg = d.digits == null ? (unit === "%" ? 1 : 2) : d.digits, num = v => Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: dg }), df = d3.timeFormat("%-d %b");
  const fmt = v => time ? df(new Date(v)) : unit === "%" ? (v > 0 ? "+" : v < 0 ? "−" : "") + num(v) + "%" : unit.indexOf("₹") === 0 ? (v < 0 ? "−" : "") + "₹" + num(v) + unit.slice(1) : num(v) + (unit ? " " + unit : "");

  const probe = s.append("text").attr("class", "lbl"), width = t => { probe.text(t); return probe.node().getComputedTextLength(); }, maxL = Math.floor(w * 0.34);
  const cut = t => { let k = t.length; probe.text(t); while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(String(r.label || ""))), L = d3.max(names, width) + 12;
  probe.attr("class", "val"); const VW = rows.some(r => r.value) ? d3.max(rows, r => width(r.value || "")) + 10 : 8;
  const key = (d.legend || []).map(e => ({ text: e[0], col: tone(e[1]), ring: !!e[2] })); if (d.markLabel && rows.some(r => good(r.mark))) key.push({ text: d.markLabel, tick: true });
  probe.attr("class", "lbl").style("font-size", "10px"); let kx = 0, lines = 0;
  key.forEach(k => { const kw = 12 + width(k.text) + 12; if (kx > 0 && kx + kw > w) { kx = 0; lines++; } k.x = kx; k.line = lines; kx += kw; }); probe.remove();
  const top = 20, bottom = 32 + (key.length ? (lines + 1) * 14 + 4 : 0), base = h - bottom, bh = (base - top) / rows.length;

  let lo = d3.min(all.concat([zero, today].filter(good))), hi = d3.max(all.concat([zero, today].filter(good)));
  if (d.clamp && d.clamp.length === 2) { lo = Math.max(lo, +d.clamp[0]); hi = Math.min(hi, +d.clamp[1]); }
  if (!(hi > lo)) { if (log) { lo /= 2; hi *= 2; } else { const pad = time ? 864e5 : Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; } }
  const x = time ? d3.scaleTime().domain([lo - 7e7, hi + 7e7]) : log ? d3.scaleLog().domain([lo / 1.35, hi * 1.35]) : d3.scaleLinear().domain([lo, hi]).nice(5);
  x.range([L, w - VW - 6]).clamp(true);
  const d0 = +x.domain()[0], d1 = +x.domain()[1];
  let ticks, tf;
  if (time) { const days = (d1 - d0) / 864e5, room = Math.max(2, Math.floor((w - VW - 6 - L) / 52)); ticks = d3.timeDay.range(d3.timeDay.ceil(new Date(d0)), new Date(d1), Math.max(1, Math.ceil(days / room))); tf = df; }
  else if (log) { const p10 = x.ticks().filter(t => Math.abs(Math.log10(t) - Math.round(Math.log10(t))) < 1e-9);
    ticks = p10.length >= 2 ? p10 : x.ticks().filter(t => [1, 2, 5].indexOf(Math.round(t / Math.pow(10, Math.floor(Math.log10(t) + 1e-9)))) >= 0); tf = t => t.toLocaleString("en-IN"); }
  else { ticks = x.ticks(w < 400 ? 4 : 5); tf = v => unit === "%" ? (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%" : (v < 0 ? "−" : "") + Math.abs(v).toLocaleString("en-IN"); }
  ticks.forEach(t => {
    s.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", top).attr("y2", base).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x(t)).attr("y", base + 13).attr("text-anchor", "middle").text(tf(t));
  });
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", base + 28).attr("text-anchor", "end").text(d.xLabel || (unit ? `Value (${unit})` : "Value"));
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Group");
  if (VW > 8 && d.valueLabel) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text(d.valueLabel);
  const head = (text, at, col, dash) => {
    s.append("line").attr("x1", x(at)).attr("x2", x(at)).attr("y1", top - 6).attr("y2", base).attr("stroke", col).attr("stroke-opacity", .8).attr("stroke-dasharray", dash);
    if (!text) return;
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").style("fill", col).attr("y", 9).attr("text-anchor", "middle").text(text), half = t.node().getComputedTextLength() / 2;
    t.attr("x", Math.max(L + half, Math.min(w - VW - 6 - half, x(at))));
  };
  if (good(zero) && zero >= d0 && zero <= d1) head(d.zeroLabel, zero, C.muted, null);
  if (good(today) && today >= d0 && today <= d1) head("Today", today, C.saffron, "4 3");
  key.forEach(k => { const ky = base + 43 + k.line * 14;
    if (k.tick) s.append("line").attr("x1", k.x + 4).attr("x2", k.x + 4).attr("y1", ky - 9).attr("y2", ky + 1).attr("stroke", C.text).attr("stroke-width", 2.2);
    else s.append("circle").attr("cx", k.x + 4).attr("cy", ky - 4).attr("r", 3.5).attr("fill", k.ring ? "transparent" : k.col).attr("stroke", k.ring ? k.col : "none").attr("stroke-width", 1.6);
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", k.x + 12).attr("y", ky).text(k.text); });

  const most = d3.max(rows, r => r.dots.length), r0 = most <= 6 ? 5 : most <= 16 ? 4.2 : most <= 45 ? 3.4 : most <= 90 ? 2.8 : 2.4;
  rows.forEach((r, k) => {
    const cy = top + k * bh + bh / 2, col = tone(r.tone);
    s.append("rect").attr("x", 0).attr("y", top + k * bh).attr("width", w).attr("height", bh).attr("fill", "transparent")
      .on("click", e => showTip(`<b>${r.label}</b>${r.value ? " " + (d.valueLabel ? d.valueLabel.toLowerCase() + " " : "") + r.value : ""}${r.note ? " · " + r.note : ""}`, e.pageX, e.pageY));
    s.append("line").attr("x1", L).attr("x2", w - VW - 6).attr("y1", cy).attr("y2", cy).attr("stroke", C.line).attr("stroke-opacity", .7).style("pointer-events", "none");
    s.append("text").attr("class", "lbl").attr("x", 0).attr("y", cy + 4).style("pointer-events", d.link ? null : "none").text(names[k]);
    if (r.value) s.append("text").attr("class", "val").attr("x", w - 2).attr("y", cy + 4).attr("text-anchor", "end").style("pointer-events", "none")
      .style("fill", r.tone === "up" ? C.green : r.tone === "down" ? C.red : null).text(r.value);
    if (good(r.from) && good(r.to)) s.append("rect").attr("x", x(r.from)).attr("y", cy - 4).attr("height", 8).attr("rx", 4).attr("width", Math.max(5, x(r.to) - x(r.from))).attr("fill", col).style("pointer-events", "none");
    const dots = r.dots.map(p => ({ ...p, px: x(p.x), off: p.x < d0 || p.x > d1, r: p.big ? r0 + 1.5 : r0, dy: 0 })).sort((a, b) => a.px - b.px);
    if (d.join && dots.length > 1) s.append("line").attr("x1", dots[0].px).attr("x2", dots[dots.length - 1].px).attr("y1", cy).attr("y2", cy).attr("stroke", C.muted).attr("stroke-width", 2).attr("stroke-opacity", .7)
      .style("pointer-events", "none");
    if (!d.join) { const limit = Math.max(0, bh / 2 - r0 - 1.5), gap = 2 * r0 + .6, placed = [];
      dots.forEach((p, n) => { let best = null;
        for (let j = 0; best === null && j * r0 * 0.5 <= limit; j++) for (const dy of j ? [j * r0 * 0.5, -j * r0 * 0.5] : [0]) {
          if (placed.every(q => Math.abs(q.px - p.px) >= gap || (q.px - p.px) * (q.px - p.px) + (q.dy - dy) * (q.dy - dy) >= gap * gap)) { best = dy; break; } }
        p.dy = best === null ? (n % 2 ? 1 : -1) * limit * ((n * 7) % 10) / 10 : best; placed.push(p); }); }
    const g = s.append("g");
    g.selectAll("circle").data(dots).join("circle").attr("cy", p => cy + p.dy).attr("r", p => p.r).attr("cx", p => p.px).attr("opacity", .55)
      .attr("fill", p => p.ring || p.off ? "transparent" : tone(p.tone)).attr("fill-opacity", most > 16 ? .82 : 1)
      .attr("stroke", p => p.ring || p.off ? tone(p.tone) : "transparent").attr("stroke-width", p => p.ring || p.off ? 1.7 : 5)
      .on("click", (e, p) => { e.stopPropagation(); showTip(`<b>${p.label || r.label}</b> ${fmt(p.x)}${p.note ? " · " + p.note : ""}`, e.pageX, e.pageY); })
      .transition().duration(T * 0.7).delay((p, n) => Math.min(T * 0.3, n * 8)).attr("opacity", 1);
    if (good(r.mark) && r.mark >= d0 && r.mark <= d1) { const mh = Math.min(bh * 0.42, 18);
      s.append("line").attr("x1", x(r.mark)).attr("x2", x(r.mark)).attr("y1", cy - mh).attr("y2", cy + mh).attr("stroke", C.text).attr("stroke-width", 2.2).style("pointer-events", "none"); }
  });
};
