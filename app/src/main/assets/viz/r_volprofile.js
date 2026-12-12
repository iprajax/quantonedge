// volume profile — daily closes on the left and volume traded in each price band on the right, on one price axis — data:
// { unit: "₹" | "", yLabel, xLabel, t: ["2026-06-11", …], c: [close, …], poc, vah, val, last, bins: [{ lo, hi, v, share }] }
// The point of control (busiest band) is saffron, the value area (70% of volume) blue, other bands dim.
R.volprofile = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "";
  const pts = (d.t || []).map((t, i) => ({ t: new Date(t), c: +(d.c || [])[i] })).filter(p => !isNaN(p.t) && isFinite(p.c));
  const bins = (d.bins || []).filter(b => isFinite(+b.lo) && isFinite(+b.hi) && isFinite(+b.v));
  if (pts.length < 2 || !bins.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No volume profile to show"); return; }
  const num = v => (+v).toLocaleString("en-IN", { maximumFractionDigits: v < 100 ? 2 : 0 }), money = v => unit + num(v);
  const vol = n => n >= 1e7 ? (n / 1e7).toFixed(1) + " Cr" : n >= 1e5 ? (n / 1e5).toFixed(1) + " L" : Math.round(n).toLocaleString("en-IN");
  const L = 44, top = 30, bot = 30, split = L + Math.round((w - L) * 0.52), gap = 6;
  const y = d3.scaleLinear().domain([d3.min(bins, b => +b.lo), d3.max(bins, b => +b.hi)]).range([h - bot, top]);
  const x = d3.scaleTime().domain(d3.extent(pts, p => p.t)).range([L, split - gap]);
  const xv = d3.scaleLinear().domain([0, d3.max(bins, b => +b.v) || 1]).range([split + gap, w - 4]);
  const gy = s.append("g").attr("transform", `translate(${L},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(v => num(v)).tickSize(-(w - L - 4)));
  gy.select(".domain").remove(); gy.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .5).attr("stroke-dasharray", "2 3"); gy.selectAll("text").attr("class", "lbl").attr("x", -5);
  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(d3.axisBottom(x).ticks(3).tickFormat(d3.timeFormat("%b")).tickSize(3));
  gx.select(".domain").attr("stroke", C.line); gx.selectAll("line").attr("stroke", C.line); gx.selectAll("text").attr("class", "lbl");
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel || "Price");
  s.append("text").attr("class", "axl").attr("x", (L + split) / 2).attr("y", h - 4).attr("text-anchor", "middle").text("Date");
  s.append("text").attr("class", "axl").attr("x", w - 4).attr("y", h - 4).attr("text-anchor", "end").text("Volume →");
  const a = isFinite(+d.vah) ? y(+d.vah) : null, z = isFinite(+d.val) ? y(+d.val) : null;
  if (a != null && z != null) s.append("rect").attr("x", L).attr("width", split - gap - L).attr("y", a).attr("height", Math.max(0, z - a)).attr("fill", C.blue).attr("opacity", .08);
  const inVA = b => +b.lo >= +d.val - 1e-9 && +b.hi <= +d.vah + 1e-9, isPoc = b => +d.poc >= +b.lo && +d.poc <= +b.hi;
  const bh = Math.max(2, (h - top - bot) / bins.length - 1.5);
  s.selectAll("rect.vb").data(bins).join("rect").attr("class", "vb").attr("x", xv(0)).attr("width", 0).attr("rx", 1.5)
    .attr("y", b => y(+b.hi) + 0.75).attr("height", bh)
    .attr("fill", b => isPoc(b) ? C.saffron : inVA(b) ? C.blue : C.dim).attr("opacity", b => isPoc(b) ? 1 : inVA(b) ? .75 : .45)
    .on("click", (e, b) => showTip(`${money(b.lo)}–${money(b.hi)} · <b>${vol(+b.v)}</b> shares${b.share != null ? ` (${(+b.share).toFixed(1)}%)` : ""}`, Math.max(4, e.pageX - 200), e.pageY))
    .transition().duration(T).delay((b, i) => i * 15).attr("width", b => Math.max(1, xv(+b.v) - xv(0)));
  [[d.vah, "VAH", C.muted], [d.val, "VAL", C.muted], [d.poc, "POC", C.saffron]].forEach(([v, k, col]) => {
    if (!isFinite(+v)) return;
    s.append("line").attr("x1", L).attr("x2", split - gap).attr("y1", y(+v)).attr("y2", y(+v)).attr("stroke", col).attr("stroke-width", 1.2).attr("stroke-dasharray", "4 3");
  });
  const last = pts[pts.length - 1], col = last.c >= pts[0].c ? C.green : C.red;
  drawLine(s, pts, x, y, p => p.c, col, false);
  s.append("circle").attr("cx", x(last.t)).attr("cy", y(last.c)).attr("r", 3).attr("fill", col);
  // legend on top: point of control and the value area, with their prices
  const items = [[`POC ${money(d.poc)}`, C.saffron], [`Value area ${money(d.val)}–${money(d.vah)}`, C.blue]];
  let lx = 2; items.forEach(([k, c]) => { s.append("rect").attr("x", lx).attr("y", 15).attr("width", 9).attr("height", 9).attr("rx", 2).attr("fill", c);
    const t = s.append("text").attr("class", "lbl").attr("x", lx + 13).attr("y", 23).text(k); lx += 22 + t.node().getComputedTextLength(); });
  const rule = s.append("line").attr("y1", top).attr("y2", h - bot).attr("stroke", C.muted).attr("stroke-dasharray", "2 3").style("opacity", 0);
  s.append("rect").attr("x", L).attr("y", top).attr("width", split - gap - L).attr("height", h - top - bot).attr("fill", "transparent").on("pointermove pointerdown", e => {
    const t = x.invert(d3.pointer(e)[0]), p = pts[d3.bisector(q => q.t).center(pts, t)];
    rule.attr("x1", x(p.t)).attr("x2", x(p.t)).style("opacity", 1); showTip(`${d3.timeFormat("%d %b %Y")(p.t)} · <b>${money(p.c)}</b>`, x(p.t), y(p.c));
  }).on("pointerleave", () => { rule.style("opacity", 0); hideTip(); });
};
