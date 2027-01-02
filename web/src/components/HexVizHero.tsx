import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Moon,
  Radar,
  Search,
  Shuffle,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type {
  CardPayload,
  MarketPanelData,
  VisualSpec,
} from '../types';
import { runTerminalCommand, type RunContext } from '../term/engineLoader';
import { pct, toneOf } from '../term/format';
import { NativeBlocks } from './NativeBlocks';
import { BrandLogo } from './BrandLogo';
import { DataTimeLine } from './DataTimeLine';
import { useDialog } from './useDialog';
import { track } from '../core/telemetry';
import { stockCountText } from '../core/stockCount';
import { ALGO_COUNT } from '../core/algoCount';
import { croreText, type LandingCore } from '../core/landingData';
import { niceDate } from '../core/stockHistory';

interface HexVizHeroProps {
  /** The catalogue's charts, once it has loaded. */
  visuals?: VisualSpec[];
  core: LandingCore | null;
  /** Used for the index closes when the small landing file did not load. */
  panel: MarketPanelData | null;
  /** When the data build ran. */
  builtAt?: string;
  loadError: string | null;
  chartCount?: number;
  deskCount: number;
  runCtx: RunContext | null;
  theme: 'dark' | 'light';
  onRequestFullData?: () => void;
  onToggleTheme: () => void;
  onLaunchTerminal: (initialQuery?: string) => void;
  onOpenPalette: () => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
}

/** Charts shown until catalog.json arrives; qa-landing.test.ts checks each against the catalogue. [id, family, its label, renderer, command, name] */
export const FIRST_VISUALS: VisualSpec[] = (
  [
    ['minervini_quadrant', 'SCREENER', 'Screeners', 'quadrant', '/minervini', 'Steady uptrend near the high: one year against three months'],
    ['golden_quadrant', 'SCREENER', 'Screeners', 'quadrant', '/golden', 'Fresh golden cross: one year against three months'],
    ['newhighs_quadrant', 'SCREENER', 'Screeners', 'quadrant', '/newhighs', 'Within 3% of the 52-week high: one year against three months'],
    ['chart_candles', 'TECHNICAL', 'Technical', 'candles', '/chart BSE 3m', 'Candles, by session or week'],
    ['ta_overlay', 'TECHNICAL', 'Technical', 'overlay', '/ta BSE', 'Price with 20/50/200-day averages'],
    ['volprofile_butterfly', 'TECHNICAL', 'Technical', 'butterfly', '/volprofile RELIANCE', 'Up-day against down-day volume by price'],
    ['var_histogram', 'QUANT_RISK', 'Risk', 'histogram', '/var BSE', 'Daily return distribution with VaR tail'],
    ['montecarlo_fan', 'QUANT_RISK', 'Risk', 'fan', '/montecarlo 10 25000', 'Range of simulated wealth by year'],
    ['optionchain_butterfly', 'DERIVATIVES', 'Derivatives', 'butterfly', '/optionchain NIFTY', 'Open interest by strike, puts vs calls'],
    ['pcr_groupbars', 'DERIVATIVES', 'Derivatives', 'groupbars', '/pcr NIFTY', 'Call and put open interest by expiry'],
    ['maxpain_curve', 'DERIVATIVES', 'Derivatives', 'curve', '/maxpain NIFTY', "Max-pain curve: writers' pay-out by expiry level"],
    ['fiidii_netbars', 'FLOWS', 'Flows', 'netbars', '/fiidii', 'FII, DII and combined net flow'],
    ['fiidii_groupbars', 'FLOWS', 'Flows', 'groupbars', '/fiidii', 'FII and DII: bought vs sold today'],
    ['dcf_football', 'VALUATION', 'Valuation', 'football', '/dcf BSE', 'Valuation ranges against the market price'],
    ['deepcompare_duel', 'COMPARISON', 'Compare', 'duel', '/deepcompare RELIANCE HDFCBANK', 'Two stocks on their long-term pillars'],
    ['compare_multiline', 'COMPARISON', 'Compare', 'multiline', '/compare RELIANCE HDFCBANK 6m', 'Symbols rebased to 100'],
    ['sector_multiline', 'SECTORS', 'Sectors', 'multiline', '/sector IT', 'A sector against the Nifty 50 over a year'],
    ['ipodemand_subscribe', 'PRIMARY', 'IPOs', 'subscribe', '/ipodemand', 'Subscription by investor category'],
    ['ipogains_dotplot', 'PRIMARY', 'IPOs', 'dotplot', '/ipogains', 'Every recent IPO vs issue price'],
    ['breadth_donut', 'BREADTH', 'Breadth', 'donut', '/breadth', 'Stocks that rose, fell or did not change'],
    ['pulse_treemap', 'BREADTH', 'Breadth', 'treemap', '/pulse', 'Most traded stocks'],
  ] as const
).map(([id, family, familyShort, renderer, command, name]) => ({
  num: 0, // the real number is known once the catalogue is there
  id,
  name,
  family,
  familyShort,
  renderer,
  d3: true,
  whenToUse: '',
  decision: '',
  command,
  cmd: command.slice(1).split(' ')[0],
  scope: 'MARKET' as const,
  keywords: [],
}));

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

