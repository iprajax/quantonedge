// swim lanes over time: one lane per category, one dot per dated event — data: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", yLabel, xLabel,
//   unit?: "₹ Cr" (what `size` is; dots then scale with it and a ring marks "no size stated"), tickers?: false (labels are not stock symbols),
//   legend?: [[text, "green" | "red" | …]], lanes: [{ label, color?: "blue" | "violet" | … }],
//   items: [{ lane: index, date: "YYYY-MM-DD" | "YYYY-MM-DDTHH:MM", label, size?: number, tone?: "up" | "down", note?: text for the tap tip }] }
// Events that fall together stack inside their lane; the largest (with no sizes, the latest) few that have room are named, and the count of each lane is on the right.
R.swimlane = function (d, h) {
  const s = svg(h), w = W(), lanes = d.lanes || [], day = d3.timeParse("%Y-%m-%d"), minute = d3.timeParse("%Y-%m-%dT%H:%M");
  const items = (d.items || []).map(i => ({ ...i, t: minute(i.date) || day(i.date), size: i.size == null || !isFinite(+i.size) ? null : +i.size })).filter(i => i.t && lanes[i.lane]);
  if (!lanes.length || !items.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing filed in this window"); return; }
  const palette = ["blue", "violet", "green", "saffron", "pink", "red", "muted"], laneCol = k => C[lanes[k].color] || C[palette[k % palette.length]];
  const col = i => i.tone === "up" ? C.green : i.tone === "down" ? C.red : laneCol(i.lane);
  const probe = s.append("text").attr("class", "lbl").style("font-size", "11px"); let L = 0;
  lanes.forEach(l => { probe.text(l.label); L = Math.max(L, probe.node().getComputedTextLength()); }); probe.remove();
  L = Math.min(L, w * 0.3) + 8;
  const top = 20, bot = 38, Rg = 26, bh = (h - top - bot) / lanes.length;
  const t0 = day(d.from) || d3.min(items, i => i.t), t1 = d3.timeDay.offset(day(d.to) || d3.max(items, i => i.t), 1), span = (t1 - t0) / 864e5;
  const x = d3.scaleTime().domain([t0, t1]).range([L + 8, w - Rg - 8]);
  const sized = items.some(i => i.size != null), rMax = Math.max(4, Math.min(11, bh / 2 - 3));
  const rad = sized ? d3.scaleSqrt().domain([0, d3.max(items, i => i.size || 0) || 1]).range([3, rMax]) : null;
  items.forEach(i => { i.r = sized ? (i.size == null ? 3 : rad(i.size)) : Math.min(4.5, rMax); i.x = x(i.t); });

  // axes: time along the bottom, one named lane per row with its count
  const fmt = span > 120 ? d3.timeFormat("%b '%y") : d3.timeFormat("%d %b");
  // the scale ends at the midnight after `to`: that tick would name a day with no data, and ticks closer than a label is wide are thinned
  let tv = x.ticks(span <= 4 ? d3.timeDay.every(1) : 5).filter(t => +t < +t1);
  while (tv.length > 2 && x(tv[1]) - x(tv[0]) < (span > 120 ? 46 : 40)) tv = tv.filter((_, k) => (tv.length - 1 - k) % 2 === 0);
  const gx = s.append("g").attr("transform", `translate(0,${h - bot})`).call(d3.axisBottom(x).tickValues(tv).tickFormat(fmt).tickSize(-(h - top - bot)));
  gx.select(".domain").remove(); gx.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .55).attr("stroke-dasharray", "2 3"); gx.selectAll("text").attr("class", "lbl").style("font-size", "10.5px").attr("dy", 10);
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 9).text(d.yLabel || "Kind");
  s.append("text").attr("class", "axl").attr("x", w - 2).attr("y", h - 4).attr("text-anchor", "end").text(d.xLabel || "Date");
  let rx = w - 2;
  const key = (d.legend || []).map(([k, c]) => [k, C[c] || C.blue, false]).concat(sized ? [[`size = ${d.unit || "value"}`, C.muted, false], ["none stated", C.muted, true]] : []);
  key.slice().reverse().forEach(([k, c, ring]) => { const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", rx).attr("y", 9).attr("text-anchor", "end").text(k);
    rx -= t.node().getComputedTextLength() + 9; s.append("circle").attr("cx", rx + 3).attr("cy", 5.5).attr("r", 3.5).attr("fill", ring ? "none" : c).attr("stroke", c).attr("stroke-width", 1.2); rx -= 12; });
  lanes.forEach((l, k) => { const y = top + k * bh;
    s.append("rect").attr("x", 0).attr("y", y).attr("width", w).attr("height", bh).attr("fill", C.text).attr("opacity", k % 2 ? 0 : .035);
    const t = s.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", 2).attr("y", y + bh / 2 + 4).style("pointer-events", "none").text(l.label);
    let n = l.label.length; while (n > 3 && t.node().getComputedTextLength() > L - 6) t.text(l.label.slice(0, --n) + "…");
    s.append("text").attr("class", "val").style("font-size", "11px").attr("x", w - 2).attr("y", y + bh / 2 + 4).attr("text-anchor", "end").style("pointer-events", "none").text(items.filter(i => i.lane === k).length); });

  // place the big dots first, then fit the rest around them inside the lane
  const placed = lanes.map(() => []);
  items.slice().sort((a, b) => b.r - a.r || a.t - b.t).forEach(i => { const cy = top + i.lane * bh + bh / 2, room = bh / 2 - i.r - 1, step = 3; i.y = cy; i.over = true;
    for (let n = 0; n * step <= Math.max(0, room); n++) { const tries = n ? [cy - n * step, cy + n * step] : [cy];
      const y = tries.find(yy => placed[i.lane].every(p => (p.x - i.x) ** 2 + (p.y - yy) ** 2 >= (p.r + i.r + 1) ** 2));
      if (y != null) { i.y = y; i.over = false; break; } }
    placed[i.lane].push(i); });
  const when = span > 120 ? d3.timeFormat("%d %b %Y") : d3.timeFormat("%a %d %b"), cut = (t, n) => t.length > n ? t.slice(0, n - 1) + "…" : t;
  const value = i => i.size == null ? "" : ` · <b>${(d.unit || "").indexOf("₹") >= 0 ? "₹" : ""}${i.size >= 100 ? Math.round(i.size).toLocaleString("en-IN") : +i.size.toFixed(2)} ${(d.unit || "").replace("₹", "").trim()}</b>`;
  s.selectAll("circle.e").data(items.slice().sort((a, b) => b.r - a.r)).join("circle").attr("class", "e").attr("cx", i => i.x).attr("cy", i => i.y).attr("r", 0)
    .attr("fill", i => sized && i.size == null ? "none" : col(i)).attr("fill-opacity", i => i.over ? .45 : .85).attr("stroke", col).attr("stroke-width", i => sized && i.size == null ? 1.3 : 0)
    .style("pointer-events", "all")
    .on("click", (e, i) => { e.stopPropagation(); showTip(`<b>${i.label}</b> · ${when(i.t)}${value(i)}<br>${lanes[i.lane].label}${i.note ? " · " + cut(String(i.note), 44) : ""}`, Math.max(4, Math.min(e.pageX - 60, w - 300)), e.pageY); })
    .transition().duration(T).delay(i => (i.x - L) / (w - L) * 300).attr("r", i => i.r);

  // name the few that matter most, once per lane: beside its dot and never on another name; clear of every dot, or for a sized event at least of all but the smallest
  const boxes = [], named = new Set(), halo = document.body.classList.contains("light") ? "rgba(255,255,255,.9)" : "rgba(17,21,30,.9)", lab = s.append("g");
  items.slice().sort((a, b) => sized ? (b.size || 0) - (a.size || 0) || b.t - a.t : b.t - a.t).forEach(i => { if (boxes.length >= 8 || !i.label || named.has(i.lane + "|" + i.label)) return;
    const tw = String(i.label).length * 6.1 + 2, by = i.y - 6;
    const free = (bx, over) => bx >= L && bx + tw <= w - Rg && !boxes.some(b => bx < b.x + b.w + 2 && bx + tw + 2 > b.x && by < b.y + 12 && by + 12 > b.y)
      && !placed[i.lane].some(p => p !== i && p.r > over && p.x + p.r > bx && p.x - p.r < bx + tw && Math.abs(p.y - i.y) < p.r + 5);
    const toRight = i.x + i.r + 3, toLeft = i.x - i.r - 3 - tw, bx = [[toRight, 0], [toLeft, 0], [toRight, 3.5], [toLeft, 3.5]].slice(0, i.size == null ? 2 : 4).filter(([at, over]) => free(at, over)).map(([at]) => at)[0];
    if (bx == null) return;
    named.add(i.lane + "|" + i.label);
    const right = bx === toRight;
    boxes.push({ x: bx, y: by, w: tw });
    lab.append("text").attr("class", "lbl").style("font-size", "10px").style("font-weight", 600).style("fill", C.text).style("paint-order", "stroke").attr("stroke", halo).attr("stroke-width", 3).attr("stroke-linejoin", "round")
      .attr("x", right ? bx : bx + tw).attr("y", i.y + 3.5).attr("text-anchor", right ? "start" : "end")
      .style("pointer-events", d.tickers === false ? "none" : null).text(i.label).attr("opacity", 0).transition().duration(300).delay(T).attr("opacity", 1); });
};
