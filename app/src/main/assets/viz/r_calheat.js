// calendar heat map: one cell per day, coloured by how much happened — data: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", unit: "filings", color?: "blue",
//   days: [{ date: "YYYY-MM-DD", value: number, note?: text for the tap tip }] }   (a day that is not listed counts as 0)
// Up to eight weeks draw as a wall calendar (a row per week, every day printing its date and its number); longer windows draw a
// row per month with the day of the month across. The scale under the grid runs from zero to the busiest day.
R.calheat = function (d, h) {
  const s = svg(h), w = W(), parse = d3.timeParse("%Y-%m-%d"), iso = d3.timeFormat("%Y-%m-%d"), from = parse(d.from), to = parse(d.to);
  const by = new Map((d.days || []).filter(x => parse(x.date) && isFinite(+x.value)).map(x => [x.date, { value: +x.value, note: x.note }]));
  if (!from || !to || to < from || !by.size) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No dated filings in this window"); return; }
  const unit = d.unit || "", hue = C[d.color] || C.blue, max = d3.max([...by.values()], v => v.value) || 1;
  const days = d3.timeDay.range(from, d3.timeDay.offset(to, 1)).map(t => ({ t, ...(by.get(iso(t)) || { value: 0 }) }));
  const monday = d3.timeMonday.floor(from), month0 = d3.timeMonth.floor(from), wall = d3.timeMonday.count(monday, to) < 8;
  const rows = wall ? d3.timeMonday.count(monday, to) + 1 : d3.timeMonth.count(month0, to) + 1, cols = wall ? 7 : 31;
  const row = t => wall ? d3.timeMonday.count(monday, t) : d3.timeMonth.count(month0, t), colOf = t => wall ? (t.getDay() + 6) % 7 : t.getDate() - 1;
  const top = 34, bot = 28, L = 46, cw = (w - L - 4) / cols, ch = Math.min(wall ? 40 : 22, (h - top - bot) / rows), strength = c => c.value / max;
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(wall ? "Week of ↓" : "Month ↓");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", 9).attr("text-anchor", "end").text(wall ? "Weekday →" : "Day of the month →");
  (wall ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((n, k) => [k, n]) : [1, 5, 10, 15, 20, 25, 30].map(n => [n - 1, n])).forEach(([k, n]) =>
    s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", L + (k + .5) * cw).attr("y", top - 7).attr("text-anchor", "middle").text(n));
  d3.range(rows).forEach(k => s.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", 2).attr("y", top + (k + .5) * ch + 3.5)
    .text(wall ? d3.timeFormat("%d %b")(d3.timeDay.offset(monday, k * 7)) : d3.timeFormat("%b %y")(d3.timeMonth.offset(month0, k))));
  const tap = (e, c) => { e.stopPropagation(); const n = c.note ? String(c.note) : "";
    showTip(`${d3.timeFormat("%a %d %b %Y")(c.t)} · <b>${c.value} ${unit}</b>${n ? "<br>" + (n.length > 46 ? n.slice(0, 45) + "…" : n) : ""}`, Math.max(4, Math.min(e.pageX - 60, w - 300)), e.pageY); };
  const g = s.selectAll("g.d").data(days).join("g").attr("class", "d").attr("transform", c => `translate(${L + colOf(c.t) * cw},${top + row(c.t) * ch})`).attr("opacity", 0).on("click", tap);
  g.append("rect").attr("width", Math.max(2, cw - (wall ? 3 : 1.5))).attr("height", Math.max(2, ch - (wall ? 3 : 2))).attr("rx", wall ? 5 : 2)
    .attr("fill", c => c.value > 0 ? hue : C.muted).attr("fill-opacity", c => c.value > 0 ? .25 + .75 * strength(c) : .09);
  if (wall) {
    g.append("text").attr("class", "lbl").style("font-size", "9px").style("pointer-events", "none").attr("x", 5).attr("y", 12).style("fill", c => strength(c) > .55 ? "#fff" : null).text(c => c.t.getDate());
    g.filter(c => c.value > 0).append("text").attr("class", "val").style("font-size", ch < 28 ? "11px" : "13px").style("pointer-events", "none").attr("x", (cw - 3) / 2).attr("y", (ch - 3) / 2 + (ch < 28 ? 7 : 8)).attr("text-anchor", "middle")
      .style("fill", c => strength(c) > .55 ? "#fff" : C.text).text(c => c.value);
  }
  g.transition().duration(350).delay(c => row(c.t) * 45 + colOf(c.t) * (wall ? 12 : 4)).attr("opacity", 1);
  // the colour scale, with its two ends and what the number counts
  const ly = top + rows * ch + 8, steps = [0, .25, .5, .75, 1];
  const name = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", 2).attr("y", ly + 9).text(`${unit} a day:  0`), lx = 2 + name.node().getComputedTextLength() + 5;
  steps.forEach((p, k) => s.append("rect").attr("x", lx + k * 14).attr("y", ly).attr("width", 11).attr("height", 10).attr("rx", 2).attr("fill", k ? hue : C.muted).attr("fill-opacity", k ? .25 + .75 * p : .09));
  s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", lx + steps.length * 14 + 3).attr("y", ly + 9).text(max);
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", ly + 9).attr("text-anchor", "end").text(`${days.filter(c => c.value > 0).length} of ${days.length} days`);
};
