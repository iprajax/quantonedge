import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Moon,
  Radar,
  Search,
  Shuffle,
  Sparkles,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type {
  CardPayload,
  CatalogData,
  MarketPanelData,
  VisualSpec,
} from '../types';
import { runTerminalCommand, type RunContext } from '../term/engineLoader';
import { REMOVED_PORTFOLIO_CMDS, isNseBseShowcaseCommand, normalizeNseBseExample } from '../term/format';
import { NativeBlocks } from './NativeBlocks';
import { BrandLogo } from './BrandLogo';
import { track } from '../core/telemetry';
import { stockCountText } from '../core/stockCount';

interface HexVizHeroProps {
  catalog: CatalogData | null;
  panel: MarketPanelData | null;
  runCtx: RunContext | null;
  theme: 'dark' | 'light';
  onRequestFullData?: () => void;
  onToggleTheme: () => void;
  onLaunchTerminal: (initialQuery?: string) => void;
  onOpenPalette: () => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
}

/** Built-in zero-network 24-visual Hero seed so the Obsidian Hexagon Constellation glows at 0ms before Stage-2 catalog.json hydrates! */
const HERO_INSTANT_VISUALS: VisualSpec[] = [
  { id: 'h1', num: 1, name: 'NSE & BSE Capsule Candles', family: 'TECHNICAL', familyShort: 'Technical', renderer: 'candles', cmd: 'ta', command: '/ta BSE', whenToUse: 'Price action & trend', decision: 'Spot trend and breakouts', d3: true },
  { id: 'h2', num: 72, name: 'NSE IPO Pipeline & Bid Window', family: 'VALUATION', familyShort: 'IPOs', renderer: 'ipo', cmd: 'ipo', command: '/ipo', whenToUse: 'Open NSE IPOs & odds', decision: 'Weigh QIB demand & allotment odds', d3: true },
  { id: 'h3', num: 118, name: '652-Algo Anomaly Quadrant', family: 'SCREENERS', familyShort: 'Screeners', renderer: 'quadrant', cmd: 'anomalies', command: '/anomalies', whenToUse: 'Live NSE anomaly confluence', decision: 'Catch stealth accumulation & regime breaks', d3: true },
  { id: 'h4', num: 7, name: 'Head-to-Head 6-Pillar Duel Radar', family: 'COMPARE', familyShort: 'Compare', renderer: 'duel', cmd: 'deepcompare', command: '/deepcompare RELIANCE HDFCBANK', whenToUse: 'Compare two NSE leaders', decision: 'See risk-adjusted edge across 6 pillars', d3: true },
  { id: 'h5', num: 44, name: 'Reverse-DCF Valuation Football Field', family: 'VALUATION', familyShort: 'Valuation', renderer: 'football', cmd: 'dcf', command: '/dcf BSE', whenToUse: 'Intrinsic fair-value band', decision: 'Check margin of safety before buying', d3: true },
  { id: 'h6', num: 215, name: 'NSE Market Breadth Treemap', family: 'SECTORS', familyShort: 'Sectors', renderer: 'treemap', cmd: 'pulse', command: '/pulse', whenToUse: 'Sector breadth & gainers', decision: 'Read leadership across Nifty sectors', d3: true },
  { id: 'h7', num: 164, name: 'FII / DII / Pro OI Butterfly', family: 'DERIVATIVES', familyShort: 'Derivatives', renderer: 'butterfly', cmd: 'partoi', command: '/partoi', whenToUse: 'Institutional F&O positioning', decision: 'Track smart-money futures & options tilt', d3: true },
  { id: 'h8', num: 91, name: 'Historical VaR Tail-Risk Histogram', family: 'RISK', familyShort: 'Risk', renderer: 'histogram', cmd: 'var', command: '/var BSE', whenToUse: '95% / 99% downside shock', decision: 'Size position against tail losses', d3: true },
  { id: 'h9', num: 129, name: 'Category IPO Subscription Bars', family: 'VALUATION', familyShort: 'IPOs', renderer: 'subscribe', cmd: 'ipo', command: '/ipo', whenToUse: 'QIB vs NII vs Retail bid', decision: 'Verify institutional conviction', d3: true },
  { id: 'h10', num: 170, name: 'Deal Flow Sankey', family: 'FLOWS', familyShort: 'Flows', renderer: 'sankey', cmd: 'dealsankey', command: '/dealsankey', whenToUse: 'Bulk & block deals', decision: 'See who bought from whom', d3: true },
  { id: 'h11', num: 63, name: 'Market Mood & Breadth Gauge', family: 'SECTORS', familyShort: 'Sectors', renderer: 'gauge', cmd: 'pulse', command: '/pulse', whenToUse: 'Advance/decline sentiment', decision: 'Gauge overheated vs fearful tapes', d3: true },
  { id: 'h12', num: 188, name: 'Return vs Volatility Scatter', family: 'COMPARE', familyShort: 'Compare', renderer: 'scatter', cmd: 'compare', command: '/compare RELIANCE HDFCBANK', whenToUse: 'Risk-reward scatter map', decision: 'Pick higher Sharpe per unit of risk', d3: true },
  { id: 'h13', num: 241, name: 'Sector Rotation Sunburst', family: 'SECTORS', familyShort: 'Sectors', renderer: 'sunburst', cmd: 'sectorboard', command: '/sectorboard', whenToUse: 'Nested sector leadership', decision: 'Spot rotating Indian market themes', d3: true },
  { id: 'h14', num: 84, name: '52-Week Range & Pivot Dotrange', family: 'TECHNICAL', familyShort: 'Technical', renderer: 'dotrange', cmd: 'quote', command: '/quote BSE', whenToUse: 'Support & 52W range', decision: 'See distance from 52W highs & lows', d3: true },
  { id: 'h15', num: 152, name: 'Delivery % Conviction Lollipop', family: 'FLOWS', familyShort: 'Flows', renderer: 'lollipop', cmd: 'delivery', command: '/delivery BSE', whenToUse: 'NSE delivery surge', decision: 'Separate delivery accumulation from intraday noise', d3: true },
  { id: 'h16', num: 308, name: 'Post-Tax Waterfall', family: 'VALUATION', familyShort: 'Valuation', renderer: 'waterfall', cmd: 'tax', command: '/tax 400000', whenToUse: 'LTCG / STCG in-hand impact', decision: 'Know true net returns after Indian tax', d3: true },
  { id: 'h17', num: 175, name: 'Option Chain OI Wall Surface', family: 'DERIVATIVES', familyShort: 'Derivatives', renderer: 'surface', cmd: 'optionchain', command: '/optionchain NIFTY', whenToUse: 'Call/Put OI & Max Pain', decision: 'Map expiry resistance & support walls', d3: true },
  { id: 'h18', num: 266, name: '3Y Rebased Growth Multiline', family: 'COMPARE', familyShort: 'Compare', renderer: 'multiline', cmd: 'deepcompare', command: '/deepcompare RELIANCE HDFCBANK', whenToUse: '₹100 growth curve', decision: 'Track multi-year compounding lead', d3: true },
  { id: 'h19', num: 879, name: 'Asset Correlation Heatgrid', family: 'RISK', familyShort: 'Risk', renderer: 'heatgrid', cmd: 'assetcorr', command: '/assetcorr', whenToUse: 'Nifty, gold, crude & dollar', decision: 'Spot redundant bets vs diversifiers', d3: true },
  { id: 'h20', num: 147, name: 'Minervini Stage-2 Breakout Bar', family: 'SCREENERS', familyShort: 'Screeners', renderer: 'breadthbar', cmd: 'minervini', command: '/minervini', whenToUse: 'Trend template screen', decision: 'Find high-momentum Stage-2 leaders', d3: true },
  { id: 'h21', num: 229, name: 'Underwater Drawdown Curve', family: 'RISK', familyShort: 'Risk', renderer: 'underwater', cmd: 'drawdown', command: '/drawdown BSE', whenToUse: 'Peak-to-trough depth', decision: 'Stress-test historical pain tolerance', d3: true },
  { id: 'h22', num: 294, name: 'Volatility Regime Band', family: 'TECHNICAL', familyShort: 'Technical', renderer: 'regimeband', cmd: 'ta', command: '/ta RELIANCE', whenToUse: 'Bollinger & ATR regime', decision: 'Spot volatility squeeze before breakouts', d3: true },
  { id: 'h23', num: 199, name: 'India VIX Stress Thermo', family: 'DERIVATIVES', familyShort: 'Derivatives', renderer: 'thermo', cmd: 'vix', command: '/vix', whenToUse: 'Implied volatility check', decision: 'Adjust sizing in high-VIX regimes', d3: true },
  { id: 'h24', num: 331, name: 'IPO Listing Pipeline Funnel', family: 'VALUATION', familyShort: 'IPOs', renderer: 'funnel', cmd: 'ipopipe', command: '/ipopipe', whenToUse: 'Open vs listed IPO stages', decision: 'Read primary market cycle health', d3: true },
].map((x) => ({ ...x, scope: 'MARKET' as const, keywords: [] as string[] }));

