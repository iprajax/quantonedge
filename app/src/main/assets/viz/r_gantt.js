// gantt — rows on one date axis with a TODAY line: a countdown bar from `from` to `to`, or a single dot when only `at` is given — data:
// { today: "2026-12-12", xLabel?: "Date", yLabel?: "Stock", legend?: [[label, color, pending?]],
//   rows: [{ label: "BOSCHLTD", sub?: "Split ₹10 → ₹2" (second line under the label; it may run on under the empty part of its own row), from?: "2026-12-12", to?: "2026-12-23" (a bar from → to that ends in a dot on `to`),
//            at?: "2026-12-10" (one dot: something that already happened), end?: "2026-12-24" (a later second date joined by a thin line, e.g. a record date; drawn when there is room),
//            color?: "violet" (palette name), pending?: true (dashed bar and hollow diamond: the day a decision is due, not the event itself), note?: text for the tap tip }] }
// The date of every mark is printed beside it; tap a row for its note.
R.gantt = function (d, h) {
  const s = svg(h), w = W(), parse = v => d3.timeParse("%Y-%m-%d")(String(v || "").slice(0, 10)), today = parse(d.today);
  const rows = (d.rows || []).map(r => ({ ...r, a: parse(r.from), b: parse(r.to) || parse(r.at), e: parse(r.end) })).filter(r => r.b).slice(0, 16);
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing scheduled"); return; }
  const legendItems = d.legend || [], top = legendItems.length ? 40 : 24, bottom = 36, rh = (h - top - bottom) / rows.length, col = r => C[r.color] || C.blue;
  const two = rh >= 23 && rows.some(r => r.sub), day = d3.timeFormat("%-d %b"), tagW = 38;
  const L = Math.min(88, 8 + d3.max(rows, r => Math.max(6.8 * String(r.label || "").length, two ? 4.8 * String(r.sub || "").length : 0)));
  const all = rows.flatMap(r => [r.a, r.b, r.e]).concat([today]).filter(Boolean), lo = d3.min(all), hi = d3.max(all);
  // room for the date printed left of a lone dot and right of every other mark
  const x = d3.scaleTime().domain([lo, +hi === +lo ? d3.timeDay.offset(hi, 1) : hi]).range([L + (rows.some(r => !r.a) ? tagW + 8 : 12), w - tagW - 8]);
  rows.forEach((r, i) => { if (i % 2 === 0) s.append("rect").attr("x", 0).attr("y", top + i * rh).attr("width", w).attr("height", rh).attr("fill", C.line).attr("fill-opacity", .28); });
  // date ticks counted from today, as many as fit without touching
  const [x0, x1] = x.range(), [d0, d1] = x.domain(), step = Math.max(1, Math.ceil(d3.timeDay.count(d0, d1) / Math.max(1, Math.floor((x1 - x0) / 52))));
  const ticks = d3.range(-40, 41).map(k => d3.timeDay.offset(today || d0, k * step)).filter(t => t >= d0 && t <= d1);
  const gx = s.append("g").attr("transform", `translate(0,${h - bottom})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat(day).tickSize(4));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", top - 8).text(d.yLabel || "Name");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Date");
  let lx = 2; legendItems.forEach(([k, c, pending]) => { const cc = C[c] || C.blue;
    if (pending) s.append("path").attr("d", d3.symbol().type(d3.symbolDiamond).size(46)()).attr("transform", `translate(${lx + 5},9)`).attr("fill", "none").attr("stroke", cc).attr("stroke-width", 1.6);
    else s.append("circle").attr("cx", lx + 5).attr("cy", 9).attr("r", 4.5).attr("fill", cc);
    const t = s.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", lx + 13).attr("y", 13).text(k); lx += 22 + t.node().getComputedTextLength(); });
  if (today) { const tx = x(today);
    s.append("line").attr("x1", tx).attr("x2", tx).attr("y1", top - 4).attr("y2", h - bottom + 4).attr("stroke", C.text).attr("stroke-width", 1.2).attr("stroke-dasharray", "3 3");
    s.append("text").attr("class", "tag").attr("fill", C.text).style("font-size", "10px").attr("x", Math.min(Math.max(tx, L + 24), w - 22)).attr("y", top - 8).attr("text-anchor", "middle").text("TODAY"); }
  const nice = d3.timeFormat("%a %d %b %Y");
  const tap = (e, r) => showTip(`<b>${r.label || ""}</b>${r.sub ? " · " + r.sub : ""}<br>${r.note || nice(r.b)}`, Math.max(4, Math.min(e.pageX - 60, w - 230)), Math.max(48, e.pageY));
  const g = s.selectAll("g.r").data(rows).join("g").attr("class", "r").attr("transform", (r, i) => `translate(0,${top + i * rh})`);
  g.append("rect").attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", tap);
  const bar = Math.max(4, Math.min(9, rh - 9)), cy = rh / 2;
  g.filter(r => r.a && !r.pending).append("rect").attr("x", r => x(r.a)).attr("y", cy - bar / 2).attr("height", bar).attr("rx", bar / 2).attr("fill", col).attr("fill-opacity", .4).attr("width", 0).on("click", tap)
    .transition().duration(T).delay((r, i) => i * 30).attr("width", r => Math.max(0, x(r.b) - x(r.a)));
  g.filter(r => r.a && r.pending).append("line").attr("x1", r => x(r.a)).attr("x2", r => x(r.a)).attr("y1", cy).attr("y2", cy).attr("stroke", col).attr("stroke-width", 1.6).attr("stroke-dasharray", "4 3").style("pointer-events", "none")
    .transition().duration(T).delay((r, i) => i * 30).attr("x2", r => Math.max(x(r.a), x(r.b) - 6));
  g.filter(r => r.e && x(r.e) - x(r.b) >= 9).each(function (r) { const k = d3.select(this);
    k.append("line").attr("x1", x(r.b)).attr("x2", x(r.e)).attr("y1", cy).attr("y2", cy).attr("stroke", col(r)).attr("stroke-width", 1.5).style("pointer-events", "none");
    k.append("circle").attr("cx", x(r.e)).attr("cy", cy).attr("r", 3.2).attr("fill", "none").attr("stroke", col(r)).attr("stroke-width", 1.5).style("pointer-events", "none"); });
  g.filter(r => r.pending).append("path").attr("d", d3.symbol().type(d3.symbolDiamond).size(64)()).attr("transform", r => `translate(${x(r.b)},${cy})`).attr("fill", "none").attr("stroke", col).attr("stroke-width", 1.8).style("pointer-events", "none")
    .style("opacity", 0).transition().duration(300).delay(T * 0.6).style("opacity", 1);
  g.filter(r => !r.pending).append("circle").attr("cx", r => x(r.b)).attr("cy", cy).attr("fill", col).style("pointer-events", "none").attr("r", 0)
    .transition().duration(350).delay((r, i) => (r.a ? T * 0.6 : 0) + i * 30).attr("r", r => r.a ? 5 : 4.2);
  g.append("text").attr("class", "lbl").style("font-size", "10px").style("pointer-events", "none").attr("y", cy + 3.5)
    .style("fill", r => r.a ? C.text : C.muted).style("font-weight", r => r.a ? 600 : 400)
    .attr("x", r => r.a ? x(r.e && x(r.e) - x(r.b) >= 9 ? r.e : r.b) + 9 : x(r.b) - 8).attr("text-anchor", r => r.a ? "start" : "end").text(r => day(r.b))
    .style("opacity", 0).transition().duration(300).delay(T * 0.7).style("opacity", 1);
  g.append("text").attr("class", "val").style("font-size", "11px").attr("x", 3).attr("y", two ? cy - 1 : cy + 4).attr("fill", C.text).text(r => String(r.label || ""));
  if (two) g.filter(r => r.sub).append("text").attr("class", "lbl").style("font-size", "9px").style("pointer-events", "none").attr("x", 3).attr("y", cy + 10).text(r => String(r.sub))
    .each(function (r) { const room = (r.a ? Math.min(x(r.a), x(r.b)) - 6 : x(r.b) - tagW - 12) - 3; let t = String(r.sub), k = t.length;
      while (k > 4 && this.getComputedTextLength() > room) this.textContent = t.slice(0, --k) + "…"; });
};
