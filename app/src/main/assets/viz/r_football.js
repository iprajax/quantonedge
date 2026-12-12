// football — investment-banking valuation football field comparing multiple fair-value ranges vs live price.
// data: { unit?: "₹", current: 1228, currentLabel?: "Market ₹1,228", rows: [{ label, low, mid?, high, color?, note? }] }
R.football = function (d, h) {
  const s = svg(h), rows = (d.rows || []).filter(r => isFinite(+r.low) && isFinite(+r.high));
  if (!rows.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No valuation ranges available"); return; }
  const u = d.unit == null ? "₹" : d.unit, cur = isFinite(+d.current) ? +d.current : null;
  const all = rows.flatMap(r => [+r.low, +r.high]).concat(cur != null ? [cur] : []);
  const lo = d3.min(all), hi = d3.max(all), pad = (hi - lo || Math.abs(hi) || 1) * 0.12;
  const L = 104, Rg = 18, top = 26, bot = 28;
  const x = d3.scaleLinear().domain([Math.max(0, lo - pad), hi + pad]).nice().range([L, W() - Rg]);
  const fmt = v => u + (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-IN") : (+v).toFixed(v % 1 ? 1 : 0));

  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(d3.axisBottom(x).ticks(4).tickFormat(fmt).tickSize(-(h - top - bot)));
  gx.select(".domain").remove();
  gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", 0.5).attr("stroke-dasharray", "2 3");
  gx.selectAll("text").attr("class", "lbl").attr("dy", 10);

  const rh = (h - top - bot) / rows.length, palette = [C.blue, C.green, C.violet, C.saffron, "#4FC3C8"];
  rows.forEach((r, i) => {
    const yy = top + i * rh + rh / 2, col = C[r.color] || palette[i % palette.length];
    const x1 = x(+r.low), x2 = x(+r.high), bw = Math.max(6, x2 - x1);
    s.append("text").attr("class", "lbl").style("font-size", "11.5px").attr("x", L - 8).attr("y", yy + 4).attr("text-anchor", "end")
      .text((r.label || "").slice(0, 15));
    s.append("rect").attr("x", x1).attr("y", yy - 8).attr("height", 16).attr("rx", 5).attr("width", 0)
      .attr("fill", col).attr("fill-opacity", 0.28).attr("stroke", col).attr("stroke-width", 1.5)
      .on("click", e => { e.stopPropagation(); showTip(`<b>${r.label}</b><br>Range: <b>${fmt(+r.low)} – ${fmt(+r.high)}</b>${r.mid != null ? "<br>Base: <b>" + fmt(+r.mid) + "</b>" : ""}${r.note ? "<br>" + r.note : ""}`, Math.min(e.pageX, W() - 190), e.pageY); })
      .transition().duration(T).delay(i * 70).attr("width", bw);
    if (r.mid != null && isFinite(+r.mid)) {
      const mx = x(+r.mid);
      s.append("circle").attr("cx", mx).attr("cy", yy).attr("r", 3.5).attr("fill", col);
    }
    if (bw > 48) {
      s.append("text").attr("class", "lbl").style("font-size", "9.5px").attr("x", x1 + 4).attr("y", yy + 3.5).style("fill", C.text).text(fmt(+r.low));
      s.append("text").attr("class", "lbl").style("font-size", "9.5px").attr("x", x2 - 4).attr("y", yy + 3.5).attr("text-anchor", "end").style("fill", C.text).text(fmt(+r.high));
    }
  });

  if (cur != null) {
    const cx = x(cur);
    s.append("line").attr("x1", cx).attr("x2", cx).attr("y1", top - 6).attr("y2", h - bot).attr("stroke", C.saffron).attr("stroke-width", 2).attr("stroke-dasharray", "4 3");
    s.append("text").attr("class", "tag").attr("fill", C.saffron)
      .attr("x", Math.min(Math.max(cx, L + 34), W() - 56)).attr("y", 14).attr("text-anchor", "middle")
      .text(d.currentLabel || ("Now " + fmt(cur)));
  }
};