interface HexCell {
  cx: number;
  cy: number;
  r: number;
  visual: VisualSpec;
  seed: number;
  phase: number;
  kind: MiniChartKind;
  depthOpacity: number;
  depthScale: number;
  distOrigin: number;
}

type MiniChartKind =
  | 'candles'
  | 'radar'
  | 'football'
  | 'sankey'
  | 'treemap'
  | 'sunburst'
  | 'scatter'
  | 'histogram'
  | 'butterfly'
  | 'waterfall'
  | 'area'
  | 'multiline'
  | 'gauge'
  | 'network';

const HERO_FAMILIES = [
  { id: 'ALL', label: 'All 1,012' },
  { id: 'SCREENER', label: 'Screeners' },
  { id: 'TECHNICAL', label: 'Technical' },
  { id: 'QUANT_RISK', label: 'Quant Risk' },
  { id: 'DERIVATIVES', label: 'Derivatives' },
  { id: 'FLOWS', label: 'Flows' },
  { id: 'VALUATION', label: 'Valuation' },
  { id: 'COMPARISON', label: 'Compare' },
  { id: 'SECTORS', label: 'Sectors' },
];

function classifyRenderer(renderer: string): MiniChartKind {
  const r = renderer.toLowerCase();
  if (r === 'candles' || r === 'ohlc' || r === 'renko') return 'candles';
  if (r === 'radar' || r === 'duel') return 'radar';
  if (r === 'football' || r === 'dotrange' || r === 'bullet' || r === 'dumbbell' || r === 'dotplot' || r === 'lollipop' || r === 'pivotladder') return 'football';
  if (r === 'sankey' || r === 'flowriver' || r === 'stream' || r === 'chord' || r === 'arcs' || r === 'glide') return 'sankey';
  if (r === 'treemap' || r === 'holdings' || r === 'icicle' || r === 'quilt' || r === 'waffle' || r === 'tiles' || r === 'calheat' || r === 'monthgrid' || r === 'weekstrip' || r === 'stackcal' || r === 'flagmatrix' || r === 'tickerwall') return 'treemap';
  if (r === 'sunburst' || r === 'donut' || r === 'allocation' || r === 'margins' || r === 'actwheel' || r === 'orbit' || r === 'polarmonth' || r === 'clockpath' || r === 'goal') return 'sunburst';
  if (r === 'scatter' || r === 'bubbles' || r === 'quadrant' || r === 'rrg' || r === 'screenmap' || r === 'beeswarm' || r === 'strip' || r === 'heatgrid') return 'scatter';
  if (r === 'histogram' || r === 'ridgeline' || r === 'violin' || r === 'volprofile' || r === 'fan' || r === 'cone' || r === 'surface') return 'histogram';
  if (r === 'butterfly' || r === 'divbars' || r === 'tornado' || r === 'netbars' || r === 'flowbars' || r === 'groupbars' || r === 'positions' || r === 'rankbars' || r === 'yearbars' || r === 'bars' || r === 'versus' || r === 'percentbars' || r === 'ladderbars' || r === 'contrib' || r === 'balance') return 'butterfly';
  if (r === 'waterfall' || r === 'bridge' || r === 'ladder' || r === 'stairs' || r === 'funnel' || r === 'pareto' || r === 'tax') return 'waterfall';
  if (r === 'underwater' || r === 'areaband' || r === 'areashare' || r === 'stackarea' || r === 'regimeband' || r === 'bandchart' || r === 'payoff') return 'area';
  if (r === 'gauge' || r === 'thermo' || r === 'block:gauge' || r === 'breadthbar' || r === 'block:breadth') return 'gauge';
  if (r === 'network' || r === 'mindmap' || r === 'matrix' || r === 'corrgrid' || r === 'swimlane' || r === 'timeline' || r === 'gantt' || r === 'calendar' || r === 'agenda' || r === 'ipo') return 'network';
  return 'multiline';
}

