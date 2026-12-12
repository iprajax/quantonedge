// combo — bars by period (side by side or stacked, left axis) with up to two lines on top (right axis, or the bar axis) — data:
// { unit: "₹ Cr" | "%" | "₹" | "" (bars), bars: ["Revenue", "Net profit"], barColors?: ["blue", "green", "muted", …], stacked?: true, barSigned?: true,
//   barLabels?: true (print each bar's value above it, without the % sign; for a handful of bars), max?: 100 (fix the top of the bar axis),
//   lineUnit: "%" | "₹" | "", lines: ["Revenue q/q"], lineColors?: ["saffron", "pink"], sameAxis?: true (lines read off the bar axis),
//   lineZero?: false (right axis need not start at 0), lineMax?: 100 (fix its top), lineSigned?: false,
//   labels?: "none" (by default the latest point of each line prints its value),
//   yLabel?, lineLabel?, xLabel?, markers?: [{ at: 15.5, label: "Close" }] (vertical lines; `at` is on the scale of numeric period labels),
//   items: [{ label: "Q2 FY27", bars: [a, b], lines: [c or null], note?, muted?: true (fainter bars, e.g. a day still to come) }] }
// Periods run left to right. Tap a period to read every bar and line value for it.
R.combo = function (d, h) {
  const s = svg(h), w = W(), light = document.body.classList.contains("light");
  const num = v => (v == null || v === "" || !isFinite(+v)) ? null : +v;
  const bars = d.bars || [], lines = d.lines || [];
  const items = (d.items || []).map(i => ({ label: String(i.label == null ? "" : i.label), b: bars.map((_, k) => num((i.bars || [])[k])), l: lines.map((_, k) => num((i.lines || [])[k])), note: i.note, muted: !!i.muted }))
    .filter(i => i.b.some(v => v != null) || i.l.some(v => v != null));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No periods to draw"); return; }
  const unit = d.unit || "", lu = d.lineUnit == null ? "%" : d.lineUnit, same = !!d.sameAxis || !lines.length, stacked = !!d.stacked && bars.length > 1, n = items.length;
  const pal = [C.blue, C.green, C.violet, C.saffron, C.pink], lpal = [C.saffron, C.pink, C.violet];
  const pick = (names, k, def) => { const nm = (names || [])[k]; return nm === "muted" ? C.dim : C[nm] || def[k % def.length]; };
  const bc = k => pick(d.barColors, k, pal), lc = k => pick(d.lineColors, k, lpal), soft = k => (d.barColors || [])[k] === "muted" ? .6 : .9;
  const grp = a => Math.round(a).toLocaleString("en-IN");
  const full = (v, u, signed) => { const a = Math.abs(v), sg = v < 0 ? "−" : signed && v > 0 ? "+" : "";
    return u === "%" ? sg + a.toFixed(1) + "%" : u === "₹ Cr" ? sg + "₹" + (a < 100 ? a.toFixed(1) : grp(a)) + " Cr" : u === "₹" ? sg + "₹" + (a < 1000 ? a.toFixed(2) : grp(a)) : sg + (a % 1 ? a.toFixed(1) : grp(a)) + (u ? " " + u : ""); };
  const brief = (v, u, signed) => { const a = Math.abs(v), sg = v < 0 ? "−" : signed && v > 0 ? "+" : "";
    return u === "%" ? sg + a.toFixed(1) + "%" : u.indexOf("₹") >= 0 ? sg + "₹" + (a < 100 ? a.toFixed(1) : grp(a)) : sg + (a % 1 ? a.toFixed(1) : grp(a)); };
  const tick = u => v => { const a = Math.abs(v), c = a >= 1e5 ? (a / 1e5).toFixed(1).replace(/\.0$/, "") + "L" : a >= 1000 ? (a / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(+a.toFixed(1));
    return (v < 0 ? "−" : "") + (u.indexOf("₹") >= 0 ? "₹" : "") + c + (u === "%" ? "%" : ""); };
  const lineSigned = lu === "%" && d.lineSigned !== false;

  // legend: squares for bars, a line with a dot for lines; wraps to a second row when it has to
  let lx = 2, ly = 10;
  const key = (name, col, isLine, op) => { const g = s.append("g").style("pointer-events", "none"), t = g.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", 15).attr("y", 4).text(name);
    const tw = 15 + t.node().getComputedTextLength() + 12; if (lx + tw > w && lx > 2) { lx = 2; ly += 15; }
    g.attr("transform", `translate(${lx},${ly})`);
    if (isLine) { g.append("line").attr("x2", 11).attr("stroke", col).attr("stroke-width", 2.5); g.append("circle").attr("cx", 5.5).attr("r", 2.6).attr("fill", col); }
    else g.append("rect").attr("y", -5).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", col).attr("fill-opacity", op);
    lx += tw; };
  bars.forEach((nm, k) => key(nm, bc(k), false, soft(k))); lines.forEach((nm, k) => key(nm, lc(k), true));

  const parts = i => { const k = i.label.indexOf(" "); return k > 0 ? [i.label.slice(0, k), i.label.slice(k + 1)] : [i.label]; };
  const two = items.some(i => parts(i).length > 1);
  const gutter = !!d.sameAxis && lines.length > 0 && d.labels !== "none";
  const L = 46, Rg = gutter ? 50 : same ? 12 : 44, top = ly + 30, bot = h - (two ? 36 : 24) - (d.xLabel ? 13 : 0);
  const x = d3.scaleBand().domain(d3.range(n)).range([L, w - Rg]).padding(n > 24 ? 0.12 : 0.24), mid = k => x(k) + x.bandwidth() / 2;
  const sums = i => { let p = 0, q = 0; i.b.forEach(v => { if (v > 0) p += v; else if (v < 0) q += v; }); return [q, p]; };
  const bVals = stacked ? items.flatMap(sums) : items.flatMap(i => i.b.filter(v => v != null)), lVals = items.flatMap(i => i.l.filter(v => v != null));
  const ext = a => [Math.min(0, a.length ? d3.min(a) : 0), Math.max(0, a.length ? d3.max(a) : 0)];
  let [b0, b1] = ext(same ? bVals.concat(lVals) : bVals); if (b0 === b1) b1 = b0 + 1;
  const fixed = d.max != null && isFinite(+d.max) && +d.max >= b1 - 1e-6;
  const y = d3.scaleLinear().domain([b0, fixed ? +d.max : b1 + (d.barLabels ? (b1 - b0) * 0.1 : 0)]).range([bot, top]); if (!fixed) y.nice(4);
  let yl = y;
  if (!same) { let l0, l1; const cap = d.lineMax != null && isFinite(+d.lineMax) && lVals.every(v => v <= +d.lineMax + 1e-6);
    if (d.lineZero === false && lVals.length) { l0 = d3.min(lVals); l1 = d3.max(lVals); const p = (l1 - l0 || Math.abs(l1) || 1) * 0.25; l0 -= p; l1 += p; }
    else { [l0, l1] = ext(lVals); if (l0 === l1) l1 = l0 + 1; if (!cap) l1 += (l1 - l0) * 0.12; if (l0 < 0) l0 -= (l1 - l0) * 0.08; }
    yl = d3.scaleLinear().domain([l0, cap ? +d.lineMax : l1]).range([bot, top]); if (!cap) yl.nice(4); }

  const gy = s.append("g").attr("transform", `translate(${L},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(tick(unit)).tickSize(-(w - L - Rg)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -6);
  if (b0 < 0) s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", C.muted).attr("stroke-opacity", .8);
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", top - 12).text(d.yLabel || unit || "Value");
  if (!same) { const gr = s.append("g").attr("transform", `translate(${w - Rg},0)`).call(d3.axisRight(yl).ticks(4).tickFormat(tick(lu)).tickSize(0));
    gr.select(".domain").remove(); gr.selectAll("text").attr("class", "lbl").attr("x", 6).style("fill", lc(0));
    s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", top - 12).attr("text-anchor", "end").style("fill", lc(0)).text(d.lineLabel || lu);
    if (yl.domain()[0] < 0) s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", yl(0)).attr("y2", yl(0)).attr("stroke", lc(0)).attr("stroke-opacity", .55).attr("stroke-dasharray", "5 3"); }

  // period labels: two short lines ("Q2" over "FY27"), thinned so they never collide
  const chars = d3.max(items, i => d3.max(parts(i), p => p.length)), every = Math.max(1, Math.ceil((chars * 6.3 + 6) / x.step()));
  items.forEach((i, k) => { if ((n - 1 - k) % every) return;
    parts(i).forEach((p, j) => s.append("text").attr("class", "lbl").style("font-size", "11px").style("pointer-events", "none").attr("x", mid(k)).attr("y", bot + 14 + j * 12).attr("text-anchor", "middle").text(p)); });
  s.append("line").attr("x1", L).attr("x2", w - Rg).attr("y1", bot).attr("y2", bot).attr("stroke", C.line);
  if (d.xLabel) s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 3).attr("text-anchor", "end").text(d.xLabel);

  const x1 = d3.scaleBand().domain(d3.range(stacked ? 1 : Math.max(1, bars.length))).range([0, x.bandwidth()]).padding(bars.length > 1 && !stacked ? 0.1 : 0);
  items.forEach((i, k) => { let up = 0, dn = 0;
    i.b.forEach((v, j) => { if (v == null) return; let a = 0, b = v;
      if (stacked) { if (v >= 0) { a = up; up += v; b = up; } else { a = dn; dn += v; b = dn; } }
      const ya = y(Math.max(a, b)), yb = y(Math.min(a, b)), bw = x1.bandwidth(), bx = x(k) + x1(stacked ? 0 : j), wait = Math.min(k * 30, 400);
      s.append("rect").attr("x", bx).attr("width", bw).attr("rx", stacked ? 0 : Math.min(3, bw / 3)).attr("fill", bc(j)).attr("fill-opacity", soft(j) * (i.muted ? .45 : 1))
        .style("pointer-events", "none").attr("y", y(0)).attr("height", 0).transition().duration(T).delay(wait).attr("y", ya).attr("height", Math.max(v === 0 ? 0 : 1, yb - ya));
      if (d.barLabels && !stacked) s.append("text").attr("class", "val").style("font-size", bw < 34 ? "9.5px" : "10.5px").style("pointer-events", "none").attr("text-anchor", "middle")
        .attr("x", bx + bw / 2).attr("y", v >= 0 ? ya - 4 : yb + 11).text(brief(v, unit, !!d.barSigned).replace("%", "")).attr("opacity", 0).transition().duration(250).delay(wait + T).attr("opacity", 1); }); });

  (d.markers || []).forEach(m => { const at = +m.at, k = items.findIndex(i => +i.label === Math.floor(at)); if (k < 0 || !isFinite(at)) return;
    const mx = x(k) - x.step() * x.paddingInner() / 2 + (at - Math.floor(at)) * x.step();
    s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", top - 4).attr("y2", bot).attr("stroke", C.muted).attr("stroke-dasharray", "4 3");
    s.append("text").attr("class", "lbl").style("font-size", "10px").style("pointer-events", "none").attr("x", mx + 3).attr("y", top + 4).text(m.label || ""); });

  const chip = light ? "#FFFFFF" : "#11151E", ends = [];
  lines.forEach((nm, j) => { const pts = items.map((i, k) => ({ k, v: i.l[j] })), on = pts.filter(p => p.v != null), col = lc(j);
    if (!on.length) return;
    const path = s.append("path").datum(pts).attr("fill", "none").attr("stroke", col).attr("stroke-width", 2).style("pointer-events", "none")
      .attr("d", d3.line().defined(p => p.v != null).x(p => mid(p.k)).y(p => yl(p.v)).curve(d3.curveMonotoneX));
    const len = path.node().getTotalLength(); path.attr("stroke-dasharray", `${len} ${len}`).attr("stroke-dashoffset", len).transition().duration(T).delay(150).attr("stroke-dashoffset", 0);
    if (n <= 30) s.selectAll(null).data(on).join("circle").attr("cx", p => mid(p.k)).attr("cy", p => yl(p.v)).attr("r", n > 16 ? 2 : 3).attr("fill", col).style("pointer-events", "none")
      .attr("opacity", 0).transition().duration(250).delay(T).attr("opacity", 1);
    if (d.labels === "none") return;
    const end = on[on.length - 1], before = on[on.length - 2];
    ends.push({ x: mid(end.k), y: yl(end.v), text: brief(end.v, lu, lineSigned), col, falls: !!before && yl(before.v) < yl(end.v) - 4 }); });
  // the latest value of each line: in the right margin when the lines share the bar axis; otherwise in a small chip by the point — above it,
  // below it when the line comes down into it or another line ends just above, and to its left when the point is at the very top
  ends.sort((a, b) => a.y - b.y);
  const near = ends.length > 1 && ends[1].y - ends[0].y < 44;
  ends.forEach((e, i) => { const g = s.append("g").style("pointer-events", "none").attr("opacity", 0), t = g.append("text").style("font-size", "10.5px").style("font-weight", 600).style("fill", e.col).text(e.text);
    if (gutter) { e.at = Math.max(i ? ends[i - 1].at + 12 : top + 4, e.y + 4); t.attr("x", w - Rg + 6).attr("y", e.at); }
    else { const tw = t.node().getComputedTextLength(), lower = near ? i === ends.length - 1 : e.falls && e.y + 22 < bot, side = !lower && e.y - 22 < top - 8;
      const cx = side ? e.x - 10 - tw / 2 : Math.min(w - Rg - tw / 2 - 5, Math.max(L + tw / 2 + 5, e.x)), ty = side ? e.y + 4 : lower ? Math.min(bot - 5, e.y + 19) : e.y - 10;
      t.attr("x", cx).attr("y", ty).attr("text-anchor", "middle");
      g.insert("rect", "text").attr("x", cx - tw / 2 - 4).attr("y", ty - 10.5).attr("width", tw + 8).attr("height", 14).attr("rx", 4).attr("fill", chip).attr("fill-opacity", .92).attr("stroke", e.col).attr("stroke-opacity", .45); }
    g.transition().duration(250).delay(T).attr("opacity", 1); });

  const guide = s.append("rect").attr("y", top - 4).attr("height", bot - top + 4).attr("fill", C.text).attr("fill-opacity", 0).style("pointer-events", "none");
  s.append("rect").attr("x", L - 4).attr("y", top - 6).attr("width", w - L - Rg + 8).attr("height", h - top + 6).attr("fill", "transparent").on("click", e => {
    const k = Math.max(0, Math.min(n - 1, Math.round((d3.pointer(e)[0] - mid(0)) / x.step()))), i = items[k];
    guide.attr("x", x(k) - x.step() * x.paddingInner() / 2).attr("width", x.step()).attr("fill-opacity", .08);
    let html = `<b>${i.label}</b>${i.note ? " · " + i.note : ""}`;
    bars.forEach((nm, j) => { if (i.b[j] != null) html += `<br><span style="color:${bc(j)}">■</span> ${nm} <b>${full(i.b[j], unit, !!d.barSigned)}</b>`; });
    lines.forEach((nm, j) => { if (i.l[j] != null) html += `<br><span style="color:${lc(j)}">●</span> ${nm} <b>${full(i.l[j], lu, lineSigned)}</b>`; });
    showTip(html, Math.max(4, Math.min(mid(k) - 60, w - 215)), top + 46); });
};