export const HERO_FAMILIES = [
  { id: 'ALL', label: 'All' },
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

/** The visuals of one topic tab; the first tab shows every drawn chart. */
export function visualsForTab(all: readonly VisualSpec[], family: string): VisualSpec[] {
  return family === 'ALL' ? all.filter((v) => v.d3) : all.filter((v) => v.family === family);
}

interface Fact {
  label: string;
  value: string;
  change?: number;
  note?: string;
  cmd: string;
}

/** Dated market figures; each opens the command that explains it. */
export const FactTiles: React.FC<{ facts: Fact[]; className?: string; onRun: (cmd: string) => void }> = ({ facts, className = '', onRun }) => (
  <div className={`kp-facts tabular ${className}`}>
    {facts.map((f) => (
      <button
        key={f.label}
        type="button"
        className="kp-fact"
        title={`Open ${f.cmd}`}
        onClick={() => {
          track('landing_cta_click', { cta: `fact_${f.cmd.slice(1)}` });
          onRun(f.cmd);
        }}
      >
        <span className="kp-fact-l">{f.label}</span>
        <span className="kp-fact-v">{f.value}</span>
        <span className="kp-fact-n">
          {f.change != null && <span className={`tone-${toneOf(f.change)}`}>{pct(f.change, 2)}</span>}
          {f.change != null && f.note && ' · '}
          {f.note}
        </span>
      </button>
    ))}
  </div>
);

const INDEX_TILES = [
  { key: 'Nifty 50', label: 'Nifty 50', cmd: '/pulse' },
  { key: 'Nifty Bank', label: 'Nifty Bank', cmd: '/pulse' },
  { key: 'Nifty Midcap 150', label: 'Nifty Midcap 150', cmd: '/pulse' },
  { key: 'India VIX', label: 'India VIX', cmd: '/vix' },
];

/** Last close of the main indices, breadth, flows and IPO results. Each figure opens the command that explains it. */
const HeroFacts: React.FC<{
  core: LandingCore | null;
  panel: MarketPanelData | null;
  builtAt?: string;
  loadError: string | null;
  onRetry?: () => void;
  onRun: (cmd: string) => void;
}> = ({ core, panel, builtAt, loadError, onRetry, onRun }) => {
  const source = core || panel;
  if (!source) {
    return (
      <div className={`kp-facts-wrap ${loadError ? '' : 'loading'}`}>
        {loadError ? (
          <div className="kp-facts-head">
            Prices could not load.
            <button type="button" className="kp-try-chip" onClick={onRetry}>Try again</button>
          </div>
        ) : (
          <div className="kp-facts-head">Loading the last close…</div>
        )}
      </div>
    );
  }
  const { breadth, flows, ipo } = core?.facts || {};
  const main = ipo?.stats.Mainboard;
  const facts: Fact[] = [];
  // The heading carries the date of the prices; a figure of another day names its own.
  const dated = (note: string, date: string) => [note, date !== source.asOf && niceDate(date)].filter(Boolean).join(' · ');
  for (const t of INDEX_TILES) {
    const idx = source.indices[t.key];
    if (!idx) continue;
    facts.push({ label: t.label, value: idx.close.toLocaleString('en-IN', { maximumFractionDigits: 2 }), change: idx.chg, note: dated(idx.pe ? `P/E ${idx.pe}` : '', idx.date), cmd: t.cmd });
  }
  if (breadth) {
    facts.push({
      label: 'NSE listings that rose',
      value: breadth.up.toLocaleString('en-IN'),
      note: dated(`${breadth.down.toLocaleString('en-IN')} fell · ${breadth.flat.toLocaleString('en-IN')} flat`, breadth.date),
      cmd: '/breadth',
    });
  }
  if (flows) {
    facts.push({ label: 'FII shares, net', value: croreText(flows.fii), note: dated(flows.fii < 0 ? 'sold more than bought' : 'bought more than sold', flows.date), cmd: '/fiidii' });
    facts.push({ label: 'DII shares, net', value: croreText(flows.dii), note: dated(flows.dii < 0 ? 'sold more than bought' : 'bought more than sold', flows.date), cmd: '/fiidii' });
  }
  if (ipo && main) {
    facts.push({ label: 'IPOs above issue price', value: `${main.aboveIssue} of ${main.count}`, note: dated('main board, 180 days', ipo.pricesAsOf), cmd: '/ipogains' });
  }

  return (
    <div className="kp-facts-wrap">
      <DataTimeLine asOf={source.asOf} builtAt={builtAt} />
      <FactTiles facts={facts} onRun={onRun} />
    </div>
  );
};

/** One visual, drawn by the command that makes it. */
const VisualPreview: React.FC<{
  visual: VisualSpec;
  runCtx: RunContext | null;
  theme: 'dark' | 'light';
  loadError: string | null;
  onRetry?: () => void;
  onClose: () => void;
  onLaunchTerminal: (cmd: string) => void;
  onTickerClick: HexVizHeroProps['onTickerClick'];
}> = ({ visual, runCtx, theme, loadError, onRetry, onClose, onLaunchTerminal, onTickerClick }) => {
  const dialog = useDialog(visual.name, onClose);
  const [card, setCard] = useState<CardPayload | null>(null);

  useEffect(() => {
    if (!runCtx) return;
    let alive = true;
    void runTerminalCommand(visual.command, runCtx).then((res) => {
      if (alive) setCard(res.card);
    });
    return () => {
      alive = false;
    };
  }, [visual.command, runCtx]);

  const blocks = useMemo(() => {
    const all = card?.card?.blocks || [];
    const idx = all.findIndex((b) => (b.type === 'viz' ? b.viz : `block:${b.type}`) === visual.renderer);
    return idx <= 0 ? all : [all[idx], ...all.slice(0, idx), ...all.slice(idx + 1)];
  }, [card, visual.renderer]);

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...dialog} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div>
            <div className="kp-kicker" style={{ marginBottom: 4 }}>
              <span className="kp-dot blue" />
              {visual.num > 0 && ` #${visual.num} ·`} {visual.familyShort} ·{' '}
              {visual.renderer.replace('block:', '').toUpperCase()}
            </div>
            <div className="kp-modal-title">{visual.name}</div>
            <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 2 }}>
              {visual.decision && `${visual.decision} · `}
              <code className="mono">{visual.command}</code>
            </div>
          </div>
          <div className="kp-modal-acts">
            <button
              type="button"
              className="kp-btn-primary"
              style={{ padding: '7px 14px', fontSize: 12.5 }}
              onClick={() => {
                track('hex_visual_inspect', {
                  family: visual.family,
                  renderer: visual.renderer,
                  visual_num: visual.num,
                  action: 'launch',
                });
                onClose();
                onLaunchTerminal(visual.command);
              }}
            >
              Open<span className="kp-tablet-up"> in Terminal</span> <ArrowRight size={13} />
            </button>
            <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close preview">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="kp-modal-body">
          {card?.error ? (
            <div className="kp-note">{card.error}</div>
          ) : card?.card ? (
            <>
              <div>
                <div className="kp-headline tabular">{card.card.headline}</div>
                {card.card.sub && <div className="kp-card-sub">{card.card.sub}</div>}
              </div>
              <NativeBlocks
                blocks={blocks}
                theme={theme}
                onAction={(cmd) => {
                  onClose();
                  onLaunchTerminal(cmd);
                }}
                onTickerClick={(sym, anchor, strict) => {
                  onClose();
                  onTickerClick(sym, anchor, strict);
                }}
              />
            </>
          ) : loadError && !runCtx ? (
            <div className="kp-note">
              The market data could not load. <button type="button" className="kp-try-chip" onClick={onRetry}>Try again</button>
            </div>
          ) : (
            <div className="kp-note">Drawing {visual.command}…</div>
          )}
        </div>
      </div>
    </div>
  );
};

