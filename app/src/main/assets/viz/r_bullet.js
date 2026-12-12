// bullet — institutional decision scorecard bars (actual vs target with weak/fair/strong background bands).
// data: { max?: 100, valueLabel?: "Score", items: [{ label, value, target?, max?, status?: "up"|"down"|"warn", text?, note? }] }
R.bullet = function (d, h) {
  const s = svg(h), items = (d.items || []).filter(i => i && isFinite(+i.value));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No scorecard factors"); return; }
  const L = 112, Rg = 64, top = 8, rh = (h - top - 6) / items.length, barW = Math.max(40, W() - L - Rg);
  const gMax = +d.max || 100;
  items.forEach((it, i) => {
    const yy = top + i * rh + rh / 2, mx = +it.max || gMax;
    const x = d3.scaleLinear().domain([0, mx]).clamp(true).range([L, L + barW]);
    const col = it.status === "up" ? C.green : it.status === "down" ? C.red : it.status === "warn" ? C.saffron : C.blue;
    s.append("text").attr("class", "lbl").style("font-size", "11.5px").attr("x", L - 8).attr("y", yy + 4).attr("text-anchor", "end")
      .text((it.label || "").slice(0, 17));
    // 3 qualitative zones (weak, fair, strong)
    s.append("rect").attr("x", L).attr("y", yy - 7).attr("width", barW).attr("height", 14).attr("rx", 4).attr("fill", C.line).attr("fill-opacity", 0.35);
    s.append("rect").attr("x", L).attr("y", yy - 7).attr("width", barW * 0.66).attr("height", 14).attr("rx", 4).attr("fill", C.line).attr("fill-opacity", 0.28);
    s.append("rect").attr("x", L).attr("y", yy - 7).attr("width", barW * 0.35).attr("height", 14).attr("rx", 4).attr("fill", C.line).attr("fill-opacity", 0.25);
    // Actual bar
    s.append("rect").attr("x", L).attr("y", yy - 4.5).attr("height", 9).attr("rx", 3).attr("width", 0).attr("fill", col)
      .on("click", e => { e.stopPropagation(); showTip(`<b>${it.label}</b><br>${d.valueLabel || "Score"}: <b>${it.text || Math.round(+it.value) + "/" + mx}</b>${it.note ? "<br>" + it.note : ""}`, Math.min(e.pageX, W() - 190), e.pageY); })
      .transition().duration(T).delay(i * 55).attr("width", Math.max(3, x(+it.value) - L));
    if (it.target != null && isFinite(+it.target)) {
      const tx = x(+it.target);
      s.append("line").attr("x1", tx).attr("x2", tx).attr("y1", yy - 8).attr("y2", yy + 8).attr("stroke", C.text).attr("stroke-width", 2);
    }
    s.append("text").attr("class", "val").style("font-size", "11.5px").attr("fill", col).attr("x", W() - 2).attr("y", yy + 4).attr("text-anchor", "end")
      .text(it.text || `${Math.round(+it.value)}%`);
  });
};
