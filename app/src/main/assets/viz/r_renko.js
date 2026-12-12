// renko — one brick per fixed-size move in the close, time removed — data:
// { unit: "₹" | "", brick, reversal?, last?, yLabel, xLabel, bricks: [{ lo, hi, up: bool, t: "2026-11-20" (day the brick printed) }] }
// Green bricks rise, red bricks fall; the dashed line is the close that would print the next opposite brick.
R.renko = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "";
  const bs = (d.bricks || []).filter(b => isFinite(+b.lo) && isFinite(+b.hi)).map(b => ({ lo: +b.lo, hi: +b.hi, up: !!b.up, t: new Date(b.t) }));
  if (!bs.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("No bricks to draw"); return; }
  const num = v => (+v).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }), money = v => unit + num(v);
  const extra = [d.reversal, d.last].filter(v => isFinite(+v)).map(Number);
  const lo = d3.min(bs, b => b.lo), hi = d3.max(bs, b => b.hi), top = M.t + 16;
  const y = d3.scaleLinear().domain([Math.min(lo, ...extra), Math.max(hi, ...extra)]).nice(5).range([h - M.b, top]);
  const x = d3.scaleBand().domain(bs.map((b, i) => i)).range([M.l, w - M.r]).paddingInner(bs.length > 40 ? 0.08 : 0.15);
  const every = Math.ceil(bs.length / 4), fmt = d3.timeFormat("%d %b");
  axes(s, x, y, h, { yFmt: v => num(v), yLabel: d.yLabel || "Price", xLabel: d.xLabel || "Bricks",
    xValues: bs.map((b, i) => i).filter(i => i % every === 0), xFmt: i => fmt(bs[i].t) });
  const gb = s.append("g").style("opacity", 0.3);
  gb.selectAll("rect.bk").data(bs).join("rect").attr("class", "bk").attr("x", (b, i) => x(i)).attr("width", x.bandwidth()).attr("rx", 1)
    .attr("y", b => y(b.hi)).attr("height", b => Math.max(1, y(b.lo) - y(b.hi)))
    .attr("fill", b => b.up ? C.green : C.red).attr("fill-opacity", (b, i) => i === bs.length - 1 ? 1 : .78)
    .attr("stroke", (b, i) => i === bs.length - 1 ? C.text : "none").attr("stroke-width", 1)
    .on("click", (e, b) => showTip(`${b.up ? "Up" : "Down"} brick · ${money(b.lo)}–${money(b.hi)}<br>printed ${d3.timeFormat("%d %b %Y")(b.t)}`, Math.max(4, Math.min(e.pageX - 80, w - 190)), e.pageY));
  gb.transition().duration(T).style("opacity", 1);
  const lastB = bs[bs.length - 1], rc = lastB.up ? C.red : C.green;
  if (isFinite(+d.reversal)) s.append("line").attr("x1", M.l).attr("x2", w - M.r).attr("y1", y(+d.reversal)).attr("y2", y(+d.reversal)).attr("stroke", rc).attr("stroke-width", 1.2).attr("stroke-dasharray", "4 3").style("pointer-events", "none");
  legend(s, [[`Brick ${money(d.brick)}`, C.muted, false]].concat(isFinite(+d.reversal) ? [[`${lastB.up ? "Down brick below" : "Up brick above"} ${money(d.reversal)}`, rc, true]] : []), M.t);
  if (isFinite(+d.last)) s.append("circle").attr("cx", x(bs.length - 1) + x.bandwidth() / 2).attr("cy", y(+d.last)).attr("r", 3).attr("fill", C.text);
};
