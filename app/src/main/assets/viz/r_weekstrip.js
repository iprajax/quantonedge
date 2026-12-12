// weekstrip — a calendar of weeks (rows) by weekday (Mon–Sun columns) with a count in every day that has one — data:
// { from: "2026-12-07", to: "2027-01-03", today?: "2026-12-12", unit?: "meetings", dimPast?: true,
//   kinds: [{ key: "results", label: "Results", color: "blue" }],
//   days: [{ date: "2026-12-14", counts: { results: 3, dividend: 1 }, names?: "INFY, TCS +2" }] }
// A cell is shaded by its day's total (darker = more) in the colour of its biggest kind; when there is room a strip under the
// number shows the split between kinds. Today is outlined. Tap a day for the split and the names.
R.weekstrip = function (d, h) {
  const s = svg(h), w = W(), DAY = 864e5;
  const utc = t => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t || ""); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
  const kinds = (d.kinds || []).map((k, i) => ({ key: k.key, label: k.label || k.key, col: k.color === "muted" ? C.dim : C[k.color] || [C.blue, C.green, C.saffron, C.violet, C.pink][i % 5] }));
  const days = new Map();
  (d.days || []).forEach(x => { const t = utc(x.date); if (isNaN(t)) return;
    const parts = kinds.map(k => ({ k, n: Math.max(0, +((x.counts || {})[k.key]) || 0) })).filter(p => p.n > 0);
    if (parts.length) days.set(t, { parts, total: d3.sum(parts, p => p.n), names: x.names }); });
  const from = utc(d.from), to = utc(d.to), today = utc(d.today);
  if (isNaN(from) || isNaN(to) || to < from || !days.size) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing on the calendar"); return; }
  const monday = t => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const start = monday(from), weeks = Math.round((monday(to) - start) / (7 * DAY)) + 1;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const unit = d.unit || "";

  // legend with the total of each kind over the days shown
  let lx = 2, ly = 10;
  kinds.forEach(k => { const tot = d3.sum(Array.from(days.entries()).filter(e => e[0] >= from && e[0] <= to), e => d3.sum(e[1].parts.filter(p => p.k === k), p => p.n)); if (!tot) return;
    const g = s.append("g").style("pointer-events", "none"), t = g.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", 14).attr("y", 4).text(k.label + " ");
    t.append("tspan").style("font-weight", 700).style("fill", C.text).text(tot);
    const tw = 14 + t.node().getComputedTextLength() + 12; if (lx + tw > w && lx > 2) { lx = 2; ly += 15; }
    g.attr("transform", `translate(${lx},${ly})`); g.append("rect").attr("y", -5).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", k.col); lx += tw; });

  const L = 42, top = ly + 28, gap = 3, cw = (w - L - gap * 6) / 7, ch = Math.min(46, (h - top - 4 - gap * (weeks - 1)) / weeks);
  WD.forEach((n, i) => s.append("text").attr("class", "lbl").style("font-size", "10.5px").style("pointer-events", "none").style("fill", i > 4 ? C.dim : C.muted)
    .attr("x", L + i * (cw + gap) + cw / 2).attr("y", top - 7).attr("text-anchor", "middle").text(n));
  const max = d3.max(Array.from(days.values()), v => v.total), op = d3.scaleSqrt().domain([0, max]).range([.16, .92]);
  const roomy = ch >= 30, light = document.body.classList.contains("light");
  for (let wk = 0; wk < weeks; wk++) {
    const y = top + wk * (ch + gap), w0 = start + wk * 7 * DAY, dt = new Date(w0);
    s.append("text").attr("class", "lbl").style("font-size", "10.5px").style("pointer-events", "none").attr("x", L - 6).attr("y", y + ch / 2 + 4).attr("text-anchor", "end")
      .text(dt.getUTCDate() + " " + MON[dt.getUTCMonth()]);
    for (let i = 0; i < 7; i++) {
      const t = w0 + i * DAY; if (t < from || t > to) continue;
      const x = L + i * (cw + gap), v = days.get(t), past = d.dimPast && !isNaN(today) && t < today, fade = past ? .5 : 1, lead = v && v.parts.reduce((a, b) => b.n > a.n ? b : a);
      const cell = s.append("rect").attr("x", x).attr("y", y).attr("width", cw).attr("height", ch).attr("rx", Math.min(5, ch / 4))
        .attr("fill", v ? lead.k.col : C.line).attr("fill-opacity", 0).attr("stroke", t === today ? C.text : "none").attr("stroke-width", 1.5);
      cell.transition().duration(T / 2).delay(wk * 40 + i * 15).attr("fill-opacity", v ? op(v.total) * fade : (i > 4 ? .1 : .22));
      const dark = v && op(v.total) * fade > .5;
      if (roomy) s.append("text").style("font-size", "9px").style("pointer-events", "none").style("fill", dark ? "#FFFFFF" : C.muted).attr("opacity", dark ? .85 : .9).attr("x", x + 4).attr("y", y + 10).text(new Date(t).getUTCDate());
      if (!v) { cell.on("click", () => hideTip()); continue; }
      s.append("text").style("font-size", ch < 20 ? "10.5px" : "12.5px").style("font-weight", 700).style("pointer-events", "none").style("fill", dark ? "#FFFFFF" : C.text).attr("opacity", past ? .75 : 1)
        .attr("x", x + cw / 2).attr("y", y + ch / 2 + (roomy ? 5 : 4)).attr("text-anchor", "middle").text(v.total);
      if (roomy && kinds.length > 1) { let px = x + 4; const span = cw - 8;
        v.parts.forEach(p => { const pw = span * p.n / v.total;
          s.append("rect").attr("x", px).attr("y", y + ch - 7).attr("width", Math.max(1, pw - (v.parts.length > 1 ? 1 : 0))).attr("height", 3.5).attr("rx", 1.5).attr("fill", p.k.col).attr("opacity", fade)
            .attr("stroke", light ? "#FFFFFF" : "#11151E").attr("stroke-width", .6).style("pointer-events", "none"); px += pw; }); }
      cell.on("click", () => { const dd = new Date(t);
        showTip(`<b>${WD[i]} ${dd.getUTCDate()} ${MON[dd.getUTCMonth()]}</b> · ${v.total}${unit ? " " + unit : ""}` + v.parts.map(p => `<br><span style="color:${p.k.col}">■</span> ${p.k.label} <b>${p.n}</b>`).join("") +
          (v.names ? `<br><span style="opacity:.8">${v.names}</span>` : ""), Math.max(4, Math.min(x - 40, w - 215)), Math.min(y + ch + 4, h - 80)); });
    }
  }
};
