// stage funnel — data: { unit: "issues", share?: true (print each stage as a % of the first), parts: [[label, colour name from the palette], …],
//   stages: [{ label, value, parts: [n per part, same order], note?: small line under the bar }] }
// One centred bar per stage, as wide as its count, split into the parts; faint bands join neighbouring stages.
// Bars are drawn at full size and only fade in, so a chart caught before its entry animation is still complete.
R.funnel = function (d, h) {
  const stages = (d.stages || []).map(g => ({ ...g, value: +g.value, parts: (g.parts || []).map(Number).map(v => isFinite(v) && v > 0 ? v : 0) })).filter(g => isFinite(g.value) && g.value >= 0);
  const s = svg(h), w = W(), max = d3.max(stages, g => g.value) || 0;
  if (!stages.length || max <= 0) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show"); return; }
  const parts = d.parts || [], col = k => C[(parts[k] || [])[1]] || [C.blue, C.violet, C.saffron, C.green][k % 4], unit = d.unit || "";
  const light = document.body.classList.contains("light"), ink = light ? "#fff" : "#0B1220";
  const probe = s.append("text").attr("class", "lbl"), width = t => { probe.text(t); return probe.node().getComputedTextLength(); };
  const L = Math.min(w * 0.33, d3.max(stages, g => width(g.label || "")) + 8);
  const first = stages[0].value, share = g => d.share && first > 0 ? Math.round(g.value / first * 100) + "%" : "";
  probe.attr("class", "val"); const VW = d3.max(stages, g => width(String(g.value)) + (share(g) ? width(" " + share(g)) : 0)) + 8; probe.remove();
  const top = 22, bottom = 6, rh = (h - top - bottom) / stages.length, bar = Math.max(14, Math.min(28, rh - 20));
  const cx = L + (w - L - VW) / 2, x = d3.scaleLinear().domain([0, max]).range([0, w - L - VW - 8]);
  s.append("text").attr("class", "axl").attr("x", 0).attr("y", 9).text(d.yLabel || "Stage");
  let rx = w - 2;
  parts.slice().reverse().forEach((p, k) => { const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", rx).attr("y", 9).attr("text-anchor", "end").text(p[0]);
    rx -= t.node().getComputedTextLength() + 5; s.append("rect").attr("x", rx - 8).attr("y", 2).attr("width", 8).attr("height", 8).attr("rx", 2).attr("fill", col(parts.length - 1 - k)).style("pointer-events", "none"); rx -= 14; });
  const yOf = k => top + k * rh + 2, half = g => Math.max(1, x(g.value) / 2);
  stages.slice(1).forEach((g, k) => { const a = stages[k], y1 = yOf(k) + bar, y2 = yOf(k + 1);
    s.append("path").attr("d", `M${cx - half(a)},${y1}L${cx + half(a)},${y1}L${cx + half(g)},${y2}L${cx - half(g)},${y2}Z`).attr("fill", C.muted).attr("fill-opacity", .13).style("pointer-events", "none"); });
  const tipOf = (e, g) => showTip(`<b>${g.label}</b> ${g.value.toLocaleString("en-IN")} ${unit}${share(g) && g !== stages[0] ? " · " + share(g) + " of the first row" : ""}` +
    parts.map((p, k) => g.parts[k] ? ` · ${p[0]} ${g.parts[k]}` : "").join("") + (g.note ? " · " + g.note : ""), e.pageX, e.pageY);
  stages.forEach((g, k) => {
    const y = yOf(k), row = s.append("g");
    row.append("rect").attr("x", 0).attr("y", top + k * rh).attr("width", w).attr("height", rh).attr("fill", "transparent").on("click", e => tipOf(e, g));
    row.append("text").attr("class", "lbl").attr("x", 0).attr("y", y + bar / 2 + 4).style("pointer-events", "none").text(g.label || "");
    const total = row.append("text").attr("class", "val").attr("x", w - 2).attr("y", y + bar / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none");
    total.append("tspan").text(g.value.toLocaleString("en-IN"));
    if (share(g) && k > 0) total.append("tspan").attr("dx", 4).style("font-weight", 400).style("fill", C.muted).style("font-size", "11px").text(share(g));
    const sum = d3.sum(g.parts) || g.value || 1, full = x(g.value); let off = cx - full / 2;
    if (g.value === 0) row.append("rect").attr("x", cx - 1).attr("y", y).attr("width", 2).attr("height", bar).attr("fill", C.muted).style("pointer-events", "none");
    (d3.sum(g.parts) ? g.parts : [g.value]).forEach((v, p) => {
      if (!v) return;
      const pw = full * v / sum, px = off; off += pw;
      row.append("rect").attr("y", y).attr("height", bar).attr("rx", 3).attr("x", px + (p ? .75 : 0)).attr("width", Math.max(1.5, pw - (p ? .75 : 0))).attr("fill", col(p)).style("pointer-events", "none")
        .attr("opacity", .55).transition().duration(T * 0.6).delay(k * T * 0.1).attr("opacity", 1);
      if (pw >= 20) row.append("text").attr("x", px + pw / 2).attr("y", y + bar / 2 + 4).attr("text-anchor", "middle").style("font-size", "11px").style("font-weight", 700).style("fill", ink).style("pointer-events", "none").text(v);
    });
    if (g.note) { const n = row.append("text").attr("class", "lbl").attr("x", cx).attr("y", y + bar + 12).attr("text-anchor", "middle").style("font-size", "10px").style("pointer-events", "none").text(g.note);
      let t = String(g.note); while (t.length > 6 && n.node().getComputedTextLength() > w - 8) { t = t.slice(0, -2); n.text(t + "…"); }
      const half2 = n.node().getComputedTextLength() / 2; if (cx - half2 < 2) n.attr("x", 2 + half2); if (cx + half2 > w - 2) n.attr("x", w - 2 - half2); }
  });
};
