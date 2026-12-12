// bridge — a top-to-bottom waterfall: a starting total, the steps that add to or take from it, and where it ends — data:
// { unit: "₹ Cr" | "%" | "", xLabel?, yLabel?, shareOf?: "of revenue" (what a bare `share` is a share of, for the tap tip),
//   steps: [{ label: "Revenue", value: 49244, kind: "total" | "delta" | "subtotal", color?: "red", share?: "51.7%", note? }] }
// A "total" or "subtotal" bar starts at zero and shows the level reached; a "delta" floats from the running level (positive
// adds, negative takes away). Values are in the unit given; `share` is a short extra printed after the value. Tap a row for detail.
// Colours: first total blue, additions green, subtractions saffron, subtotal violet, final total green (red if negative).
R.bridge = function (d, h) {
  const s = svg(h), w = W();
  const steps = (d.steps || []).filter(p => p && isFinite(+p.value)).map(p => ({ label: String(p.label || ""), v: +p.value, kind: p.kind || "delta", color: p.color, share: p.share, note: p.note }));
  if (!steps.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No steps to draw"); return; }
  const unit = d.unit || "", grp = a => Math.round(a).toLocaleString("en-IN");
  const fmt = (v, signed) => { const a = Math.abs(v), sg = v < 0 ? "−" : signed && v > 0 ? "+" : "";
    return unit === "%" ? sg + a.toFixed(1) + "%" : sg + (a < 100 && a % 1 ? a.toFixed(1) : grp(a)); };
  const full = (v, signed) => unit === "₹ Cr" ? (v < 0 ? "−" : signed && v > 0 ? "+" : "") + "₹" + (Math.abs(v) < 100 ? Math.abs(v).toFixed(1) : grp(Math.abs(v))) + " Cr" : fmt(v, signed) + (unit && unit !== "%" ? " " + unit : "");
  let run = 0;
  steps.forEach(p => { if (p.kind === "delta") { p.a = run; run += p.v; p.b = run; } else { p.a = 0; p.b = p.v; run = p.v; } });
  const last = steps[steps.length - 1];
  const col = p => p.color && C[p.color] ? C[p.color] : p.kind === "subtotal" ? C.violet : p.kind === "total" ? (p === last ? (p.v >= 0 ? C.green : C.red) : C.blue) : p.v >= 0 ? C.green : C.saffron;

  const top = 20, bot = h - 26, n = steps.length;
  const probe = s.append("text").attr("class", "lbl").style("font-size", "11.5px").attr("opacity", 0);
  const width = t => { probe.text(t); return probe.node().getComputedTextLength(); };
  const L = Math.min(w * 0.36, d3.max(steps, p => width(p.label)) + 10);
  const tail = p => fmt(p.v, p.kind === "delta") + (p.share ? "  " + p.share : "");
  probe.attr("class", "val").style("font-weight", 700);
  const Rg = Math.min(w * 0.34, d3.max(steps, p => width(tail(p))) + 12);
  probe.remove();
  const lo = Math.min(0, d3.min(steps, p => Math.min(p.a, p.b))), hi = Math.max(0, d3.max(steps, p => Math.max(p.a, p.b)));
  const x = d3.scaleLinear().domain([lo, hi === lo ? lo + 1 : hi]).range([L, w - Rg]);
  const y = d3.scaleBand().domain(d3.range(n)).range([top, bot]).padding(0.26), bh = y.bandwidth();

  const tick = v => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e5 ? (a / 1e5).toFixed(1).replace(/\.0$/, "") + "L" : a >= 1000 ? (a / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(+a.toFixed(1))) + (unit === "%" ? "%" : ""); };
  const gx = s.append("g").attr("transform", `translate(0,${bot})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((w - L - Rg) / 62))).tickFormat(tick).tickSize(-(bot - top)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .5).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").attr("dy", "1em");
  s.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", top).attr("y2", bot).attr("stroke", C.muted).attr("stroke-opacity", .8);
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 11).text(d.yLabel || "Step");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 2).attr("text-anchor", "end").text(d.xLabel || unit || "Value");

  steps.forEach((p, k) => {
    const x0 = x(Math.min(p.a, p.b)), x1 = x(Math.max(p.a, p.b)), strong = p.kind !== "delta";
    s.append("text").attr("class", "lbl").style("font-size", "11.5px").style("font-weight", strong ? 600 : 400).style("fill", strong ? C.text : C.muted).style("pointer-events", "none")
      .attr("x", L - 8).attr("y", y(k) + bh / 2 + 4).attr("text-anchor", "end").text(p.label);
    s.append("rect").attr("y", y(k)).attr("height", bh).attr("rx", Math.min(3, bh / 3)).attr("fill", col(p)).attr("fill-opacity", strong ? .95 : .82).style("pointer-events", "none")
      .attr("x", x(p.a)).attr("width", 0).transition().duration(T).delay(k * 55).attr("x", x0).attr("width", Math.max(p.v === 0 ? 0 : 1.5, x1 - x0));
    if (k < n - 1) s.append("line").attr("x1", x(p.b)).attr("x2", x(p.b)).attr("y1", y(k) + bh).attr("y2", y(k + 1)).attr("stroke", C.muted).attr("stroke-dasharray", "2 2")
      .attr("opacity", 0).transition().duration(200).delay(k * 55 + T).attr("opacity", .9);
    const t = s.append("text").attr("class", "val").style("font-size", "11.5px").style("font-weight", strong ? 700 : 500).style("fill", strong ? C.text : col(p)).style("pointer-events", "none")
      .attr("x", w - Rg + 8).attr("y", y(k) + bh / 2 + 4).text(fmt(p.v, p.kind === "delta"));
    if (p.share) t.append("tspan").style("font-weight", 400).style("font-size", "10.5px").style("fill", C.muted).attr("dx", 6).text(p.share);
    t.attr("opacity", 0).transition().duration(250).delay(k * 55 + T / 2).attr("opacity", 1);
    s.append("rect").attr("x", 0).attr("width", w).attr("y", y(k) - y.step() * y.paddingInner() / 2).attr("height", y.step()).attr("fill", "transparent").on("click", () => {
      const what = p.kind === "delta" ? (p.v >= 0 ? "adds " : "takes away ") + full(Math.abs(p.v), false) + " · running total " + full(p.b, false) : full(p.v, false);
      showTip(`<b>${p.label}</b><br>${what}${p.share ? "<br>" + p.share + (d.shareOf && !/[a-z]/i.test(p.share) ? " " + d.shareOf : "") : ""}${p.note ? "<br>" + p.note : ""}`, Math.max(4, Math.min(L, w - 215)), Math.min(y(k) + bh + 4, h - 70));
    });
  });
};
