// dot in its own range — one row per item, each on its OWN scale — data: { lowLabel: "5th pct", highLabel: "95th pct",
//   rows: [{ label, lo, q1, med, q3, hi, now, pct (0–100, today's percentile), digits?, suffix?, note? }] }
// Thin bar lo–hi, thick bar q1–q3, tick at med, dot at now (saffron when pct ≥ 80, blue when ≤ 20). Right column: now · percentile.
R.dotrange = function (d, h) {
  const s = svg(h), w = W(), num = v => isFinite(+v);
  const rows = (d.rows || []).filter(r => r && ["lo", "hi", "now"].every(k => num(r[k]))).map(r => ({ ...r, lo: +r.lo, hi: +r.hi, now: +r.now,
    q1: num(r.q1) ? +r.q1 : null, q3: num(r.q3) ? +r.q3 : null, med: num(r.med) ? +r.med : null, pct: num(r.pct) ? +r.pct : null }));
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history for a range"); return; }
  const fmt = (r, v) => { const dg = r.digits == null ? 1 : +r.digits, a = Math.abs(v);
    return (v < 0 ? "−" : "") + (a >= 1000 ? Math.round(a).toLocaleString("en-IN") : a.toFixed(dg)) + (r.suffix || ""); };
  const ord = p => { const n = Math.round(p), t = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"; return n + t; };
  const rank = p => p >= 99.5 ? "highest" : p < 0.5 ? "lowest" : ord(p);
  const right = r => fmt(r, r.now) + (r.pct != null ? " · " + rank(r.pct) : "");
  const dotCol = r => r.pct == null ? C.text : r.pct >= 80 ? C.saffron : r.pct <= 20 ? C.blue : C.text;
  const probe = s.append("text").attr("class", "lbl"), maxL = Math.floor(w * 0.3);
  const cut = t => { probe.text(t); let k = t.length; while (k > 3 && probe.node().getComputedTextLength() > maxL) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = rows.map(r => cut(String(r.label || ""))); let L = 0;
  names.forEach(n => { probe.text(n); L = Math.max(L, probe.node().getComputedTextLength()); });
  probe.attr("class", "val"); let VW = 0; rows.forEach(r => { probe.text(right(r)); VW = Math.max(VW, probe.node().getComputedTextLength()); });
  probe.attr("class", "axl").text("Now · pctile"); VW = Math.max(VW, probe.node().getComputedTextLength() + 8); probe.remove();
  const top = 22, bh = (h - top - 4) / rows.length, x0 = L + 12, x1 = w - VW - 12;
  s.append("text").attr("class", "axl").attr("x", x0).attr("y", 10).text(d.lowLabel || "Low");
  s.append("text").attr("class", "axl").attr("x", x1).attr("y", 10).attr("text-anchor", "end").text(d.highLabel || "High");
  s.append("text").attr("class", "axl").attr("x", w - 1).attr("y", 10).attr("text-anchor", "end").text("Now · pctile");
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, i) => `translate(0,${top + i * bh})`);
  const sc = r => { const a = Math.min(r.lo, r.now), b = Math.max(r.hi, r.now); return d3.scaleLinear().domain(a === b ? [a - 1, b + 1] : [a, b]).range([x0, x1]); };
  const tipOf = (e, r) => showTip(`<b>${r.label}</b> · now <b>${fmt(r, r.now)}</b>${r.pct != null ? ` · ${r.pct >= 99.5 || r.pct < 0.5 ? rank(r.pct) : ord(r.pct) + " percentile"}` : ""}<br>` +
    `${d.lowLabel || "low"} ${fmt(r, r.lo)}${r.med != null ? " · median " + fmt(r, r.med) : ""} · ${d.highLabel || "high"} ${fmt(r, r.hi)}${r.note ? "<br>" + r.note : ""}`, Math.min(e.pageX, w - 230), e.pageY);
  g.append("rect").attr("width", w).attr("height", bh).attr("fill", "transparent").on("click", tipOf);
  g.append("text").attr("class", "lbl").attr("y", bh / 2 + 4).style("pointer-events", "none").text((r, i) => names[i]);
  g.each(function (r) {
    const x = sc(r), row = d3.select(this), cy = bh / 2;
    row.append("line").attr("x1", x(r.lo)).attr("x2", x(r.hi)).attr("y1", cy).attr("y2", cy).attr("stroke", C.dim).attr("stroke-width", 2).attr("stroke-linecap", "round").style("pointer-events", "none");
    if (r.q1 != null && r.q3 != null) row.append("rect").attr("x", x(r.q1)).attr("width", Math.max(2, x(r.q3) - x(r.q1))).attr("y", cy - 4).attr("height", 8).attr("rx", 4)
      .attr("fill", C.blue).attr("fill-opacity", .32).style("pointer-events", "none");
    if (r.med != null) row.append("line").attr("x1", x(r.med)).attr("x2", x(r.med)).attr("y1", cy - 7).attr("y2", cy + 7).attr("stroke", C.muted).attr("stroke-width", 2).style("pointer-events", "none");
    row.append("circle").attr("cx", x(r.med != null ? r.med : r.now)).attr("cy", cy).attr("r", 5.5).attr("fill", dotCol(r)).attr("stroke", C.line).attr("stroke-width", 1.5)
      .on("click", e => tipOf(e, r)).transition().duration(T).attr("cx", x(r.now));
  });
  g.append("text").attr("class", "val").attr("x", w - 1).attr("text-anchor", "end").attr("y", bh / 2 + 4).style("pointer-events", "none").attr("fill", dotCol).text(right);
};