export const HexVizHero: React.FC<HexVizHeroProps> = ({
  visuals,
  core,
  panel,
  builtAt,
  loadError,
  chartCount,
  deskCount,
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

  const [inspectVisual, setInspectVisual] = useState<VisualSpec | null>(null);

  const visualPool = useMemo(() => {
    const source = visualsForTab(visuals || FIRST_VISUALS, activeFamily);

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
  }, [visuals, activeFamily, shuffleSeed]);

  const openHexVisual = useCallback(
    (v: VisualSpec) => {
      setInspectVisual(v);
      onRequestFullData?.();
    },
    [onRequestFullData],
  );
  const closeHexVisual = useCallback(() => setInspectVisual(null), []);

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
            seed: (visual.num || idx) * 37 + idx * 11,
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
      aria-label="QuantOnEdge"
    >
      {/* Top Floating Smoked-Glass Pill Bar */}
      <header className="kp-hex-topbar">
        <BrandLogo
          size={32}
          subtitle="Private On-Edge Finance AI · NSE & BSE"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        />

        <nav className="kp-hl-links" aria-label="Primary navigation">
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-workstation-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            Workstation
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-desks-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            {deskCount} Desks
          </button>
          <button type="button" className="kp-hl-link" onClick={() => document.getElementById('kp-gallery-sec')?.scrollIntoView({ behavior: 'smooth' })}>
            {chartCount ? `${chartCount.toLocaleString('en-IN')} Charts` : 'Charts'}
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
            title="Search charts and commands (⌘K)"
            aria-label="Search commands and visuals"
          >
            <Search size={15} />
          </button>
          <button
            type="button"
            className="kp-icon-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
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
            <span>Runs in the browser · No sign-up</span>
          </div>

          <h1 className="kp-hex-h1">
            Private finance AI.
            <br />
            <span className="kp-gradient-text">Live on your device.</span>
          </h1>

          <p className="kp-hex-lead">
            QuantOnEdge covers {stockCountText(core?.universeCount ?? panel?.universeCount)} NSE and BSE stocks and exchange-traded funds, shows IPO demand with rough allotment odds, and checks any
            NSE stock with enough price history against {ALGO_COUNT} pattern detectors. Its AI chat model is optional and runs on the visitor&rsquo;s own device.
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
              <Briefcase size={14} /> IPO Desk
            </button>
            <button
              type="button"
              className="kp-btn-ghost"
              onClick={() => { track('landing_cta_click', { cta: 'anomaly_scan' }); onLaunchTerminal('/anomalies'); }}
            >
              <Radar size={14} /> Scan the market
            </button>
          </div>

          <HeroFacts core={core} panel={panel} builtAt={builtAt} loadError={loadError} onRetry={onRequestFullData} onRun={onLaunchTerminal} />
        </div>
      </div>

      {/* Z-LAYER 1 & 2: Full-Bleed Obsidian Glass Constellation (Desktop: fills hero behind/right; Mobile: clean dedicated band BELOW text!) */}
      <div ref={canvasWrapRef} className="kp-hex-canvas-wrap">
        <canvas ref={canvasRef} className="kp-hex-canvas" tabIndex={-1} aria-hidden="true" onClick={handleCanvasClick} />
        <div className="kp-hex-vignette" aria-hidden="true" />

        {/* Sleek Tiny 2-Line Cursor-Anchored Micro-Tooltip (ZERO bulky floating card!) */}
        {hoverTip && (
          <div className="kp-d3-micro-tip" style={{ left: hoverTip.x, top: hoverTip.y }} aria-live="polite">
            <div className="kp-d3-micro-title">{hoverTip.visual.name}</div>
            <div className="kp-d3-micro-sub mono">
              {hoverTip.visual.num > 0 && `#${hoverTip.visual.num} · `}
              {hoverTip.visual.renderer.replace('block:', '').toUpperCase()} · {hoverTip.visual.command}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Minimal Frosted Family Ripple Dock */}
      <div className="kp-hex-dock-wrap">
        <div className="kp-hex-dock" role="tablist" aria-label="Show one kind of chart">
          {HERO_FAMILIES.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={activeFamily === f.id}
              className={`kp-stage-tab ${activeFamily === f.id ? 'active' : ''}`}
              style={{ padding: '5px 12px', fontSize: 11.5 }}
              onClick={() => {
                setActiveFamily(f.id);
                onRequestFullData?.();
              }}
            >
              {f.id === 'ALL' && chartCount ? `All ${chartCount.toLocaleString('en-IN')}` : f.label}
            </button>
          ))}
          <button
            type="button"
            className="kp-try-chip"
            style={{ padding: '5px 11px', fontSize: 11.5 }}
            onClick={() => setShuffleSeed((s) => s + 1)}
            title="Show other charts"
          >
            <Shuffle size={11} /> Shuffle
          </button>
        </div>
      </div>

      {inspectVisual && (
        <VisualPreview
          visual={{ ...(visuals?.find((v) => v.id === inspectVisual.id) || inspectVisual), command: inspectVisual.command }}
          runCtx={runCtx}
          theme={theme}
          loadError={loadError}
          onRetry={onRequestFullData}
          onClose={closeHexVisual}
          onLaunchTerminal={onLaunchTerminal}
          onTickerClick={onTickerClick}
        />
      )}
    </section>
  );
};
