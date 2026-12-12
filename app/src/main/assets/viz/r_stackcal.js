// stacked calendar: weeks as rows, Mon–Fri as columns; each day shows its total and a strip whose length is the total
// (against the busiest day) split by kind — data:
// { days: [{ date: "2026-12-11", values: [n per key] }], keys: [{ label, color: "blue" | "saffron" | "red" | "green" | "violet" | "pink" | "muted" }],
//   unit?: "" | "₹", noun?: "circulars" }   Weekdays inside the range with no entry are drawn dashed (no file that day).
R.stackcal = function (d, h) {
  const s = svg(h), w = W(), keys = d.keys || [], money = d.unit === "₹", noun = d.noun || "";
  const parse = d3.timeParse("%Y-%m-%d"), iso = d3.timeFormat("%Y-%m-%d");
  const days = (d.days || []).map(x => ({ t: parse(String(x.date).slice(0, 10)), v: (x.values || []).map(v => Math.max(0, +v || 0)) })).filter(x => x.t).sort((a, b) => a.t - b.t);
  if (!days.length || !keys.length || !days.some(x => d3.sum(x.v) > 0)) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing in this window"); return; }
  const fmt = v => money ? ax(v) : Math.round(v).toLocaleString("en-IN"), col = k => C[k.color] || C.blue;
  const totals = keys.map((k, i) => d3.sum(days, x => x.v[i] || 0));
  // legend: kinds with their totals, measured and wrapped onto at most two lines
  let lx = 0, ly = 12; const items = keys.map((k, i) => ({ k, i })).filter(o => totals[o.i] > 0).sort((a, b) => totals[b.i] - totals[a.i]);
  const lg = s.append("g");
  items.forEach(o => {
    const t = lg.append("text").attr("class", "lbl").text(`${o.k.label} ${fmt(totals[o.i])}`), lw = 13 + t.node().getComputedTextLength();
    if (lx + lw > w && lx > 0) { if (ly > 12) { t.remove(); return; } lx = 0; ly += 17; }
    t.attr("x", lx + 13).attr("y", ly);
    lg.append("rect").attr("x", lx).attr("y", ly - 9).attr("width", 9).attr("height", 9).attr("rx", 2).attr("fill", col(o.k)); lx += lw + 10; });
  const first = d3.timeMonday.floor(days[0].t), last = days[days.length - 1].t;
  const weeks = d3.timeMonday.range(first, d3.timeDay.offset(last, 1));
  const byDay = new Map(days.map(x => [iso(x.t), x])), max = d3.max(days, x => d3.sum(x.v)) || 1;
  const top = ly + 22, gap = 4, cw = (w - 4 * gap) / 5, ch = Math.min(66, (h - top - 2) / weeks.length - gap);
  ["Mon", "Tue", "Wed", "Thu", "Fri"].forEach((n, i) => s.append("text").attr("class", "axl").attr("x", i * (cw + gap) + 4).attr("y", top - 6).text(n));
  const dayLbl = d3.timeFormat("%d %b"), longLbl = d3.timeFormat("%a %d %b %Y");
  let k = 0;
  weeks.forEach((wk, r) => d3.range(5).forEach(c => {
    const t = d3.timeDay.offset(wk, c); if (t < days[0].t || t > last) return;
    const x0 = c * (cw + gap), y0 = top + r * (ch + gap), x = byDay.get(iso(t)), g = s.append("g").attr("transform", `translate(${x0},${y0})`);
    g.append("rect").attr("width", cw).attr("height", ch).attr("rx", 6).attr("fill", "transparent").attr("stroke", C.line).attr("stroke-dasharray", x ? null : "3 3");
    g.append("text").attr("class", "lbl").attr("x", 6).attr("y", 14).style("font-size", "10.5px").text(dayLbl(t));
    if (!x) { g.append("text").attr("class", "lbl").attr("x", 6).attr("y", ch - 10).style("font-size", "10.5px").text("no file"); return; }
    const sum = d3.sum(x.v);
    g.append("text").attr("class", "val").attr("x", 6).attr("y", Math.min(34, ch - 16)).text(fmt(sum));
    const bw = (cw - 12) * sum / max, sy = ch - 11; let acc = 0;
    keys.forEach((kk, i) => { const v = x.v[i] || 0; if (!v) return; const segW = (cw - 12) * v / max, sx = 6 + acc; acc += segW;
      g.append("rect").attr("x", 6).attr("y", sy).attr("height", 6).attr("width", 0).attr("fill", col(kk))
        .transition().duration(T * 0.7).delay(Math.min(T * 0.3, k * 25)).attr("x", sx).attr("width", Math.max(1, segW - 0.5)); });
    if (bw === 0) g.append("rect").attr("x", 6).attr("y", sy + 2).attr("width", cw - 12).attr("height", 1).attr("fill", C.line);
    k++;
    const detail = keys.map((kk, i) => [kk.label, x.v[i] || 0]).filter(p => p[1] > 0).sort((a, b) => b[1] - a[1]).map(p => `${p[0]} ${fmt(p[1])}`).join("<br>");
    g.append("rect").attr("width", cw).attr("height", ch).attr("fill", "transparent")
      .on("click", e => showTip(`<b>${longLbl(t)}</b> · ${fmt(sum)}${noun ? " " + noun : ""}${detail ? "<br>" + detail : ""}`, e.pageX, e.pageY));
  }));
};
