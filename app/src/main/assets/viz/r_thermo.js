// thermo — thermometers on one 0–max scale: each tube is filled to its value; an optional tick marks a second value on the same scale.
// data: { max?: 100, unit?: "%", mid?: 50 (dashed reference line), valueLabel (what the fill is), markLabel? (what the tick is), cols?: 6,
//         items: [{ label, name? (full name for the tap tip), value, mark?, tone?: "up" | "down" | "warn" (fill colour; blue otherwise), text? (printed instead of the value), note? }] }
R.thermo = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).filter(i => i && i.value != null && isFinite(+i.value));
  if (!items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to measure yet"); return; }
  const max = +d.max || 100, unit = d.unit == null ? "%" : d.unit, mid = d.mid != null && isFinite(+d.mid) ? +d.mid : null;
  const cols = Math.max(1, Math.min(items.length, d.cols || 6)), rows = Math.ceil(items.length / cols);
  const hasMark = items.some(i => i.mark != null && isFinite(+i.mark));
  const gut = 34, top = d.valueLabel || (hasMark && d.markLabel) ? 22 : 4, cw = (w - gut) / cols, rh = (h - top) / rows, tw = Math.min(14, cw * 0.3), bulb = tw * 0.72;
  const col = i => ({ up: C.green, down: C.red, warn: C.saffron })[i.tone] || C.blue;
  const f = v => (+(+v).toFixed(1)) + unit;

  // legend: what the fill and the tick stand for
  let lx = 2;
  if (d.valueLabel) { s.append("rect").attr("x", lx).attr("y", 3).attr("width", 7).attr("height", 10).attr("rx", 3).attr("fill", C.muted);
    const t = s.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", lx + 11).attr("y", 12).text(d.valueLabel); lx += 21 + t.node().getComputedTextLength(); }
  if (hasMark && d.markLabel) { s.append("line").attr("x1", lx).attr("x2", lx + 12).attr("y1", 8).attr("y2", 8).attr("stroke", C.text).attr("stroke-width", 2);
    s.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", lx + 16).attr("y", 12).text(d.markLabel); }

  const probe = s.append("text").attr("class", "lbl").style("font-size", "10.5px");
  const fit = t => { probe.text(t); let k = t.length; while (k > 2 && probe.node().getComputedTextLength() > cw - 2) probe.text(t.slice(0, --k) + "…"); return probe.text(); };
  const names = items.map(i => fit(String(i.label == null ? "" : i.label))); probe.remove();

  for (let r = 0; r < rows; r++) {
    const yT = top + r * rh + (rows > 1 ? 30 : 20), yB = top + (r + 1) * rh - 2 * bulb - 18, y = d3.scaleLinear().domain([0, max]).range([yB, yT]).clamp(true);
    [[max, f(max)], [0, "0"]].concat(mid == null ? [] : [[mid, f(mid)]]).forEach(([v, t]) => {
      s.append("line").attr("x1", gut - 2).attr("x2", w).attr("y1", y(v)).attr("y2", y(v)).attr("stroke", v === mid ? C.muted : C.line).attr("stroke-opacity", v === mid ? .8 : .7).attr("stroke-dasharray", v === mid ? "4 3" : "2 3");
      s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", gut - 6).attr("y", y(v) + 3.5).attr("text-anchor", "end").text(t); });
    items.slice(r * cols, (r + 1) * cols).forEach((it, k) => {
      const idx = r * cols + k, cx = gut + (k + .5) * cw, c = col(it), v = Math.max(0, Math.min(max, +it.value)), g = s.append("g");
      g.append("rect").attr("x", cx - tw / 2).attr("y", yT - tw / 2).attr("width", tw).attr("height", yB - yT + tw / 2 + bulb).attr("rx", tw / 2).attr("fill", C.line).attr("fill-opacity", .9);
      g.append("circle").attr("cx", cx).attr("cy", yB + bulb).attr("r", bulb + 2).attr("fill", C.line).attr("fill-opacity", .9);
      g.append("circle").attr("cx", cx).attr("cy", yB + bulb).attr("r", bulb).attr("fill", c);
      g.append("rect").attr("x", cx - tw / 2 + 2).attr("width", tw - 4).attr("rx", (tw - 4) / 2).attr("fill", c).attr("y", yB).attr("height", bulb)
        .transition().duration(450).delay(idx * 12).attr("y", y(v)).attr("height", yB - y(v) + bulb);
      if (it.mark != null && isFinite(+it.mark)) g.append("line").attr("x1", cx - tw / 2 - 5).attr("x2", cx + tw / 2 + 5).attr("y1", y(+it.mark)).attr("y2", y(+it.mark)).attr("stroke", C.text).attr("stroke-width", 2).attr("stroke-linecap", "round");
      g.append("text").attr("class", "tag").attr("fill", c).attr("x", cx).attr("y", yT - tw / 2 - 5).attr("text-anchor", "middle").style("pointer-events", "none").text(it.text || f(it.value));
      g.append("text").attr("class", "lbl").style("font-size", "10.5px").attr("x", cx).attr("y", yB + 2 * bulb + 15).attr("text-anchor", "middle").style("pointer-events", "none").text(names[idx]);
      g.append("rect").attr("x", cx - cw / 2).attr("y", top + r * rh).attr("width", cw).attr("height", rh).attr("fill", "transparent").on("click", e => {
        let html = `<b>${it.name || it.label}</b><br>${d.valueLabel || "Value"} <b>${it.text || f(it.value)}</b>`;
        if (it.mark != null && isFinite(+it.mark)) html += `<br>${d.markLabel || "Mark"} ${f(it.mark)}`;
        if (it.note) html += `<br>${it.note}`;
        showTip(html, Math.max(0, Math.min(e.pageX - 60, w - 210)), e.pageY);
      });
    });
  }
};
