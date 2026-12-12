// monthgrid — a calendar, one row per week (Mon–Sun, weekends narrow): each day is shaded by how many events fall on it — data:
// { from: "2026-11-09", to: "2027-01-16", today: "2026-12-12", unit: "ex-dates", markLabel?: "Board to decide",
//   days: [{ d: "2026-11-13", n: 23 (count → shade; 0 is allowed), top?: "HINDUNILVR" (the one name printed in the cell),
//            mark?: true (dashed outline: something still to be decided that day), lines?: ["HINDUNILVR ₹19 · 0.8%", …] (tap text, up to 6 short lines) }] }
// The first day of each month is labelled with the month; today is ringed; tap a day to read what falls on it.
R.monthgrid = function (d, h) {
  const s = svg(h), w = W(), parse = d3.timeParse("%Y-%m-%d"), iso = d3.timeFormat("%Y-%m-%d"), cut = v => String(v || "").slice(0, 10);
  const from = parse(cut(d.from)), to = parse(cut(d.to)), today = cut(d.today), unit = d.unit || "events";
  const days = (d.days || []).filter(x => x && parse(cut(x.d))).map(x => ({ ...x, d: cut(x.d), n: isFinite(+x.n) ? Math.max(0, +x.n) : 0 }));
  if (!from || !to || to < from || !days.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing on the calendar"); return; }
  const by = new Map(days.map(x => [x.d, x])), start = d3.timeMonday.floor(from), weeks = Math.min(16, d3.timeMonday.count(start, to) + 1);
  const top = 18, bottom = 20, cw = (w - 2) / 6.1, widths = [cw, cw, cw, cw, cw, cw * 0.55, cw * 0.55], xs = widths.map((v, i) => 1 + d3.sum(widths.slice(0, i)));
  const rh = Math.min(32, (h - top - bottom) / weeks), max = d3.max(days, x => x.n) || 1, shade = d3.scaleSqrt().domain([0, max]).range([0.16, 0.88]);
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((k, i) => s.append("text").attr("class", "axl").attr("x", xs[i] + widths[i] / 2).attr("y", 11).attr("text-anchor", "middle").text(k));
  const cells = [];
  for (let r = 0; r < weeks; r++) for (let c = 0; c < 7; c++) {
    const t = d3.timeDay.offset(start, r * 7 + c), key = iso(t), inside = t >= from && t <= to;
    cells.push({ t, key, r, c, inside, v: inside ? by.get(key) : null, first: inside && (t.getDate() === 1 || +t === +from) });
  }
  const dark = x => x.v && x.v.n > 0 && shade(x.v.n) > 0.5, ink = x => dark(x) ? "#fff" : C.text;
  const nice = d3.timeFormat("%a %d %b"), mon = d3.timeFormat("%b");
  const tap = (e, x) => { if (!x.v && x.key !== today) return hideTip();
    const lines = ((x.v && x.v.lines) || []).slice(0, 6), n = x.v ? x.v.n : 0;
    showTip(`<b>${nice(x.t)}</b>${x.key === today ? " · today" : ""}${n ? ` · ${n} ${unit}` : ""}${lines.map(l => "<br>" + l).join("")}`, Math.max(4, Math.min(e.pageX - 60, w - 214)), Math.max(48, e.pageY)); };
  const g = s.selectAll("g.c").data(cells.filter(x => x.inside)).join("g").attr("class", "c").attr("transform", x => `translate(${xs[x.c]},${top + x.r * rh})`).style("opacity", 0);
  g.transition().duration(Math.min(T, 500)).delay(x => x.r * 30).style("opacity", 1);
  g.append("rect").attr("x", 1).attr("y", 1).attr("rx", 4).attr("width", x => widths[x.c] - 2).attr("height", rh - 2)
    .attr("fill", x => x.v && x.v.n > 0 ? C.blue : C.line).attr("fill-opacity", x => x.v && x.v.n > 0 ? shade(x.v.n) : 0.4)
    .attr("stroke", x => x.key === today ? C.text : x.v && x.v.mark ? C.saffron : "none").attr("stroke-width", x => x.key === today ? 1.8 : 1.5)
    .attr("stroke-dasharray", x => x.key !== today && x.v && x.v.mark ? "3 2" : null).on("click", tap);
  g.filter(x => x.v && x.v.n > 1).append("text").attr("class", "n").attr("x", x => widths[x.c] - 5).attr("y", 11).attr("text-anchor", "end").style("font-size", "9.5px").style("font-weight", 700).style("pointer-events", "none")
    .attr("fill", ink).text(x => x.v.n);
  // the day number (with the month on the first of each); squeezed when a count shares the line
  g.append("text").attr("x", 5).attr("y", 11).style("font-size", "9px").style("pointer-events", "none").style("font-weight", x => x.first ? 700 : 400)
    .attr("fill", x => x.first || dark(x) ? ink(x) : C.muted).text(x => x.first ? `${x.t.getDate()} ${mon(x.t)}` : x.t.getDate())
    .each(function (x) { const n = this.parentNode.querySelector("text.n"), room = widths[x.c] - 13 - (n ? n.getComputedTextLength() : 0);
      if (this.getComputedTextLength() > room) d3.select(this).attr("textLength", Math.max(8, room)).attr("lengthAdjust", "spacingAndGlyphs"); });
  if (rh >= 22) g.filter(x => x.v && x.v.top).append("text").attr("x", 4).attr("y", rh - 6).style("font-size", "9px").style("font-weight", 600).style("pointer-events", "none")
    .attr("fill", x => x.v.n > 0 ? ink(x) : C.saffron).text(x => String(x.v.top))
    .each(function (x) { const t = String(x.v.top); let k = t.length; while (k > 2 && this.getComputedTextLength() > widths[x.c] - 7) this.textContent = t.slice(0, --k) + "…"; });
  // legend: the shade scale, the pending outline and the today ring
  const ly = h - 6; let lx = 2;
  const word = (t, x) => { const el = s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", x).attr("y", ly).text(t); return x + el.node().getComputedTextLength(); };
  [0.25, 0.5, 0.75, 1].forEach(k => { s.append("rect").attr("x", lx).attr("y", ly - 9).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", C.blue).attr("fill-opacity", shade(max * k)); lx += 11; });
  lx = word(`more ${unit}`, lx + 3) + 9;
  if (d.markLabel && days.some(x => x.mark)) { s.append("rect").attr("x", lx).attr("y", ly - 9).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", "none").attr("stroke", C.saffron).attr("stroke-width", 1.5).attr("stroke-dasharray", "3 2");
    lx = word(d.markLabel, lx + 14) + 9; }
  if (today && lx < w - 44) { s.append("rect").attr("x", lx).attr("y", ly - 9).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", "none").attr("stroke", C.text).attr("stroke-width", 1.8); word("Today", lx + 14); }
};
