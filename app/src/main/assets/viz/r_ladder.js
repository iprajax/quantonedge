// strike ladder: one rung per strike (highest on top), one side to the left and one to the right of the strike column — data:
// { left: "Puts", right: "Calls", unit: "contracts", mode?: "size" | "change", spot?, yLabel?: "Strike", xLabel?, added?: "added today", removed?: "closed today",
//   rows: [{ strike, left, right, dLeft?, dRight? }], tags?: [{ strike, side: "left" | "right", text }] }
// mode "size" (default): bar = the amount there now; with dLeft / dRight (today's change in it) the bright end of a bar is what was
//   added today and a dashed outline beyond the bar is what was removed today. Without them the bar is drawn plain.
// mode "change": left / right are today's change alone — a solid bar = added, a dashed outline = removed.
// The three biggest on each side print their size; tags put a short name inside a rung's bar ("Wall"), or beside its size when the bar is too short. Spot gets a rung of its own
// between the strikes either side of it, so its label never sits on a bar.
R.ladder = function (d, h) {
  const rows = (d.rows || []).map(r => ({ k: +r.strike, l: +r.left || 0, r: +r.right || 0, dl: r.dLeft == null ? null : +r.dLeft, dr: r.dRight == null ? null : +r.dRight }))
    .filter(r => isFinite(r.k)).sort((a, b) => b.k - a.k), s = svg(h), w = W();
  const change = d.mode === "change", ext = (v, dv) => change ? Math.abs(v) : Math.max(v, dv != null && dv < 0 ? v - dv : v);
  const hi = d3.max(rows, r => Math.max(ext(r.l, r.dl), ext(r.r, r.dr))) || 0;
  if (!rows.length || hi <= 0) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Nothing to show on the ladder"); return; }
  // animate to the final attributes; a plain timer sets them outright if animation frames never arrive (a throttled or headless WebView)
  const settle = [], anim = (sel, attrs, dur, delay) => { let t = sel.transition().duration(dur).delay(delay || 0); for (const k in attrs) t = t.attr(k, attrs[k]);
    settle.push(() => { sel.interrupt(); for (const k in attrs) sel.attr(k, attrs[k]); }); return sel; };
  setTimeout(() => settle.forEach(f => f()), 1800);
  const key = change || rows.some(r => r.dl != null || r.dr != null), spot = isFinite(+d.spot) && +d.spot > 0 ? +d.spot : null;
  const cL = C.saffron, cR = C.blue, top = 30, bot = key ? 50 : 36, mid = w / 2, gap = 27, pad = 6, room = 34, n = rows.length;
  const si = spot == null ? -1 : rows.filter(r => r.k > spot).length, rh = (h - top - bot) / (n + (si < 0 ? 0 : 1)), ry = i => top + (i + (si >= 0 && i >= si ? 1 : 0)) * rh;
  const num = v => { const a = Math.abs(v), f = (x, u) => x.toFixed(x < 10 && x % 1 ? 1 : 0).replace(/\.0$/, "") + u;
    return (v < 0 ? "−" : "") + (a >= 1e7 ? f(a / 1e7, "Cr") : a >= 1e5 ? f(a / 1e5, "L") : a >= 1e3 ? f(a / 1e3, "K") : f(a, "")); };
  const full = v => (v < 0 ? "−" : "") + (Math.abs(v) < 100 ? +Math.abs(v).toFixed(2) : Math.round(Math.abs(v))).toLocaleString("en-IN");
  const signed = v => (v > 0 ? "+" : "") + full(v), kf = v => (+v).toLocaleString("en-IN");
  const xr = d3.scaleLinear().domain([0, hi]).nice(3).range([mid + gap, w - pad - room]), xl = d3.scaleLinear().domain(xr.domain()).range([mid - gap, pad + room]);
  [xl, xr].forEach(x => { const g = s.append("g").attr("transform", `translate(0,${h - bot})`).call(d3.axisBottom(x).ticks(2).tickFormat(num).tickSize(-(h - top - bot)));
    g.select(".domain").remove(); g.selectAll("line").attr("stroke", C.line).attr("stroke-opacity", .5).attr("stroke-dasharray", "2 3"); g.selectAll("text").attr("class", "lbl").attr("dy", 8); });
  s.append("text").attr("class", "axl").attr("x", mid).attr("y", 9).attr("text-anchor", "middle").text(d.yLabel || "Strike");
  s.append("text").attr("class", "axl").attr("x", w - pad).attr("y", h - bot + 32).attr("text-anchor", "end").text(d.xLabel || ("Value" + (d.unit ? ` (${d.unit})` : "")));
  s.append("rect").attr("x", pad).attr("y", 14).attr("width", 10).attr("height", 8).attr("rx", 2).attr("fill", cL);
  s.append("text").attr("class", "lbl").attr("x", pad + 15).attr("y", 22).text(d.left || "Left");
  s.append("rect").attr("x", w - pad - 10).attr("y", 14).attr("width", 10).attr("height", 8).attr("rx", 2).attr("fill", cR);
  s.append("text").attr("class", "lbl").attr("x", w - pad - 15).attr("y", 22).attr("text-anchor", "end").text(d.right || "Right");
  // what solid and dashed mean, on a line of its own under the axis — only when the ladder carries a change
  if (key) { const ky = h - 11;
    s.append("rect").attr("x", pad).attr("y", ky).attr("width", 12).attr("height", 7).attr("rx", 1.5).attr("fill", C.muted);
    const t = s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", pad + 16).attr("y", h - 4).text(d.added || "added today");
    const nx = pad + 26 + t.node().getComputedTextLength();
    s.append("rect").attr("x", nx).attr("y", ky).attr("width", 12).attr("height", 7).attr("rx", 1.5).attr("fill", "none").attr("stroke", C.muted).attr("stroke-dasharray", "2 2");
    s.append("text").attr("class", "lbl").style("font-size", "10px").attr("x", nx + 16).attr("y", h - 4).text(d.removed || "closed today"); }
  const bh = Math.max(3, Math.min(14, rh - 3)), step = Math.max(1, Math.ceil(11 / rh)), by = (rh - bh) / 2;
  const g = s.selectAll("g.k").data(rows).join("g").attr("class", "k").attr("transform", (r, i) => `translate(0,${ry(i)})`);
  g.append("text").attr("class", "val").style("font-size", "10px").attr("x", mid).attr("y", rh / 2 + 3.5).attr("text-anchor", "middle").text((r, i) => i % step === 0 ? kf(r.k) : "");
  const span = (a, b) => ({ x: Math.min(a, b), width: Math.max(0, Math.abs(b - a)) });
  // one side of every rung: x0 is the edge of the strike column the bars grow from
  const side = (x, x0, col, val, dv) => g.each(function (r, i) {
    const me = d3.select(this), v = val(r), dvv = dv(r);
    const solid = (from, to, op) => { const q = span(x(from), x(to));
      anim(me.append("rect").attr("rx", 2).attr("y", by).attr("height", bh).attr("fill", col).attr("opacity", op).attr("x", x0).attr("width", 0), { x: q.x, width: q.width }, T, i * 16); };
    const late = (from, to, ghost) => { const q = span(x(from), x(to)); if (q.width < 1) return;
      const b = me.append("rect").attr("rx", 2).attr("y", by + (ghost ? .5 : 0)).attr("height", Math.max(1, bh - (ghost ? 1 : 0))).attr("x", q.x).attr("width", q.width).attr("fill", col);
      if (ghost) b.attr("fill-opacity", .1).attr("stroke", col).attr("stroke-width", 1).attr("stroke-dasharray", "2 2");
      anim(b.attr("opacity", 0), { opacity: 1 }, 300, T); };
    if (change) { if (v > 0) solid(0, v, .92); else if (v < 0) late(0, -v, true); }
    else if (dvv == null) solid(0, v, .88);
    else { solid(0, v, .4); if (dvv > 0) late(Math.max(0, v - dvv), v, false); else if (dvv < 0) late(v, v - dvv, true); }
  });
  side(xl, mid - gap, cL, r => r.l, r => r.dl); side(xr, mid + gap, cR, r => r.r, r => r.dr);
  const tags = d.tags || [], tagOf = (r, sd) => (tags.find(t => +t.strike === r.k && t.side === sd) || {}).text || "";
  const label = (sd, x, val, dv, sign) => {
    const big = rows.filter(r => val(r) !== 0).sort((a, b) => Math.abs(val(b)) - Math.abs(val(a))).slice(0, 3);
    rows.forEach((r, i) => { const tg = tagOf(r, sd); if (!tg && big.indexOf(r) < 0) return;
      const v = val(r), yy = ry(i) + rh / 2 + 3.5, show = sel => anim(sel.style("pointer-events", "none").attr("opacity", 0), { opacity: 1 }, 300, T);
      let inside = false;
      if (tg) { const t = s.append("text").attr("class", "tag").style("font-size", "9px").attr("fill", C.text).attr("x", x(0) + sign * 5).attr("y", yy - .5).attr("text-anchor", sign > 0 ? "start" : "end").text(tg.toUpperCase());
        inside = t.node().getComputedTextLength() + 10 <= Math.abs(x(Math.abs(v)) - x(0)); if (inside) show(t); else t.remove(); }
      const size = (change && v > 0 ? "+" : "") + num(v);
      show(s.append("text").attr("class", "val").style("font-size", "9.5px").attr("x", x(ext(v, dv(r))) + sign * 3).attr("y", yy).attr("text-anchor", sign > 0 ? "start" : "end")
        .text(!tg || inside ? size : sign > 0 ? `${size} · ${tg}` : `${tg} · ${size}`)); });
  };
  label("left", xl, r => r.l, r => r.dl, -1); label("right", xr, r => r.r, r => r.dr, 1);
  const part = (name, v, dv) => change ? `${name} ${signed(v)}` : `${name} ${full(v)}` + (dv == null || dv === 0 ? "" : ` (${signed(dv)} today)`);
  g.append("rect").attr("x", 0).attr("y", 0).attr("width", w).attr("height", rh).attr("fill", "transparent")
    .on("click", (e, r) => { const tg = tagOf(r, "left") || tagOf(r, "right");
      showTip(`<b>${kf(r.k)}</b>${tg ? " · " + tg : ""}<br>${part(d.left || "Left", r.l, r.dl)}<br>${part(d.right || "Right", r.r, r.dr)}`, Math.max(4, Math.min(e.pageX - 90, w - 215)), e.pageY - 14); });
  if (si >= 0) { const y = top + si * rh + rh / 2;
    const t = s.append("text").attr("class", "tag").attr("fill", C.text).attr("x", mid).attr("y", y + 3.5).attr("text-anchor", "middle").style("pointer-events", "none")
      .text("Spot " + spot.toLocaleString("en-IN", { maximumFractionDigits: 2 })), half = t.node().getComputedTextLength() / 2 + 6;
    [[pad, mid - half], [mid + half, w - pad]].forEach(([a, b]) => s.append("line").attr("x1", a).attr("x2", b).attr("y1", y).attr("y2", y)
      .attr("stroke", C.text).attr("stroke-width", 1).attr("stroke-dasharray", "3 3").style("pointer-events", "none").attr("opacity", .85));
  }
};
