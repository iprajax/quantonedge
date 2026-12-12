// returns quilt (periodic table): one row per period, each row's assets ranked best → worst left to right — data:
// { unit: "%", yLabel: "Year", xLabel: "Best → worst", assets: [{ name, short (≤ 6 chars), color: "blue" | "saffron" | "violet" | "pink" | "teal" | "slate" | "amber" | "rose" }],
//   rows: [{ label: "2026", partial?: true, values: [one per asset, or null] }], focus?: asset index whose rank path is traced }
R.quilt = function (d, h) {
  const s = svg(h), assets = d.assets || [], unit = d.unit == null ? "%" : d.unit;
  const rows = (d.rows || []).map(r => ({ label: String(r.label), partial: !!r.partial,
    cells: (r.values || []).map((v, k) => ({ v: v == null ? NaN : +v, k })).filter(c => isFinite(c.v) && assets[c.k]).sort((a, b) => b.v - a.v) })).filter(r => r.cells.length > 1);
  if (!assets.length || !rows.length) { s.append("text").attr("class", "lbl").attr("x", W() / 2).attr("y", h / 2).attr("text-anchor", "middle").text("Not enough history to rank"); return; }
  const light = document.body.classList.contains("light");
  const pal = light ? { teal: "#0F766E", slate: "#64748B", amber: "#A16207", rose: "#BE123C" } : { teal: "#14B8A6", slate: "#7C8798", amber: "#B7791F", rose: "#E11D48" };
  const col = k => C[assets[k].color] || pal[assets[k].color] || C.blue;
  const n = d3.max(rows, r => r.cells.length), L = 46, top = 22, cw = (W() - L) / n, ch = Math.min(30, (h - top - 4) / rows.length);
  const sign = v => v > 0 ? "+" : v < 0 ? "−" : "", fmt = v => sign(v) + (Math.abs(v) >= 100 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)) + unit;
  s.append("text").attr("class", "axl").attr("x", 2).attr("y", 10).text(d.yLabel || "Year");
  s.append("text").attr("class", "axl").attr("x", W() - 1).attr("y", 10).attr("text-anchor", "end").text(d.xLabel || "Best → worst");
  rows.forEach((r, i) => {
    const y = top + i * ch;
    s.append("text").attr("class", "lbl").attr("x", L - 6).attr("y", y + ch / 2 + 4).attr("text-anchor", "end").text(r.partial ? r.label + "*" : r.label);
    r.cells.forEach((c, j) => {
      const neg = c.v < 0, g = s.append("g").attr("transform", `translate(${L + j * cw},${y})`);
      g.append("rect").attr("class", "q" + c.k).attr("x", 1).attr("y", 1).attr("width", cw - 2).attr("height", ch - 2).attr("rx", 4).attr("fill", col(c.k)).attr("fill-opacity", neg ? 0.32 : 0.92)
        .attr("stroke", neg ? col(c.k) : "none").attr("stroke-width", 1.2).attr("data-s", neg ? col(c.k) : "none");
      const tc = neg ? C.text : "#fff";
      if (ch >= 24) {
        g.append("text").attr("x", cw / 2).attr("y", ch / 2 - 2).attr("text-anchor", "middle").style("font-size", "10px").style("font-weight", 600).style("fill", tc).style("pointer-events", "none").text(assets[c.k].short);
        g.append("text").attr("x", cw / 2).attr("y", ch / 2 + 10).attr("text-anchor", "middle").style("font-size", "10px").style("fill", tc).style("pointer-events", "none").text(fmt(c.v));
      } else g.append("text").attr("x", cw / 2).attr("y", ch / 2 + 4).attr("text-anchor", "middle").style("font-size", "10px").style("fill", tc).style("pointer-events", "none").text(fmt(c.v));
      g.on("click", e => { focus(c.k); showTip(`${r.label}${r.partial ? " so far" : ""} · ${assets[c.k].name}<br><b>${fmt(c.v)}</b> · rank ${j + 1} of ${r.cells.length}`, e.pageX, e.pageY); });
    });
  });
  function focus(k) {
    s.selectAll("rect").each(function () { const r = d3.select(this); r.attr("stroke", r.attr("data-s")).attr("stroke-width", 1.2); });
    s.selectAll("rect.q" + k).attr("stroke", C.text).attr("stroke-width", 2);
  }
  focus(d.focus == null ? 0 : d.focus);
};
