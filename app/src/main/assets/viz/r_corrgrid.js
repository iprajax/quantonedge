// labelled heat grid, two layouts — data:
//   mode "corr":   { labels: [..n], cells: [[n × n]], digits: 2, unit: "correlation of daily returns", marks?: [[i, j], …] }
//                  one symmetric matrix drawn as a lower triangle; each name sits on the diagonal, its row runs left and its column runs down.
//                  Colour runs blue (lowest pair) → grey → saffron (highest pair); marks are outlined cells.
//   mode "change": { rows: [..], cols: [..], cells: [[rows × cols] number or null], unit: "%" | " pts", digits: 1, mark?: row label to outline, xLabel, yLabel }
//                  a full grid coloured red (below zero) → grey → green (above zero), clamped at the 90th percentile of |value|.
// Every cell taps to its exact value; numbers are printed inside cells big enough to hold them.
R.corrgrid = function (d, h) {
  const s = svg(h), cells = d.cells || [], dg = d.digits == null ? 2 : +d.digits, grey = "#3a4656";
  const sign = v => v > 0 ? "+" : v < 0 ? "−" : "";
  const msg = t => s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text(t);
  const scaleBar = (lo, hi, colour, fmtLo, fmtHi, y0, caption) => {
    const lw = Math.min(130, W() - 130), lx = (W() - lw) / 2, id = "cg" + Math.round(Math.random() * 1e9), grad = s.append("defs").append("linearGradient").attr("id", id);
    [0, .25, .5, .75, 1].forEach(o => grad.append("stop").attr("offset", o).attr("stop-color", colour(lo + (hi - lo) * o)));
    s.append("rect").attr("x", lx).attr("y", y0 - 7).attr("width", lw).attr("height", 7).attr("rx", 3).attr("fill", `url(#${id})`);
    s.append("text").attr("class", "lbl").attr("x", lx - 5).attr("y", y0).attr("text-anchor", "end").text(fmtLo);
    s.append("text").attr("class", "lbl").attr("x", lx + lw + 5).attr("y", y0).text(fmtHi);
    if (caption) s.append("text").attr("class", "axl").attr("x", W() / 2).attr("y", y0 + 13).attr("text-anchor", "middle").text(caption);
  };

  if (d.mode === "corr") {
    const labels = d.labels || [], n = labels.length;
    if (n < 2 || cells.length < n) return msg("Not enough history to compare");
    const off = []; for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { const v = +(cells[i] || [])[j]; if (isFinite(v)) off.push(v); }
    if (!off.length) return msg("Not enough history to compare");
    const lo = d3.min(off), hi = d3.max(off), mid = (lo + hi) / 2;
    const colour = d3.scaleLinear().domain([lo, mid, hi]).range([C.blue, grey, C.saffron]).clamp(true);
    const f = v => (v < 0 ? "−" : "") + Math.abs(v).toFixed(dg), inner = v => (v < 0 ? "−" : "") + Math.abs(v).toFixed(dg).replace(/^0/, "");
    const probe = s.append("text").attr("class", "lbl"); let lw = 0; labels.forEach(l => { probe.text(l); lw = Math.max(lw, probe.node().getComputedTextLength()); }); probe.remove();
    const legH = 34, left = 2, cw = Math.max(8, Math.min(34, (W() - left - lw - 6) / (n - 1))), ch = Math.max(9, Math.min(26, (h - legH - 4) / n));
    const marks = (d.marks || []).map(m => m[0] + "," + m[1] + "|" + m[1] + "," + m[0]).join("|").split("|");
    const data = []; for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) { const v = +(cells[i] || [])[j]; if (isFinite(v)) data.push({ i, j, v }); }
    const g = s.selectAll("g.c").data(data).join("g").attr("class", "c").attr("transform", c => `translate(${left + c.j * cw},${2 + c.i * ch})`);
    g.append("rect").attr("width", cw - 1.5).attr("height", ch - 1.5).attr("rx", 2.5).attr("fill", c => colour(c.v))
      .attr("stroke", c => marks.includes(c.i + "," + c.j) ? C.text : "none").attr("stroke-width", 1.5).attr("opacity", 0)
      .on("click", (e, c) => { e.stopPropagation(); showTip(`<b>${labels[c.i]} × ${labels[c.j]}</b><br>${d.unit || "correlation"} <b>${f(c.v)}</b>`, Math.min(e.pageX, W() - 200), e.pageY - 30); })
      .transition().duration(300).delay(c => c.i * 25 + c.j * 10).attr("opacity", 1);
    if (cw >= 19 && ch >= 14) g.append("text").attr("x", (cw - 1.5) / 2).attr("y", (ch - 1.5) / 2 + 3.5).attr("text-anchor", "middle").style("font-size", "10px").style("fill", "#fff").style("pointer-events", "none").text(c => inner(c.v));
    labels.forEach((l, i) => s.append("text").attr("class", "lbl").style("font-size", ch < 13 ? "10px" : "11.5px").attr("x", left + i * cw + 3).attr("y", 2 + i * ch + ch / 2 + 3.5).text(l));
    scaleBar(lo, hi, colour, f(lo), f(hi), 2 + n * ch + 14, d.unit);
    return;
  }

  const rows = d.rows || [], cols = d.cols || [], unit = d.unit || "";
  const vals = cells.flat().filter(v => v != null && isFinite(v)).map(Number);
  if (!rows.length || !cols.length || !vals.length) return msg("Not enough history");
  const lim = Math.max(1, Math.ceil(d3.quantile(vals.map(Math.abs).sort(d3.ascending), 0.9) || 1));
  const colour = d3.scaleLinear().domain([-lim, 0, lim]).range([C.red, grey, C.green]).clamp(true);
  const f = v => sign(v) + Math.abs(v).toFixed(dg) + unit;
  const probe = s.append("text").attr("class", "lbl"); let L = 0; rows.forEach(r => { probe.text(r); L = Math.max(L, probe.node().getComputedTextLength()); }); probe.remove();
  L = Math.min(L, W() * 0.3) + 6;
  const top = 30, legH = 26, cw = (W() - L - 1) / cols.length, ch = Math.max(10, Math.min(26, (h - top - legH) / rows.length));
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text((d.yLabel || "Row") + " ↓");
  s.append("text").attr("class", "axl").attr("x", W() - 1).attr("y", 9).attr("text-anchor", "end").text((d.xLabel || "Column") + " →");
  cols.forEach((c, j) => s.append("text").attr("class", "lbl").attr("x", L + (j + .5) * cw).attr("y", top - 6).attr("text-anchor", "middle").text(c));
  rows.forEach((r, i) => s.append("text").attr("class", r === d.mark ? "val" : "lbl").style("font-size", ch < 14 ? "10.5px" : null).attr("x", L - 5).attr("y", top + i * ch + ch / 2 + 3.5).attr("text-anchor", "end").text(r));
  const data = rows.flatMap((r, i) => cols.map((c, j) => ({ r, c, i, j, v: (cells[i] || [])[j] })));
  const g = s.selectAll("g.c").data(data).join("g").attr("class", "c").attr("transform", c => `translate(${L + c.j * cw},${top + c.i * ch})`);
  g.append("rect").attr("width", cw - 1.5).attr("height", ch - 1.5).attr("rx", 2.5).attr("fill", c => c.v == null ? "transparent" : colour(+c.v))
    .attr("stroke", c => c.v == null ? C.line : c.r === d.mark ? C.text : "none").attr("stroke-width", 1).attr("opacity", 0)
    .on("click", (e, c) => { e.stopPropagation(); if (c.v == null) { hideTip(); return; } showTip(`<b>${c.r}</b> · ${c.c}<br><b>${f(+c.v)}</b>`, Math.min(e.pageX, W() - 180), e.pageY - 30); })
    .transition().duration(300).delay(c => c.i * 20 + c.j * 10).attr("opacity", 1);
  if (cw >= 30 && ch >= 12) g.append("text").attr("x", (cw - 1.5) / 2).attr("y", (ch - 1.5) / 2 + 3.5).attr("text-anchor", "middle").style("font-size", "10px").style("fill", "#fff").style("pointer-events", "none")
    .text(c => c.v == null ? "" : sign(+c.v) + Math.abs(+c.v).toFixed(Math.abs(+c.v) >= 10 ? 0 : 1));
  scaleBar(-lim, lim, colour, "−" + lim + unit, "+" + lim + unit, h - 6, "");
};
