// stairs — a level that moves in steps, one tread per period, each riser labelled with the % change from the period before — data:
// { unit: "₹" (printed before values) | "%" | "", digits?: 2, yLabel, xLabel, extraLabel?: "Special (one-off)", partialLabel?: "so far",
//   items: [{ label: "FY24", value: 35.5, extra?: 8 (a one-off on top of the level, drawn as a saffron cap), partial?: true (period still running: dashed, no % label), note? }] }
// Green risers are increases, red ones cuts. The first and the latest full tread print their value; tap any period for its exact figures.
R.stairs = function (d, h) {
  const s = svg(h), w = W(), items = (d.items || []).filter(i => i && isFinite(+i.value)).map(i => ({ ...i, label: String(i.label), value: +i.value, extra: isFinite(+i.extra) && +i.extra > 0 ? +i.extra : 0 }));
  if (items.length < 2) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough periods to draw steps"); return; }
  const unit = d.unit || "", dg = d.digits == null ? 2 : d.digits, money = unit === "₹";
  const num = v => Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: dg }), fmt = v => (v < 0 ? "−" : "") + (money ? "₹" : "") + num(v) + (money ? "" : unit);
  const top = M.t + 30, bot = h - M.b;
  const x = d3.scaleBand().domain(items.map(i => i.label)).range([M.l, w - M.r]), bw = x.bandwidth();
  const y = d3.scaleLinear().domain([0, (d3.max(items, i => i.value + i.extra) || 1) * 1.12]).nice().range([bot, top]);
  const every = Math.max(1, Math.ceil(30 / bw)), n = items.length, tight = bw < 34;
  axes(s, x, y, h, { yFmt: v => (money ? "₹" : "") + v + (money ? "" : unit), yLabel: d.yLabel || "Level", xLabel: d.xLabel || "Period",
    xValues: items.map(i => i.label).filter((l, k) => (n - 1 - k) % every === 0), xFmt: l => tight && /^FY\d\d$/.test(l) ? "’" + l.slice(2) : l });
  const chg = k => k > 0 && items[k - 1].value > 0 && !items[k].partial ? (items[k].value / items[k - 1].value - 1) * 100 : null;
  const pc = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 0 : 1) + "%";
  // the filled area under the steps, then each tread and riser
  const area = d3.area().x(p => p[0]).y0(bot).y1(p => p[1]).curve(d3.curveStepAfter);
  const pts = items.map(i => [x(i.label), y(i.value)]).concat([[x(items[n - 1].label) + bw, y(items[n - 1].value)]]);
  s.append("path").attr("d", area(pts)).attr("fill", C.blue).attr("fill-opacity", 0).transition().duration(T).attr("fill-opacity", .14);
  const g = s.selectAll("g.st").data(items).join("g").attr("class", "st").attr("transform", i => `translate(${x(i.label)},0)`).style("opacity", 0);
  g.transition().duration(300).delay((i, k) => k * Math.min(70, T / n)).style("opacity", 1);
  g.filter(i => i.extra > 0).append("rect").attr("x", 2).attr("width", Math.max(2, bw - 4)).attr("y", i => y(i.value + i.extra)).attr("height", i => Math.max(1, y(i.value) - y(i.value + i.extra))).attr("rx", 2).attr("fill", C.saffron).attr("fill-opacity", .55);
  g.filter((i, k) => k > 0).append("line").attr("x1", 0).attr("x2", 0).attr("y1", (i, k) => y(items[items.indexOf(i) - 1].value)).attr("y2", i => y(i.value))
    .attr("stroke", i => { const k = items.indexOf(i), a = items[k - 1].value; return i.partial ? C.muted : i.value > a ? C.green : i.value < a ? C.red : C.muted; }).attr("stroke-width", 2.4).attr("stroke-dasharray", i => i.partial ? "3 3" : null);
  g.append("line").attr("x1", 0).attr("x2", bw).attr("y1", i => y(i.value)).attr("y2", i => y(i.value)).attr("stroke", i => i.partial ? C.muted : C.blue).attr("stroke-width", 2.4).attr("stroke-dasharray", i => i.partial ? "3 3" : null).attr("stroke-linecap", "round");
  const lastFull = items.map(i => !i.partial).lastIndexOf(true), small = bw < 30;
  g.append("text").attr("x", bw / 2).attr("text-anchor", "middle").style("font-size", small ? "8.5px" : "10px").style("font-weight", 700).style("pointer-events", "none")
    .attr("y", i => y(i.value + i.extra) - 5).attr("fill", i => { const c = chg(items.indexOf(i)); return c == null ? C.muted : c > 0 ? C.green : c < 0 ? C.red : C.muted; })
    .text(i => { const k = items.indexOf(i), c = chg(k); return i.partial ? (d.partialLabel || "so far") : c == null ? "" : pc(c); });
  g.filter((i, k) => k === 0 || k === lastFull).append("text").attr("class", "val").style("font-size", "10.5px").style("pointer-events", "none")
    .attr("x", (i, k) => items.indexOf(i) === 0 ? 2 : bw - 2).attr("text-anchor", i => items.indexOf(i) === 0 ? "start" : "end").attr("y", i => y(i.value) + 13).text(i => fmt(i.value));
  g.append("rect").attr("width", bw).attr("y", top - 12).attr("height", bot - top + 12).attr("fill", "transparent")
    .on("click", (e, i) => { const c = chg(items.indexOf(i));
      showTip(`<b>${i.label}</b>${i.partial ? " (" + (d.partialLabel || "so far") + ")" : ""} · ${fmt(i.value)}${c == null ? "" : " · " + pc(c)}${i.extra ? `<br>+ ${fmt(i.extra)} ${d.extraLabel || "extra"}` : ""}${i.note ? "<br>" + i.note : ""}`,
        Math.max(4, Math.min(e.pageX - 60, w - 220)), Math.max(48, e.pageY)); });
  const key = [["Up", C.green, false], ["Down", C.red, false]];
  if (d.extraLabel && items.some(i => i.extra)) key.push([d.extraLabel, C.saffron, false]);
  legend(s, key, M.t + 8);
};