function seededRand(seed: number): () => number {
  let s = (seed * 1664525 + 1013904223) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function traceHexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function traceHexTopBevel(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  const idxs = [3, 4, 5, 0];
  for (let k = 0; k < idxs.length; k++) {
    const a = (Math.PI / 3) * idxs[k] - Math.PI / 6;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

interface Palette {
  mint: string;
  lime: string;
  up: string;
  down: string;
  sage: string;
  muted: string;
  hexTop: string;
  hexBot: string;
  hexHotTop: string;
  hexHotBot: string;
  hexStroke: string;
  hexBevel: string;
  hexHotStroke: string;
  shadow: string;
  spotLime: string;
  spotMint: string;
  bgWire: string;
  label: string;
}

const DARK_PAL: Palette = {
  mint: '#E2F7F3',
  lime: '#E6FA94',
  up: '#4ADE9B',
  down: '#E57A7A',
  sage: '#6C807A',
  muted: 'rgba(170, 194, 187, 0.28)',
  hexTop: 'rgba(42, 51, 48, 0.78)',
  hexBot: 'rgba(17, 21, 20, 0.92)',
  hexHotTop: 'rgba(66, 82, 76, 0.96)',
  hexHotBot: 'rgba(24, 30, 28, 0.98)',
  hexStroke: 'rgba(221, 242, 238, 0.11)',
  hexBevel: 'rgba(255, 255, 255, 0.22)',
  hexHotStroke: '#E6FA94',
  shadow: 'rgba(0, 0, 0, 0.64)',
  spotLime: 'rgba(230, 250, 148, 0.18)',
  spotMint: 'rgba(148, 198, 186, 0.16)',
  bgWire: 'rgba(221, 242, 238, 0.045)',
  label: '#A7BAB4',
};

const LIGHT_PAL: Palette = {
  mint: '#192B25',
  lime: '#5E820E',
  up: '#0F8A5F',
  down: '#C94646',
  sage: '#7F948D',
  muted: 'rgba(25, 43, 37, 0.18)',
  hexTop: 'rgba(255, 255, 255, 0.94)',
  hexBot: 'rgba(234, 241, 238, 0.9)',
  hexHotTop: 'rgba(255, 255, 255, 1)',
  hexHotBot: 'rgba(228, 240, 235, 0.98)',
  hexStroke: 'rgba(25, 43, 37, 0.11)',
  hexBevel: 'rgba(255, 255, 255, 0.95)',
  hexHotStroke: '#52730A',
  shadow: 'rgba(18, 32, 26, 0.16)',
  spotLime: 'rgba(180, 214, 54, 0.22)',
  spotMint: 'rgba(15, 138, 95, 0.13)',
  bgWire: 'rgba(25, 43, 37, 0.055)',
  label: '#4B5D56',
};

function drawJewelChart(
  ctx: CanvasRenderingContext2D,
  cell: HexCell,
  cx: number,
  cy: number,
  r: number,
  t: number,
  energy: number,
  pal: Palette,
) {
  const rand = seededRand(cell.seed);
  const w = r * 1.18;
  const h = r * 0.82;
  const x0 = cx - w / 2;
  const y0 = cy - h / 2 - r * 0.08;
  const phase = cell.phase + t * 0.85;
  const alpha = Math.min(1, 0.48 + energy * 0.52);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (cell.kind) {
    case 'candles': {
      const n = 8;
      const step = w / n;
      let cur = 0.48;
      for (let i = 0; i < n; i++) {
        const delta = (rand() - 0.46) * 0.26 + Math.sin(phase + i * 0.7) * 0.025 * energy;
        const o = cur;
        const c = Math.max(0.14, Math.min(0.86, o + delta));
        cur = c;
        const hi = Math.min(0.95, Math.max(o, c) + 0.08 + rand() * 0.09);
        const lo = Math.max(0.05, Math.min(o, c) - 0.08 - rand() * 0.09);
        const bx = x0 + i * step + step * 0.5;
        ctx.strokeStyle = pal.muted;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx, y0 + (1 - hi) * h);
        ctx.lineTo(bx, y0 + (1 - lo) * h);
        ctx.stroke();

        const bw = Math.max(3, step * 0.42);
        const topY = y0 + (1 - Math.max(o, c)) * h;
        const bh = Math.max(bw, Math.abs(o - c) * h);
        ctx.fillStyle = c >= o ? (energy > 0.7 && i === n - 2 ? pal.lime : pal.mint) : pal.sage;
        ctx.beginPath();
        ctx.roundRect(bx - bw / 2, topY, bw, bh, bw / 2);
        ctx.fill();
      }
      break;
    }

    case 'radar': {
      const sides = 6;
      const rad = r * 0.46;
      const rcy = cy - r * 0.08;
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 0.75;
      for (let ring = 1; ring <= 2; ring++) {
        const rr = (rad * ring) / 2;
        ctx.beginPath();
        for (let i = 0; i < sides; i++) {
          const a = (Math.PI * 2 * i) / sides - Math.PI / 2;
          const px = cx + rr * Math.cos(a);
          const py = rcy + rr * Math.sin(a);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
      for (let poly = 0; poly < 2; poly++) {
        ctx.beginPath();
        for (let i = 0; i < sides; i++) {
          const a = (Math.PI * 2 * i) / sides - Math.PI / 2;
          const v = 0.42 + rand() * 0.48 + Math.sin(phase + i + poly * 2) * 0.05 * energy;
          const px = cx + rad * v * Math.cos(a);
          const py = rcy + rad * v * Math.sin(a);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = poly === 0 ? 'rgba(221,242,238,0.14)' : 'rgba(74,222,155,0.15)';
        ctx.strokeStyle = poly === 0 ? pal.mint : pal.up;
        ctx.lineWidth = 1.35;
        ctx.fill();
        ctx.stroke();
      }
      break;
    }

    case 'football': {
      const rows = 4;
      const rh = h / rows;
      for (let i = 0; i < rows; i++) {
        const yy = y0 + i * rh + rh * 0.5;
        const a = 0.08 + rand() * 0.25;
        const b = Math.min(0.94, a + 0.26 + rand() * 0.32);
        ctx.strokeStyle = pal.muted;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(x0, yy);
        ctx.lineTo(x0 + w, yy);
        ctx.stroke();
        ctx.fillStyle = i === 1 ? pal.lime : i % 2 === 0 ? pal.mint : pal.up;
        ctx.beginPath();
        ctx.roundRect(x0 + a * w, yy - 2.5, (b - a) * w, 5, 2.5);
        ctx.fill();
      }
      const px = x0 + (0.5 + Math.sin(phase * 0.6) * 0.05 * energy) * w;
      ctx.strokeStyle = pal.lime;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([2, 2.5]);
      ctx.beginPath();
      ctx.moveTo(px, y0);
      ctx.lineTo(px, y0 + h);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }

    case 'sankey': {
      const cols = [pal.mint, pal.up, pal.lime, pal.sage];
      for (let i = 0; i < 4; i++) {
        const sy = y0 + (i + 0.5) * (h / 4);
        const ey = y0 + ((i * 2 + 1) % 4 + 0.5) * (h / 4);
        const wave = Math.sin(phase + i * 1.1) * 4 * energy;
        ctx.strokeStyle = cols[i % cols.length];
        ctx.lineWidth = i === 0 ? 3 : 2;
        ctx.globalAlpha = alpha * (i === 2 ? 0.92 : 0.58);
        ctx.beginPath();
        ctx.moveTo(x0 + 2, sy);
        ctx.bezierCurveTo(x0 + w * 0.42, sy + wave, x0 + w * 0.58, ey - wave, x0 + w - 2, ey);
        ctx.stroke();
      }
      break;
    }

    case 'treemap': {
      const rects: [number, number, number, number, string][] = [
        [0, 0, 0.55, 0.57, pal.up],
        [0.59, 0, 0.41, 0.41, pal.mint],
        [0.59, 0.46, 0.41, 0.54, pal.sage],
        [0, 0.62, 0.34, 0.38, pal.lime],
        [0.38, 0.62, 0.17, 0.38, pal.down],
      ];
      for (let i = 0; i < rects.length; i++) {
        const [rx, ry, rw, rh, col] = rects[i];
        ctx.fillStyle = col;
        ctx.globalAlpha = alpha * (i === 3 ? 0.85 : 0.5 + rand() * 0.25);
        ctx.beginPath();
        ctx.roundRect(x0 + rx * w, y0 + ry * h, rw * w, rh * h, 3);
        ctx.fill();
      }
      break;
    }

    case 'sunburst': {
      const rcy = cy - r * 0.08;
      const cols = [pal.mint, pal.up, pal.lime, pal.sage, pal.down];
      let start = phase * 0.16 * (0.25 + energy);
      for (let i = 0; i < 5; i++) {
        const span = (0.14 + rand() * 0.22) * Math.PI * 2;
        ctx.strokeStyle = cols[i % cols.length];
        ctx.lineWidth = r * 0.11;
        ctx.beginPath();
        ctx.arc(cx, rcy, r * 0.38, start, start + span - 0.12);
        ctx.stroke();
        if (i < 3) {
          ctx.lineWidth = r * 0.07;
          ctx.globalAlpha = alpha * 0.58;
          ctx.beginPath();
          ctx.arc(cx, rcy, r * 0.23, start + 0.08, start + span * 0.72);
          ctx.stroke();
          ctx.globalAlpha = alpha;
        }
        start += span;
      }
      break;
    }

    case 'scatter': {
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(cx, y0);
      ctx.lineTo(cx, y0 + h);
      ctx.moveTo(x0, y0 + h * 0.5);
      ctx.lineTo(x0 + w, y0 + h * 0.5);
      ctx.stroke();
      for (let i = 0; i < 9; i++) {
        const px = x0 + (0.12 + rand() * 0.76) * w;
        const py = y0 + (0.12 + rand() * 0.76) * h;
        const rad = 2 + rand() * 3.2 + energy * 0.7;
        const col = px >= cx && py <= y0 + h * 0.5 ? pal.lime : py <= y0 + h * 0.5 ? pal.up : px >= cx ? pal.mint : pal.sage;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px + Math.sin(phase + i) * 1.3 * energy, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'histogram': {
      const bins = 11;
      const bw = w / bins;
      for (let i = 0; i < bins; i++) {
        const u = (i - (bins - 1) / 2) / (bins * 0.27);
        const bell = Math.exp(-0.5 * u * u) * (0.68 + rand() * 0.32);
        const bh = Math.max(3, bell * h * (0.9 + Math.sin(phase + i * 0.4) * 0.08 * energy));
        ctx.fillStyle = i < 2 ? pal.down : i === Math.floor(bins / 2) ? pal.lime : i >= bins - 2 ? pal.up : pal.mint;
        ctx.beginPath();
        ctx.roundRect(x0 + i * bw + 1, y0 + h - bh, Math.max(2, bw - 2), bh, 2);
        ctx.fill();
      }
      break;
    }

    case 'butterfly': {
      const rows = 5;
      const rh = h / rows;
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(cx, y0);
      ctx.lineTo(cx, y0 + h);
      ctx.stroke();
      for (let i = 0; i < rows; i++) {
        const yy = y0 + i * rh + rh * 0.25;
        const lw = (0.15 + rand() * 0.33) * w;
        const rw = (0.15 + rand() * 0.33) * w;
        const barH = Math.max(2.6, rh * 0.44);
        ctx.fillStyle = i === 2 ? pal.lime : pal.mint;
        ctx.beginPath();
        ctx.roundRect(cx - lw - 1.5, yy, lw, barH, barH / 2);
        ctx.fill();
        ctx.fillStyle = i === 2 ? pal.up : pal.sage;
        ctx.beginPath();
        ctx.roundRect(cx + 1.5, yy, rw, barH, barH / 2);
        ctx.fill();
      }
      break;
    }

    case 'waterfall': {
      const cols = [pal.mint, pal.down, pal.lime, pal.up, pal.mint];
      const vals = [0.76, -0.22, -0.14, 0.36, 0.76];
      const bw = w / cols.length;
      let level = 0;
      for (let i = 0; i < cols.length; i++) {
        const v = vals[i];
        const from = i === 0 || i === cols.length - 1 ? 0 : level;
        const to = i === 0 || i === cols.length - 1 ? Math.abs(v) : level + v;
        level = to;
        const top = Math.max(from, to);
        const bot = Math.min(from, to);
        ctx.fillStyle = cols[i];
        ctx.beginPath();
        ctx.roundRect(x0 + i * bw + 2, y0 + (1 - top) * h, Math.max(3, bw - 4), Math.max(4, (top - bot) * h), 2.5);
        ctx.fill();
      }
      break;
    }

    case 'area': {
      const pts = 12;
      let yv = 0.38 + rand() * 0.28;
      const coords: [number, number][] = [];
      for (let i = 0; i < pts; i++) {
        yv = Math.max(0.14, Math.min(0.86, yv + (rand() - 0.48) * 0.22));
        coords.push([x0 + (i / (pts - 1)) * w, y0 + (1 - yv) * h + Math.sin(phase + i * 0.5) * 1.6 * energy]);
      }
      const isDown = cell.visual.renderer === 'underwater';
      const grad = ctx.createLinearGradient(0, y0, 0, y0 + h);
      grad.addColorStop(0, isDown ? 'rgba(229,122,122,0.32)' : 'rgba(74,222,155,0.28)');
      grad.addColorStop(1, 'transparent');
      ctx.beginPath();
      ctx.moveTo(coords[0][0], y0 + h);
      coords.forEach(([px, py]) => ctx.lineTo(px, py));
      ctx.lineTo(coords[coords.length - 1][0], y0 + h);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      coords.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.strokeStyle = isDown ? pal.down : pal.up;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      break;
    }

    case 'gauge': {
      const rcy = cy + r * 0.08;
      const gr = r * 0.42;
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(cx, rcy, gr, Math.PI, Math.PI * 2);
      ctx.stroke();
      const frac = 0.25 + rand() * 0.6 + Math.sin(phase * 0.8) * 0.07 * energy;
      ctx.strokeStyle = frac > 0.6 ? pal.up : frac < 0.38 ? pal.down : pal.lime;
      ctx.beginPath();
      ctx.arc(cx, rcy, gr, Math.PI, Math.PI + Math.PI * Math.max(0.1, Math.min(0.95, frac)));
      ctx.stroke();
      const ang = Math.PI + Math.PI * frac;
      ctx.strokeStyle = pal.mint;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, rcy);
      ctx.lineTo(cx + gr * 0.7 * Math.cos(ang), rcy + gr * 0.7 * Math.sin(ang));
      ctx.stroke();
      break;
    }

    case 'network': {
      const nodes: [number, number][] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6 + 0.35;
        const dist = (i === 0 ? 0.04 : 0.34 + rand() * 0.14) * r;
        nodes.push([cx + dist * Math.cos(a), cy - r * 0.08 + dist * Math.sin(a)]);
      }
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 0.9;
      for (let i = 1; i < nodes.length; i++) {
        ctx.beginPath();
        ctx.moveTo(nodes[0][0], nodes[0][1]);
        ctx.lineTo(nodes[i][0], nodes[i][1]);
        ctx.stroke();
        if (i < nodes.length - 1) {
          ctx.beginPath();
          ctx.moveTo(nodes[i][0], nodes[i][1]);
          ctx.lineTo(nodes[i + 1][0], nodes[i + 1][1]);
          ctx.stroke();
        }
      }
      nodes.forEach(([nx, ny], i) => {
        ctx.fillStyle = i === 0 ? pal.lime : i % 2 === 0 ? pal.mint : pal.up;
        ctx.beginPath();
        ctx.arc(nx, ny, i === 0 ? 3.8 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      });
      break;
    }

    case 'multiline':
    default: {
      const cols = [pal.mint, pal.up];
      for (let l = 0; l < 2; l++) {
        let v = 0.36 + rand() * 0.3;
        let lastX = x0;
        let lastY = y0;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          v = Math.max(0.12, Math.min(0.88, v + (rand() - 0.47) * 0.24));
          const px = x0 + (i / 9) * w;
          const py = y0 + (1 - v) * h + Math.sin(phase + i * 0.5 + l) * 1.6 * energy;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
          lastX = px;
          lastY = py;
        }
        ctx.strokeStyle = cols[l];
        ctx.lineWidth = l === 0 ? 1.6 : 1.25;
        ctx.stroke();
        if (l === 0 && energy > 0.55) {
          ctx.fillStyle = pal.lime;
          ctx.beginPath();
          ctx.arc(lastX, lastY, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
  }

  if (r >= 44 && (energy > 0.22 || cell.depthOpacity > 0.72)) {
    ctx.globalAlpha = Math.min(1, 0.42 + energy * 0.58);
    ctx.fillStyle = energy > 0.72 ? pal.lime : pal.label;
    ctx.font = `600 ${Math.max(8, Math.round(r * 0.145))}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tag = cell.visual.renderer.replace('block:', '').toUpperCase().slice(0, 10);
    ctx.fillText(tag, cx, cy + r * 0.5);
  }

  ctx.restore();
}

export const HexVizHero: React.FC<HexVizHeroProps> = ({
  catalog,
  panel,
  runCtx,
  theme,
  onRequestFullData,
  onToggleTheme,
  onLaunchTerminal,
  onOpenPalette,
  onTickerClick,
}) => {
  const heroRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [activeFamily, setActiveFamily] = useState<string>('ALL');
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // Tiny sleek 2-line cursor-anchored micro-tooltip (ZERO bulky card!)
  const [hoverTip, setHoverTip] = useState<{ visual: VisualSpec; x: number; y: number } | null>(null);

  // Click-Any-Hexagon Live D3 Inspector Modal
  const [inspectVisual, setInspectVisual] = useState<VisualSpec | null>(null);
  const [inspectCard, setInspectCard] = useState<CardPayload | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const visualPool = useMemo(() => {
    const rawList = catalog?.visuals?.length ? catalog.visuals : HERO_INSTANT_VISUALS;
    const normalized = rawList
      .filter((v) => v.family !== 'PORTFOLIO' && !REMOVED_PORTFOLIO_CMDS.has(v.cmd.toLowerCase()))
      .map((v) => ({ ...v, command: normalizeNseBseExample(v.command) }));
    const nseBseOnly = normalized.filter((v) => isNseBseShowcaseCommand(v.command));
    const base = nseBseOnly.length >= 24 ? nseBseOnly : normalized;
    const filtered =
      activeFamily === 'ALL'
        ? base.filter((v) => v.d3)
        : base.filter((v) => v.family === activeFamily);
    const source = filtered.length >= 8 ? filtered : base;

    const rand = seededRand(1012 + shuffleSeed * 97 + activeFamily.length * 13);
    const shuffled = [...source];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const buckets = new Map<MiniChartKind, VisualSpec[]>();
    for (const v of shuffled) {
      const k = classifyRenderer(v.renderer);
      const arr = buckets.get(k);
      if (arr) arr.push(v);
      else buckets.set(k, [v]);
    }
    const keys = Array.from(buckets.keys());
    const out: VisualSpec[] = [];
    let more = true;
    let round = 0;
    while (more) {
      more = false;
      for (const k of keys) {
        const arr = buckets.get(k)!;
        if (round < arr.length) {
          out.push(arr[round]);
          more = true;
        }
      }
      round++;
    }
    return out;
  }, [catalog, activeFamily, shuffleSeed]);

  const openHexVisual = useCallback(
    (v: VisualSpec) => {
      setInspectVisual(v);
      setInspectCard(null);
      onRequestFullData?.();
      if (!runCtx) {
        setInspectLoading(true);
        return;
      }
      setInspectLoading(true);
      runTerminalCommand(v.command, runCtx)
        .then((res) => setInspectCard(res.card))
        .finally(() => setInspectLoading(false));
    },
    [runCtx, onRequestFullData],
  );

  // Auto-hydrate inspector preview once Stage-2 runCtx becomes ready after tapping a hexagon
  useEffect(() => {
    if (!inspectVisual || !runCtx || inspectCard) return;
    let alive = true;
    setInspectLoading(true);
    runTerminalCommand(inspectVisual.command, runCtx)
      .then((res) => {
        if (alive) setInspectCard(res.card);
      })
      .finally(() => {
        if (alive) setInspectLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [inspectVisual, runCtx, inspectCard]);

  const inspectBlocks = useMemo(() => {
    const blocks = inspectCard?.card?.blocks || [];
    if (!inspectVisual || !blocks.length) return blocks;
    const idx = blocks.findIndex((b) => (b.type === 'viz' ? b.viz : `block:${b.type}`) === inspectVisual.renderer);
    if (idx <= 0) return blocks;
    return [blocks[idx], ...blocks.slice(0, idx), ...blocks.slice(idx + 1)];
  }, [inspectCard, inspectVisual]);

  // 60fps Spatial Obsidian Beveled-Glass Constellation Engine
  const cellsRef = useRef<HexCell[]>([]);
  const lockedRef = useRef<{ cell: HexCell; x: number; y: number } | null>(null);
  const rippleStartRef = useRef<number>(0);
  const focusRef = useRef({
    curX: 0.68,
    curY: 0.48,
    desX: 0.68,
    desY: 0.48,
    pointerActive: false,
    lastPointerMs: 0,
  });

  useEffect(() => {
    rippleStartRef.current = performance.now();
  }, [activeFamily, shuffleSeed]);

  useEffect(() => {
    const wrap = canvasWrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas || !visualPool.length) return;

    let width = wrap.clientWidth || 1280;
    let height = wrap.clientHeight || 720;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const buildConstellation = () => {
      width = wrap.clientWidth || 1280;
      height = wrap.clientHeight || 720;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const desktop = window.innerWidth >= 900;
      // Big jewel-like beveled glass hexes on desktop (66px) AND crisp showcase hexes in mobile's dedicated band (50px)!
      const hexR = desktop ? 66 : width < 420 ? 48 : 52;
      const dx = Math.sqrt(3) * hexR + 8;
      const dy = 1.5 * hexR + 8;
      const cols = Math.ceil(width / dx) + 2;
      const rows = Math.ceil(height / dy) + 2;

      const originX = desktop ? width * 0.72 : width * 0.5;
      const originY = desktop ? height * 0.48 : height * 0.5;
      const rx = desktop ? width * 0.46 : width * 0.74;
      const ry = desktop ? height * 0.56 : height * 0.78;

      const list: HexCell[] = [];
      let idx = 0;
      for (let row = -1; row < rows; row++) {
        for (let col = -1; col < cols; col++) {
          const cx = col * dx + (row & 1 ? dx / 2 : 0) + hexR * 0.6;
          const cy = row * dy + hexR * 0.65;
          if (cx < -hexR || cx > width + hexR || cy < -hexR || cy > height + hexR) continue;

          const dist = Math.hypot((cx - originX) / rx, (cy - originY) / ry);
          if (desktop && dist > 1.38) continue;

          const leftMask = desktop
            ? Math.max(0.16, Math.min(1, (cx - width * 0.24) / (width * 0.28)))
            : 1;
          const radialFade = desktop
            ? Math.max(0.16, Math.min(1, 1.18 - dist * 0.7))
            : Math.max(0.45, Math.min(1, 1.18 - dist * 0.45));
          const depthOpacity = Math.max(0.16, Math.min(1, radialFade * leftMask));
          const depthScale = 0.87 + depthOpacity * 0.13;

          const visual = visualPool[idx % visualPool.length];
          list.push({
            cx,
            cy,
            r: hexR,
            visual,
            seed: visual.num * 37 + idx * 11,
            phase: (idx % 19) * 0.42,
            kind: classifyRenderer(visual.renderer),
            depthOpacity,
            depthScale,
            distOrigin: dist,
          });
          idx++;
        }
      }
      cellsRef.current = list;
    };

    buildConstellation();
    const ro = new ResizeObserver(buildConstellation);
    ro.observe(wrap);

    let rafId = 0;
    let inViewport = true;
    let lastTipSync = 0;
    const pal = theme === 'light' ? LIGHT_PAL : DARK_PAL;

    const io = new IntersectionObserver(
      (entries) => {
        inViewport = entries[0]?.isIntersecting ?? true;
      },
      { rootMargin: '80px' },
    );
    io.observe(wrap);

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      if (document.hidden || !inViewport) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = now * 0.001;
      const f = focusRef.current;
      const desktop = window.innerWidth >= 900;

      // Graceful idle orbit over the glass constellation
      if (!f.pointerActive || now - f.lastPointerMs > 5500) {
        f.desX = (desktop ? 0.72 : 0.5) + Math.cos(t * 0.36) * (desktop ? 0.17 : 0.26);
        f.desY = 0.48 + Math.sin(t * 0.54) * (desktop ? 0.2 : 0.16);
      }

      f.curX += (f.desX - f.curX) * 0.09;
      f.curY += (f.desY - f.curY) * 0.09;

      const fx = f.curX * width;
      const fy = f.curY * height;
      const parX = (0.5 - f.curX) * (desktop ? 24 : 10);
      const parY = (0.5 - f.curY) * (desktop ? 16 : 6);
      const focusRadius = desktop ? Math.max(220, Math.min(340, width * 0.24)) : 155;
      const rippleAge = (now - rippleStartRef.current) * 0.001;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Z-LAYER 1: Far Parallax Wireframe Hex Lattice
      ctx.save();
      ctx.translate(parX * 0.32, parY * 0.32);
      ctx.strokeStyle = pal.bgWire;
      ctx.lineWidth = 1;
      const farR = desktop ? 88 : 66;
      const farDx = Math.sqrt(3) * farR;
      const farDy = 1.5 * farR;
      for (let r = -1; r < Math.ceil(height / farDy) + 2; r++) {
        for (let c = -1; c < Math.ceil(width / farDx) + 2; c++) {
          const bx = c * farDx + (r & 1 ? farDx / 2 : 0);
          const by = r * farDy;
          traceHexPath(ctx, bx, by, farR - 4);
          ctx.stroke();
        }
      }
      ctx.restore();

      // Atmospheric spotlight
      const spot = ctx.createRadialGradient(fx, fy, 12, fx, fy, focusRadius * 1.4);
      spot.addColorStop(0, pal.spotLime);
      spot.addColorStop(0.45, pal.spotMint);
      spot.addColorStop(1, 'transparent');
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, width, height);

      const cells = cellsRef.current;
      let nearest: HexCell | null = null;
      let nearestX = 0;
      let nearestY = 0;
      let nearestDist = Infinity;
      const scored: { cell: HexCell; px: number; py: number; d: number; eased: number }[] = [];

      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const pFactor = 0.55 + cell.depthOpacity * 0.55;
        const px = cell.cx + parX * pFactor;
        const py = cell.cy + parY * pFactor;
        const d = Math.hypot(px - fx, py - fy);
        if (d < nearestDist && cell.depthOpacity > 0.34) {
          nearestDist = d;
          nearest = cell;
          nearestX = px;
          nearestY = py;
        }
        const prox = Math.max(0, 1 - d / focusRadius);
        const eased = prox * prox * (3 - 2 * prox);
        scored.push({ cell, px, py, d, eased });
      }

      scored.sort((a, b) => a.cell.depthOpacity * 0.5 + a.eased - (b.cell.depthOpacity * 0.5 + b.eased));

      for (let i = 0; i < scored.length; i++) {
        const { cell, px, py, d, eased } = scored[i];
        const isLocked = nearest !== null && cell === nearest && d < cell.r * 1.15;

        let rippleScale = 1;
        if (rippleAge < 1.1) {
          const wave = Math.max(0, Math.min(1, (rippleAge * 2.2 - cell.distOrigin * 0.5) / 0.45));
          rippleScale = 0.74 + 0.26 * (1 - Math.pow(1 - wave, 3));
        }

        const push = eased * (isLocked ? 0 : 5);
        const ang = d > 0.1 ? Math.atan2(py - fy, px - fx) : 0;
        const liftY = -(eased * 7 + (isLocked ? 6 : 0));
        const drawX = px + Math.cos(ang) * push;
        const drawY = py + Math.sin(ang) * push + liftY;
        const drawR = cell.r * cell.depthScale * (0.94 + eased * 0.13 + (isLocked ? 0.06 : 0)) * rippleScale;
        const cellAlpha = Math.min(1, cell.depthOpacity + eased * 0.72);

        ctx.save();
        ctx.globalAlpha = cellAlpha;

        if (eased > 0.15 || cell.depthOpacity > 0.62) {
          ctx.save();
          ctx.shadowColor = pal.shadow;
          ctx.shadowBlur = 14 + eased * 24 + (isLocked ? 14 : 0);
          ctx.shadowOffsetY = 6 + eased * 12 + (isLocked ? 6 : 0);
          traceHexPath(ctx, drawX, drawY, drawR);
          ctx.fillStyle = isLocked ? pal.hexHotBot : pal.hexBot;
          ctx.fill();
          ctx.restore();
        }

        const grad = ctx.createLinearGradient(drawX - drawR, drawY - drawR, drawX + drawR, drawY + drawR);
        grad.addColorStop(0, isLocked || eased > 0.48 ? pal.hexHotTop : pal.hexTop);
        grad.addColorStop(1, isLocked || eased > 0.48 ? pal.hexHotBot : pal.hexBot);
        traceHexPath(ctx, drawX, drawY, drawR);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = isLocked ? 1.9 : 1;
        ctx.strokeStyle = isLocked
          ? pal.hexHotStroke
          : eased > 0.3
            ? theme === 'light'
              ? `rgba(25, 43, 37, ${0.14 + eased * 0.24})`
              : `rgba(221, 242, 238, ${0.14 + eased * 0.32})`
            : pal.hexStroke;
        ctx.stroke();

        if (!isLocked) {
          traceHexTopBevel(ctx, drawX, drawY, drawR - 0.8);
          ctx.strokeStyle = pal.hexBevel;
          ctx.lineWidth = 0.9;
          ctx.globalAlpha = cellAlpha * (0.28 + eased * 0.55);
          ctx.stroke();
          ctx.globalAlpha = cellAlpha;
        }

        ctx.save();
        traceHexPath(ctx, drawX, drawY, drawR - 2.5);
        ctx.clip();
        drawJewelChart(ctx, cell, drawX, drawY, drawR, t, isLocked ? 1 : eased, pal);
        ctx.restore();

        ctx.restore();
      }

      ctx.restore();

      // Update tiny cursor-anchored micro-tooltip ONLY when actively hovering a hex in the right constellation (never over hero headline!)
      const inClearZone = !desktop || (f.desX > 0.48 && nearestX > width * 0.46);
      if (f.pointerActive && nearest && nearestDist < nearest.r * 1.15 && inClearZone) {
        if (lockedRef.current?.cell !== nearest && now - lastTipSync > 55) {
          lockedRef.current = { cell: nearest, x: nearestX, y: nearestY };
          lastTipSync = now;
          const tipW = 248;
          const minX = desktop ? Math.round(width * 0.46) : 12;
          const preferLeft = nearestX + nearest.r * 0.58 + tipW > width - 16;
          const rawX = preferLeft ? nearestX - nearest.r * 0.58 - tipW : nearestX + nearest.r * 0.58;
          const tipX = Math.max(minX, Math.min(width - tipW - 12, rawX));
          const tipY = Math.max(12, Math.min(height - 76, nearestY + nearest.r * 0.25));
          setHoverTip({ visual: nearest.visual, x: tipX, y: tipY });
        }
      } else if ((!f.pointerActive || !inClearZone) && lockedRef.current) {
        lockedRef.current = null;
        setHoverTip(null);
      }

    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
    };
  }, [visualPool, theme]);

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const rx = (e.clientX - rect.left) / rect.width;
    const ry = (e.clientY - rect.top) / rect.height;
    if (rx >= 0 && rx <= 1 && ry >= 0 && ry <= 1) {
      focusRef.current.desX = rx;
      focusRef.current.desY = ry;
      focusRef.current.pointerActive = true;
      focusRef.current.lastPointerMs = performance.now();
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const desktop = window.innerWidth >= 900;
    const f = focusRef.current;
    const parX = (0.5 - f.curX) * (desktop ? 24 : 10);
    const parY = (0.5 - f.curY) * (desktop ? 16 : 6);
    let best: HexCell | null = null;
    let bestD = Infinity;
    for (const c of cellsRef.current) {
      const pFactor = 0.55 + c.depthOpacity * 0.55;
      const d = Math.hypot(c.cx + parX * pFactor - x, c.cy + parY * pFactor - y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best && bestD <= best.r * 1.15) {
      openHexVisual(best.visual);
    }
  };

  return (
    <section
      ref={heroRef}
      className="kp-hex-hero"
      onPointerMove={handleHeroPointerMove}
      onPointerLeave={() => {
        focusRef.current.pointerActive = false;
        lockedRef.current = null;
        setHoverTip(null);
      }}
      aria-label="Interactive 1,012-visual obsidian glass constellation"
    >
      {/* Top Floating Smoked-Glass Pill Bar */}
      <header className="kp-hex-topbar">
        <BrandLogo
          size={32}
          subtitle="Private On-Edge Finance AI · NSE & BSE"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        />

        <nav className="kp-hl-links" aria-label="Primary navigation">
          <button type="button" className="kp-hl-link active" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            <Sparkles size={13} /> 1,012 Visuals
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-workstation-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            Workstation
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-desks-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            8 Desks
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-gallery-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            Explorer
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-privacy-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            Privacy
          </button>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="kp-icon-btn kp-tablet-up"
            onClick={onOpenPalette}
            title="Search all 1,012 visuals & 429 commands (⌘K)"
            aria-label="Search commands and visuals"
          >
            <Search size={15} />
          </button>
          <button
            type="button"
            className="kp-icon-btn"
            onClick={onToggleTheme}
            title="Switch Obsidian Dark / Alabaster Light"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            type="button"
            className="kp-btn-primary"
            style={{ padding: '7px 14px', fontSize: 12.5 }}
            onClick={() => onLaunchTerminal()}
          >
            <Terminal size={13} /> Terminal
          </button>
        </div>
      </header>

      {/* Borderless Editorial Column (Left on Desktop; Clean Solid Top Block on Mobile!) */}
      <div className="kp-hex-editorial-wrap">
        <div className="kp-hex-editorial">
          <div className="kp-hex-pill-badge tabular">
            <span className="kp-dot up" />
            <span>Private Finance AI · Runs Locally in Your Browser · 0 Cloud</span>
          </div>

          <h1 className="kp-hex-h1">
            Private finance AI.
            <br />
            <span className="kp-gradient-text">Live on your device.</span>
          </h1>

          <p className="kp-hex-lead">
            Audit NSE IPO valuations &amp; allotment odds, scan 652 live market anomaly detectors across {stockCountText(panel?.universeCount)} stocks, evolve a self-improving ACE Playbook, and chat with private on-browser AI (Qwen3.5 · Gemma 4) — zero servers, works even without downloading a model.
          </p>

          <div className="kp-hex-ctas">
            <button type="button" className="kp-btn-primary" onClick={() => { track('landing_cta_click', { cta: 'open_desk' }); onLaunchTerminal(); }}>
              Open Finance Desk <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="kp-btn-ghost"
              onClick={() => { track('landing_cta_click', { cta: 'ipo_desk' }); onLaunchTerminal('/ipo'); }}
            >
              <BookOpen size={14} /> IPO Valuation Desk
            </button>
            <button
              type="button"
              className="kp-btn-ghost"
              onClick={() => { track('landing_cta_click', { cta: 'anomaly_scan' }); onLaunchTerminal('/anomalies'); }}
            >
              <Radar size={14} /> 652 Anomaly Scan
            </button>
          </div>

          <div className="kp-hex-stats tabular">
            <div>
              <div className="kp-hex-stat-l">NSE &amp; BSE Stocks</div>
              <div className="kp-hex-stat-v">
                {stockCountText(panel?.universeCount)}
              </div>
            </div>
            <div className="kp-hex-stat-div" />
            <div>
              <div className="kp-hex-stat-l">Anomalies &amp; Screens</div>
              <div className="kp-hex-stat-v tone-up">652 + 500</div>
            </div>
            <div className="kp-hex-stat-div" />
            <div>
              <div className="kp-hex-stat-l">Local AI &amp; ACE</div>
              <div className="kp-hex-stat-v">Qwen3.5 · Optional</div>
            </div>
            <div className="kp-hex-stat-div" />
            <div>
              <div className="kp-hex-stat-l">Server Uploads</div>
              <div className="kp-hex-stat-v tone-up">0 Bytes</div>
            </div>
          </div>
        </div>
      </div>

      {/* Z-LAYER 1 & 2: Full-Bleed Obsidian Glass Constellation (Desktop: fills hero behind/right; Mobile: clean dedicated band BELOW text!) */}
      <div ref={canvasWrapRef} className="kp-hex-canvas-wrap">
        <canvas ref={canvasRef} className="kp-hex-canvas" onClick={handleCanvasClick} />
        <div className="kp-hex-vignette" aria-hidden="true" />

        {/* Sleek Tiny 2-Line Cursor-Anchored Micro-Tooltip (ZERO bulky floating card!) */}
        {hoverTip && (
          <div className="kp-d3-micro-tip" style={{ left: hoverTip.x, top: hoverTip.y }} aria-live="polite">
            <div className="kp-d3-micro-title">{hoverTip.visual.name}</div>
            <div className="kp-d3-micro-sub mono">
              #{hoverTip.visual.num} · {hoverTip.visual.renderer.replace('block:', '').toUpperCase()} · {hoverTip.visual.command}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Minimal Frosted Family Ripple Dock */}
      <div className="kp-hex-dock-wrap">
        <div className="kp-hex-dock" role="tablist" aria-label="Filter hexagon constellation by visual family">
          {HERO_FAMILIES.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={activeFamily === f.id}
              className={`kp-stage-tab ${activeFamily === f.id ? 'active' : ''}`}
              style={{ padding: '5px 12px', fontSize: 11.5 }}
              onClick={() => setActiveFamily(f.id)}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            className="kp-try-chip"
            style={{ padding: '5px 11px', fontSize: 11.5 }}
            onClick={() => setShuffleSeed((s) => s + 1)}
            title="Shuffle 1,012 visuals across the constellation"
          >
            <Shuffle size={11} /> Shuffle
          </button>
        </div>
      </div>

      {/* Click-Any-Hexagon Live D3 Inspector Modal */}
      {inspectVisual && (
        <div className="kp-modal-backdrop" onClick={() => setInspectVisual(null)} role="dialog" aria-label={inspectVisual.name}>
          <div className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="kp-modal-head">
              <div>
                <div className="kp-kicker" style={{ marginBottom: 4 }}>
                  <span className="kp-dot blue" /> Visual #{inspectVisual.num} of 1,012 · {inspectVisual.familyShort} ·{' '}
                  {inspectVisual.renderer.replace('block:', '').toUpperCase()}
                </div>
                <div className="kp-modal-title">{inspectVisual.name}</div>
                <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 2 }}>
                  {inspectVisual.decision} · <code className="mono">{inspectVisual.command}</code>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="kp-btn-primary"
                  style={{ padding: '7px 14px', fontSize: 12.5 }}
                  onClick={() => {
                    const cmd = inspectVisual.command;
                    track('hex_visual_inspect', {
                      family: inspectVisual.family,
                      renderer: inspectVisual.renderer,
                      visual_num: inspectVisual.num,
                      action: 'launch',
                    });
                    setInspectVisual(null);
                    onLaunchTerminal(cmd);
                  }}
                >
                  Open in Terminal <ArrowRight size={13} />
                </button>
                <button type="button" className="kp-icon-btn" onClick={() => setInspectVisual(null)} aria-label="Close preview">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="kp-modal-body">
              {inspectLoading || !inspectCard?.card ? (
                <div className="kp-note">Rendering live interactive visual ({inspectVisual.command})…</div>
              ) : (
                <>
                  <div>
                    <div className="kp-headline tabular">{inspectCard.card.headline}</div>
                    {inspectCard.card.sub && <div className="kp-card-sub">{inspectCard.card.sub}</div>}
                  </div>
                  <NativeBlocks
                    blocks={inspectBlocks}
                    theme={theme}
                    onAction={(cmd) => {
                      setInspectVisual(null);
                      onLaunchTerminal(cmd);
                    }}
                    onTickerClick={(sym, anchor, strict) => {
                      setInspectVisual(null);
                      onTickerClick(sym, anchor, strict);
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
