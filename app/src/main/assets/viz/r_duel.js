// duel — head-to-head dual radar comparing Entity A vs Entity B across normalized 0..max investor pillars.
// data: { a: "INFY", b: "TCS", colorA?: "blue", colorB?: "green", max?: 100, axes: [{ label, a, b, textA?, textB? }] }
R.duel = function (d, h) {
  const s = svg(h), ax0 = (d.axes || []).filter(x => x && isFinite(+x.a) && isFinite(+x.b)), n = ax0.length, max = +d.max || 100;
  if (n < 3) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Need at least 3 pillars to compare"); return; }
  const colA = C[d.colorA] || C.blue, colB = C[d.colorB] || C.green;
  const nameA = d.a || "A", nameB = d.b || "B";
  const topPad = 24, cx = W() / 2, cy = topPad + (h - topPad) / 2 + 2;
  const r = Math.max(36, Math.min(W() / 2 - 86, (h - topPad) / 2 - 36));
  const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
  const pt = (i, v) => [cx + Math.cos(ang(i)) * r * Math.max(0, Math.min(max, v)) / max, cy + Math.sin(ang(i)) * r * Math.max(0, Math.min(max, v)) / max];
  const poly = vals => "M" + vals.map((v, i) => pt(i, v).map(q => q.toFixed(1)).join(",")).join("L") + "Z";

  // Top legend (A vs B)
  const scoreA = Math.round(d3.mean(ax0, x => +x.a)), scoreB = Math.round(d3.mean(ax0, x => +x.b));
  const lg = s.append("g").attr("transform", `translate(4, 14)`);
  lg.append("circle").attr("cx", 5).attr("cy", -4).attr("r", 4.5).attr("fill", colA);
  const tA = lg.append("text").attr("class", "val").attr("x", 14).attr("y", 0).text(`${nameA} · ${scoreA}`);
  const xB = 28 + tA.node().getComputedTextLength();
  lg.append("circle").attr("cx", xB).attr("cy", -4).attr("r", 4.5).attr("fill", colB);
  lg.append("text").attr("class", "val").attr("x", xB + 9).attr("y", 0).text(`${nameB} · ${scoreB}`);
  s.append("text").attr("class", "axl").attr("x", W() - 2).attr("y", 13).attr("text-anchor", "end").text("Tap pillar");

  // Rings and spokes
  [0.25, 0.5, 0.75, 1].forEach(k => {
    s.append("path").attr("d", poly(ax0.map(() => max * k)))
      .attr("fill", "none").attr("stroke", C.line).attr("stroke-opacity", k === 1 ? 0.9 : 0.5)
      .attr("stroke-dasharray", k === 1 ? null : "2 3");
  });
  ax0.forEach((_, i) => {
    const p = pt(i, max);
    s.append("line").attr("x1", cx).attr("y1", cy).attr("x2", p[0]).attr("y2", p[1]).attr("stroke", C.line).attr("stroke-opacity", 0.65);
  });

  // Polygons A and B
  const vA = ax0.map(x => +x.a), vB = ax0.map(x => +x.b);
  s.append("path").attr("d", poly(ax0.map(() => 0))).attr("fill", colA).attr("fill-opacity", 0.22).attr("stroke", colA).attr("stroke-width", 2).attr("stroke-linejoin", "round")
    .transition().duration(T).attr("d", poly(vA));
  s.append("path").attr("d", poly(ax0.map(() => 0))).attr("fill", colB).attr("fill-opacity", 0.20).attr("stroke", colB).attr("stroke-width", 2).attr("stroke-linejoin", "round")
    .transition().duration(T).delay(120).attr("d", poly(vB));

  // Vertex dots + spoke labels + generous tap hit targets
  ax0.forEach((a, i) => {
    const pA = pt(i, vA[i]), pB = pt(i, vB[i]);
    s.append("circle").attr("cx", pA[0]).attr("cy", pA[1]).attr("r", 3.5).attr("fill", colA);
    s.append("circle").attr("cx", pB[0]).attr("cy", pB[1]).attr("r", 3.5).attr("fill", colB);
    const c = Math.cos(ang(i)), sn = Math.sin(ang(i));
    const lx = cx + c * (r + 12), ly = cy + sn * (r + 12);
    const anchor = Math.abs(c) < 0.22 ? "middle" : c > 0 ? "start" : "end";
    const dy = sn < -0.5 ? -4 : sn > 0.5 ? 11 : 4;
    s.append("text").attr("class", "lbl").style("font-size", "11px").style("font-weight", "600")
      .attr("x", lx).attr("y", ly + dy).attr("text-anchor", anchor).text(a.label);
    const edge = vA[i] > vB[i] + 3 ? nameA : vB[i] > vA[i] + 3 ? nameB : "Tie";
    const edgeCol = edge === nameA ? colA : edge === nameB ? colB : C.dim;
    s.append("text").attr("class", "tag").style("font-size", "10px").attr("fill", edgeCol)
      .attr("x", lx).attr("y", ly + dy + 12).attr("text-anchor", anchor).text(edge === "Tie" ? "Even" : edge + " leads");
    const hit = pt(i, max * 0.82);
    s.append("circle").attr("cx", hit[0]).attr("cy", hit[1]).attr("r", 22).attr("fill", "transparent")
      .on("click", e => {
        e.stopPropagation();
        showTip(`<b>${a.label}</b><br><span style="color:${colA}">●</span> ${nameA}: <b>${a.textA || Math.round(vA[i])}</b><br><span style="color:${colB}">●</span> ${nameB}: <b>${a.textB || Math.round(vB[i])}</b>`, Math.min(e.pageX, W() - 180), e.pageY);
      });
  });
};
