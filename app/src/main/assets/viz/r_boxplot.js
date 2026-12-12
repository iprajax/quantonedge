// box plot — the spread of one measure in each of a few groups — data:
// { yLabel, xLabel, unit: "%" | "₹" | "", digits?, log?: true, box?: "Middle half of stocks", whisker?: "5th–95th percentile",
//   markLabel?: "INFY" (names the marked value), connect?: true (join the marks into a line, for groups in time order), ref?: { value, label } (a dashed level, named in the legend),
//   groups: [{ label, lo, q1, med, q3, hi, n?, mark?: number }] }
// Whisker = lo to hi (the caller says what they are), box = lower to upper quartile, thick line = median. A mark is one value
// (one stock) shown against its group's spread. With six groups or fewer the median is printed above each box.
R.boxplot = function (d, h) {
  const s = svg(h), w = W(), log = !!d.log, unit = d.unit || "";
  const groups = (d.groups || []).map(g => ({ label: String(g.label == null ? "" : g.label), lo: +g.lo, q1: +g.q1, med: +g.med, q3: +g.q3, hi: +g.hi, n: g.n, mark: g.mark == null ? null : +g.mark }))
    .filter(g => [g.lo, g.q1, g.med, g.q3, g.hi].every(v => isFinite(v) && (!log || v > 0)));
  if (!groups.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough data to draw"); return; }
  const ref = d.ref && isFinite(+d.ref.value) && (!log || +d.ref.value > 0) ? { value: +d.ref.value, label: d.ref.label || "" } : null;
  const marked = groups.filter(g => g.mark != null && isFinite(g.mark) && (!log || g.mark > 0));
  const vals = groups.flatMap(g => [g.lo, g.hi]).concat(marked.map(g => g.mark), ref ? [ref.value] : []);
  const dg = d.digits == null ? 1 : d.digits, cmp = v => { const a = Math.abs(v), f = (n, u) => n.toFixed(n < 10 && n % 1 ? 1 : 0).replace(/\.0$/, "") + u;
    return (v < 0 ? "−" : "") + (a >= 1e7 ? f(a / 1e7, "Cr") : a >= 1e5 ? f(a / 1e5, "L") : a >= 1e3 ? f(a / 1e3, "K") : +a.toFixed(dg)); };
  const rup = v => { const a = Math.abs(v), c = a / 1e7; return (v < 0 ? "−" : "") + "₹" + (a >= 1e7 ? (c >= 100 ? Math.round(c).toLocaleString("en-IN") : +c.toFixed(1)) + "Cr" : a >= 1e5 ? +(a / 1e5).toFixed(1) + "L" : a >= 1e3 ? +(a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K" : Math.round(a)); };
  const signed = (v, t) => (v < 0 && +t !== 0 ? "−" : "") + t;
  const fmt = v => unit === "₹" ? rup(v) : unit === "%" ? signed(v, +Math.abs(v).toFixed(dg)) + "%" : cmp(v);
  const exact = v => unit === "₹" ? short(v) : unit === "%" ? signed(v, Math.abs(v).toFixed(dg)) + "%" : (+v.toFixed(dg)).toLocaleString("en-IN");
  // legend: what the box, the whisker and the mark stand for
  const key = [["box", d.box || "Middle half"], ["whisker", d.whisker || "Low to high"], ["median", "Median"]].concat(marked.length && d.markLabel ? [["mark", d.markLabel]] : [], ref ? [["ref", `${ref.label} ${fmt(ref.value)}`.trim()]] : []);
  let lx = 2, ly = 24; const lg = s.append("g");
  key.forEach(([kind, text]) => { const g = lg.append("g"), t = g.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", 15).text(text), kw = 24 + t.node().getComputedTextLength();
    if (lx + kw > w - 2 && lx > 2) { lx = 2; ly += 14; }
    g.attr("transform", `translate(${lx},${ly})`);
    if (kind === "box") g.append("rect").attr("y", -9).attr("width", 10).attr("height", 9).attr("rx", 2).attr("fill", C.blue).attr("fill-opacity", .3).attr("stroke", C.blue);
    else if (kind === "whisker") g.append("line").attr("x1", 5).attr("x2", 5).attr("y1", -10).attr("y2", 1).attr("stroke", C.muted).attr("stroke-width", 1.5);
    else if (kind === "median") g.append("line").attr("x1", 0).attr("x2", 10).attr("y1", -4).attr("y2", -4).attr("stroke", C.text).attr("stroke-width", 2.5);
    else if (kind === "ref") g.append("line").attr("x1", 0).attr("x2", 11).attr("y1", -4).attr("y2", -4).attr("stroke", C.violet).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 2");
    else g.append("circle").attr("cx", 5).attr("cy", -4).attr("r", 4).attr("fill", C.saffron);
    lx += kw; });
  const few = groups.length <= 6, top = ly + (few ? 26 : 14), base = h - M.b;
  let lo = d3.min(vals), hi = d3.max(vals); if (lo === hi) { lo = log ? lo / 2 : lo - 1; hi = log ? hi * 2 : hi + 1; }
  const y = (log ? d3.scaleLog() : d3.scaleLinear()).domain([lo, hi]).range([base, top]); if (!log) y.nice(4);
  const decades = log ? Math.log10(hi / lo) : 0, ticks = log ? y.ticks().filter(v => { const m = v / Math.pow(10, Math.floor(Math.log10(v) + 1e-9)); return decades > 2.5 ? Math.abs(m - 1) < 1e-6 : [1, 2, 5].some(k => Math.abs(m - k) < 1e-6); }) : y.ticks(4);
  // the value axis is as wide as its longest label needs
  const probe = s.append("text").attr("class", "lbl"); let L = 0; ticks.forEach(v => { probe.text(fmt(v)); L = Math.max(L, probe.node().getComputedTextLength()); }); probe.remove();
  L = Math.max(34, L + 10);
  ticks.forEach(v => { s.append("line").attr("x1", L).attr("x2", w - M.r).attr("y1", y(v)).attr("y2", y(v)).attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3");
    s.append("text").attr("class", "lbl").attr("x", L - 6).attr("y", y(v) + 4).attr("text-anchor", "end").text(fmt(v)); });
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text((d.yLabel || "Value") + (log ? " · log scale" : ""));
  const xl = s.append("text").attr("class", "axl").attr("x", w - M.r).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Group");
  { const t = d.xLabel || "Group"; let k = t.length; while (k > 4 && xl.node().getComputedTextLength() > w - M.r - 2) xl.text(t.slice(0, --k) + "…"); }
  s.append("line").attr("x1", L).attr("x2", w - M.r).attr("y1", base).attr("y2", base).attr("stroke", C.line);
  const x = d3.scaleBand().domain(d3.range(groups.length)).range([L, w - M.r]).padding(0.1), bw = Math.min(38, x.bandwidth() * 0.62), mid = k => x(k) + x.bandwidth() / 2;
  if (ref) s.append("line").attr("x1", L).attr("x2", w - M.r).attr("y1", y(ref.value)).attr("y2", y(ref.value)).attr("stroke", C.violet).attr("stroke-width", 1.2).attr("stroke-dasharray", "5 3");
  const tipOf = (e, g) => showTip(`<b>${g.label}</b>${g.n ? " · " + (+g.n).toLocaleString("en-IN") + " " + (d.count || "stocks") : ""}<br>Median <b>${exact(g.med)}</b> · middle half ${exact(g.q1)} to ${exact(g.q3)}<br>${d.whisker || "Low to high"}: ${exact(g.lo)} to ${exact(g.hi)}`
    + (g.mark != null && isFinite(g.mark) ? `<br><span style="color:${C.saffron}">●</span> ${d.markLabel || "Marked"} <b>${exact(g.mark)}</b>` : ""), Math.max(4, Math.min(e.pageX - 90, w - 262)), Math.max(48, e.pageY - 20));
  const g = s.selectAll("g.g").data(groups).join("g").attr("class", "g").attr("transform", (q, k) => `translate(${mid(k)},0)`);
  g.append("rect").attr("x", -x.step() / 2).attr("width", x.step()).attr("y", top - 12).attr("height", base - top + 12).attr("fill", "transparent").on("click", tipOf);
  const still = sel => sel.style("pointer-events", "none");
  still(g.append("line")).attr("y1", q => y(q.med)).attr("y2", q => y(q.med)).attr("stroke", C.muted).attr("stroke-width", 1.5).transition().duration(T).attr("y1", q => y(q.hi)).attr("y2", q => y(q.lo));
  [q => q.hi, q => q.lo].forEach(f => still(g.append("line")).attr("x1", -bw / 4).attr("x2", bw / 4).attr("y1", q => y(f(q))).attr("y2", q => y(f(q))).attr("stroke", C.muted).attr("stroke-width", 1.5).attr("opacity", 0).transition().delay(T * 0.6).duration(200).attr("opacity", 1));
  still(g.append("rect")).attr("x", -bw / 2).attr("width", bw).attr("rx", 3).attr("fill", C.blue).attr("fill-opacity", .3).attr("stroke", C.blue).attr("stroke-width", 1.2).attr("y", q => y(q.med)).attr("height", 0)
    .transition().duration(T).attr("y", q => y(q.q3)).attr("height", q => Math.max(1, y(q.q1) - y(q.q3)));
  still(g.append("line")).attr("x1", -bw / 2).attr("x2", bw / 2).attr("y1", q => y(q.med)).attr("y2", q => y(q.med)).attr("stroke", C.text).attr("stroke-width", 2.5);
  if (few) still(g.append("text")).attr("class", "val").style("font-size", "10.5px").attr("text-anchor", "middle").attr("y", q => y(Math.max(q.hi, q.mark != null && isFinite(q.mark) ? q.mark : q.hi)) - 7).text(q => fmt(q.med))
    .attr("opacity", 0).transition().delay(T).duration(250).attr("opacity", 1);
  // group names: shortened to their column, and thinned out when there are too many to print side by side
  const every = Math.max(1, Math.ceil(26 / x.step())), n = groups.length;
  still(g.append("text")).attr("class", "lbl").style("font-size", x.step() < 44 ? "10px" : null).attr("text-anchor", "middle").attr("y", base + 15).text((q, k) => (n - 1 - k) % every === 0 ? q.label : "")
    .each(function (q) { if (!this.textContent) return; const room = x.step() * every - 4; let t = q.label, k = t.length;
      if (this.getComputedTextLength() > room) this.style.fontSize = "10px";
      while (k > 2 && this.getComputedTextLength() > room) this.textContent = t.slice(0, --k) + "…"; });
  if (marked.length) {
    const pts = groups.map((q, k) => ({ q, k })).filter(p => p.q.mark != null && isFinite(p.q.mark) && (!log || p.q.mark > 0));
    if (d.connect && pts.length > 1) still(s.append("path")).datum(pts).attr("fill", "none").attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("d", d3.line().x(p => mid(p.k)).y(p => y(p.q.mark)))
      .attr("opacity", 0).transition().delay(T * 0.7).duration(300).attr("opacity", .9);
    still(s.selectAll("circle.m").data(pts).join("circle")).attr("class", "m").attr("cx", p => mid(p.k)).attr("cy", p => y(p.q.mark)).attr("r", 0).attr("fill", C.saffron).attr("stroke", C.text).attr("stroke-width", .8)
      .transition().delay(T * 0.7).duration(300).attr("r", 4);
  }
};
