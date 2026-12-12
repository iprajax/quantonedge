// tiles: one block per group (a stage, a list), one tile per member; small groups show each name, big groups become a grid of squares — data:
// { groups: [{ label: "LT-ASM Stage IV", tone: "red" | "saffron" | "blue" | "violet" | "green" | "muted", items: [{ label: "SYMBOL", tip?: "Company · margin 100%" }] }],
//   unit?: "stocks", one?: "stock" (unit for a single item), empty?: "Nobody on the list" }
// Tap a tile for its name and detail.
R.tiles = function (d, h) {
  const s = svg(h), w = W(), unit = d.unit || "";
  const groups = (d.groups || []).map(g => ({ ...g, items: (g.items || []).filter(i => i && i.label) })).filter(g => g.items.length);
  if (!groups.length) { s.append("text").attr("class", "lbl").attr("x", w / 2).attr("y", h / 2).attr("text-anchor", "middle").text(d.empty || "Nothing to show"); return; }
  const tone = t => C[t] || C.blue, headH = 18, gapG = 4, gap = 4, chipH = 20;
  // named members flow as chips sized to their text; positions are worked out once and reused for drawing
  const probe = s.append("text").attr("class", "lbl").style("font-weight", 600).attr("x", -999);
  const flow = g => { let x = 0, r = 0; return g.items.map(it => { probe.text(it.label); const cw = Math.min(w, probe.node().getComputedTextLength() + 14);
    if (x > 0 && x + cw > w) { x = 0; r++; } const p = { x, r, cw }; x += cw + gap; return p; }); };
  const chips = groups.map(flow); probe.remove();
  const namedH = i => (d3.max(chips[i], p => p.r) + 1) * (chipH + gap);
  const squares = (g, sq) => Math.ceil(g.items.length / Math.max(1, Math.floor((w + 2) / (sq + 2)))) * (sq + 2);
  // groups come strictest first: name their members while the height allows, the rest become squares sized to fit
  const named = groups.map(() => false);
  let used = groups.reduce((a, g) => a + headH + gapG + squares(g, 5), 0);
  groups.forEach((g, i) => { const extra = namedH(i) - squares(g, 5); if (g.items.length <= 16 && used + extra <= h) { named[i] = true; used += extra; } });
  const fixed = groups.reduce((a, g, i) => a + headH + gapG + (named[i] ? namedH(i) : 0), 0);
  let sq = 13; while (sq > 5 && fixed + groups.reduce((a, g, i) => a + (named[i] ? 0 : squares(g, sq)), 0) > h - 2) sq -= 1;
  const per = Math.max(1, Math.floor((w + 2) / (sq + 2)));
  const tap = (e, g, it) => { e.stopPropagation(); showTip(`<b>${it.label}</b> · ${g.label}${it.tip ? "<br>" + it.tip : ""}`, e.pageX, e.pageY); };
  let y = 0, k = 0; const total = d3.sum(groups, g => g.items.length), step = Math.min(14, (T * 0.7) / total);
  groups.forEach((g, gi) => {
    const col = tone(g.tone);
    s.append("rect").attr("x", 0).attr("y", y + 5).attr("width", 10).attr("height", 10).attr("rx", 2).attr("fill", col);
    s.append("text").attr("class", "val").attr("x", 16).attr("y", y + 14).text(g.label);
    s.append("text").attr("class", "lbl").attr("x", w - 2).attr("y", y + 14).attr("text-anchor", "end").text(g.items.length + (unit ? " " + (g.items.length === 1 && d.one ? d.one : unit) : ""));
    y += headH;
    if (named[gi]) {
      g.items.forEach((it, i) => {
        const p = chips[gi][i], t = s.append("g").attr("transform", `translate(${p.x},${y + p.r * (chipH + gap)})`).style("opacity", 0).on("click", e => tap(e, g, it));
        t.append("rect").attr("width", p.cw).attr("height", chipH).attr("rx", 4).attr("fill", col).attr("fill-opacity", .22).attr("stroke", col).attr("stroke-opacity", .8);
        t.append("text").attr("class", "lbl").attr("x", 7).attr("y", 14).style("fill", C.text).style("font-weight", 600).text(it.label);
        t.transition().duration(300).delay(k++ * step).style("opacity", 1);
      });
      y += namedH(gi);
    } else {
      s.selectAll(null).data(g.items).join("rect").attr("x", (it, i) => (i % per) * (sq + 2)).attr("y", (it, i) => y + Math.floor(i / per) * (sq + 2))
        .attr("width", sq).attr("height", sq).attr("rx", Math.min(3, sq / 4)).attr("fill", col).attr("fill-opacity", .75).style("opacity", 0)
        .on("click", (e, it) => tap(e, g, it))
        .transition().duration(300).delay(() => Math.min(T * 0.7, k++ * step)).style("opacity", 1);
      y += Math.ceil(g.items.length / per) * (sq + 2);
    }
    y += gapG;
  });
};
