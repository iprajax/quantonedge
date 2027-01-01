import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Brain,
  Briefcase,
  ChevronDown,
  Compass,
  Cpu,
  Database,
  Flame,
  Layers,
  Lock,
  Radar,
  Scale,
  Search,
  ShieldCheck,
  Target,
  Terminal,
  Zap,
} from 'lucide-react';
import type {
  CardPayload,
  CatalogData,
  LiveFeedsData,
  MarketPanelData,
  VisualSpec,
} from '../types';
import { runTerminalCommand, type RunContext } from '../term/engineLoader';
import { REMOVED_PORTFOLIO_CMDS, isNseBseShowcaseCommand, normalizeNseBseExample } from '../term/format';
import type { LlmStatus, WebGpuProbe } from '../ai/litertEngine';
import {
  formatIndian,
  formatInrCompact,
  formatPct,
  formatSignedInr,
  inHandAfterTax,
  projectMove,
  sanitizeWebQuery,
} from '../core/whatIfMath';
import { VizFrame } from './VizFrame';
import { HexVizHero } from './HexVizHero';
import { NativeBlocks } from './NativeBlocks';
import { AdSlot } from './AdSlot';
import { track } from '../core/telemetry';
import { stockCountText } from '../core/stockCount';

interface LandingPageProps {
  catalog: CatalogData | null;
  panel: MarketPanelData | null;
  feeds: LiveFeedsData | null;
  runCtx: RunContext | null;
  theme: 'dark' | 'light';
  gpuProbe: WebGpuProbe | null;
  llmStatus: LlmStatus;
  initialSection?: 'top' | 'gallery';
  onRequestFullData?: () => void;
  onToggleTheme: () => void;
  onLaunchTerminal: (initialQuery?: string) => void;
  onOpenPalette: () => void;
  onOpenSettings: (tab: 'profile' | 'ace' | 'ai') => void;
  onOpenSetup: (tab?: 'setup' | 'artifacts' | 'schedule') => void;
  onOpenStrategies: (tab?: 'screens' | 'playbook' | 'live') => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
}

type HeroModeId = 'candles' | 'ipo' | 'anomalies' | 'duel' | 'dcf' | 'partoi';
type CandleTf = '1M' | '3M' | '6M' | '1Y';

const HERO_MODES: { id: HeroModeId; label: string; title: string; cmd?: string }[] = [
  { id: 'candles', label: 'Candles', title: 'NSE & BSE Capsule Price Action' },
  { id: 'ipo', label: 'IPO Desk', title: 'NSE IPO Valuation, Demand & Allotment Odds', cmd: '/ipo' },
  { id: 'anomalies', label: '652 Algos', title: '652-Algo Market Anomaly Confluence', cmd: '/anomalies' },
  { id: 'duel', label: 'Duel', title: 'Duel Radar · RELIANCE vs HDFCBANK', cmd: '/deepcompare RELIANCE HDFCBANK' },
  { id: 'dcf', label: 'DCF', title: 'Reverse-DCF Football Field · BSE', cmd: '/dcf BSE' },
  { id: 'partoi', label: 'FII OI', title: 'FII / DII Derivatives OI', cmd: '/partoi' },
];

const HERO_STOCKS = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'] as const;

const ASK_PRESETS = [
  { label: '/ipo', cmd: '/ipo' },
  { label: 'How recent IPOs did', cmd: '/ipogains' },
  { label: '652 Anomaly Scan', cmd: '/anomalies' },
  { label: 'ACE Memory Playbook', cmd: '/ace' },
  { label: 'RELIANCE vs HDFCBANK', cmd: 'Compare Reliance vs HDFC Bank for a long-term investor' },
  { label: 'Rewire: DCF + VaR', cmd: 'rewire with /dcf BSE and /var BSE' },
];

const EIGHT_DESKS = [
  {
    title: 'IPO Valuation, Demand & Odds (/ipo)',
    icon: Briefcase,
    tone: 'blue',
    desc: 'IPOs open now on NSE, QIB vs Retail demand, 1-lot cost & rough allotment odds (1/Retail×), and how the last 180 days of listings have done against issue price.',
    actions: [
      { label: 'Open IPO Desk', cmd: '/ipo' },
      { label: 'Recent listings', cmd: '/ipogains' },
    ],
  },
  {
    title: '652 Live Anomaly Detectors (13 Families)',
    icon: Radar,
    tone: 'up',
    desc: 'Catch statistical breaks (CUSUM, Hurst), stealth delivery buying, valuation stretch, PEAD drift & VCP tight bases across NSE & BSE stocks.',
    actions: [
      { label: 'Scan NSE Live', cmd: '/anomalies' },
      { label: 'All 652 Algos', cmd: '/algos catalog' },
    ],
  },
  {
    title: 'ACE Evolving Memory & Tool Rewiring',
    icon: Brain,
    tone: 'violet',
    desc: 'Browser-local Generator → Reflector → Curator playbook: 👍/👎 feedback curates rules without context collapse, and chat lets you rewire tools on the fly.',
    actions: [
      { label: 'ACE Playbook', cmd: '/ace' },
      { label: 'Try Tool Rewire', cmd: 'rewire with /dcf BSE and /var BSE' },
    ],
  },
  {
    title: 'Private On-Browser AI & 1-Tap Data',
    icon: Cpu,
    tone: 'blue',
    desc: 'Strictly separated 1-tap Market Data cache vs optional on-device AI (Qwen3.5 0.8B default, SmolLM2 140 MB, Gemma 4) with live % progress, ETA & 0 cloud uploads.',
    actions: [
      { label: 'Mode & Setup', cmd: '/mode' },
      { label: 'Live Sync Check', cmd: '/sync' },
    ],
  },
  {
    title: 'Learn Investing & 500 Strategies',
    icon: BookOpen,
    tone: 'up',
    desc: 'Study 25 timeless playbooks (Magic Formula, Piotroski, Coffee Can, Minervini) and search 500 Indian market screens step-by-step.',
    actions: [
      { label: 'Learn Playbooks', cmd: '/learn' },
      { label: '500 Screens', cmd: '/screens' },
    ],
  },
  {
    title: 'Live Flows, Deals & BSE Wire',
    icon: Flame,
    tone: 'warn',
    desc: 'FII/DII/Pro derivatives OI, NSE/BSE bulk & block deals, delivery conviction surges, F&O ban list & official BSE corporate filings.',
    actions: [
      { label: 'FII / DII OI', cmd: '/partoi' },
      { label: 'BSE Filings', cmd: '/bse' },
    ],
  },
  {
    title: 'Valuation, Duel & Quality Scorecards',
    icon: Scale,
    tone: 'blue',
    desc: '6-pillar dual radar compares, 2-stage Reverse-DCF fair-value ranges, implied-growth checks & 9-point Piotroski quality scorecards.',
    actions: [
      { label: 'RELIANCE vs HDFCBANK', cmd: '/deepcompare RELIANCE HDFCBANK' },
      { label: 'DCF · BSE', cmd: '/dcf BSE' },
    ],
  },
  {
    title: 'Derivatives, Tail Risk & What-If Tax',
    icon: BarChart3,
    tone: 'violet',
    desc: 'Option chain Call/Put OI walls, PCR & Max Pain, Historical VaR tail-risk histograms, post-LTCG/STCG tax waterfalls & goal simulators.',
    actions: [
      { label: 'Option Chain', cmd: '/optionchain NIFTY' },
      { label: 'VaR · BSE', cmd: '/var BSE' },
    ],
  },
];

interface CandlePt {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function buildRealCapsules(
  dates: string[],
  closes: (number | null)[],
  volumes: (number | null)[] | undefined,
  tf: CandleTf,
): { points: CandlePt[]; periodReturn: number; lastClose: number } {
  const valid: { d: string; c: number; v: number }[] = [];
  const n = Math.min(dates.length, closes.length);
  for (let i = 0; i < n; i++) {
    const c = closes[i];
    if (c != null && Number.isFinite(c) && c > 0) {
      valid.push({ d: dates[i], c, v: volumes?.[i] ?? 0 });
    }
  }
  if (valid.length < 3) return { points: [], periodReturn: 0, lastClose: 0 };

  const lookback = tf === '1M' ? 28 : tf === '3M' ? 46 : tf === '6M' ? 126 : 245;
  const bucket = tf === '1M' ? 1 : tf === '3M' ? 1 : tf === '6M' ? 3 : 5;
  const startIdx = Math.max(1, valid.length - lookback);
  const slice = valid.slice(startIdx);
  const firstClose = valid[startIdx - 1]?.c ?? slice[0].c;
  const lastClose = slice[slice.length - 1].c;
  const periodReturn = firstClose > 0 ? (lastClose / firstClose - 1) * 100 : 0;

  const out: CandlePt[] = [];
  if (bucket === 1) {
    for (let i = 0; i < slice.length; i++) {
      const prevC = i === 0 ? firstClose : slice[i - 1].c;
      const cur = slice[i];
      const o = prevC;
      const c = cur.c;
      const body = Math.abs(c - o);
      const nextStep = i + 1 < slice.length ? Math.abs(slice[i + 1].c - c) : body;
      const avgVol = Math.max(c * 0.0065, (body + nextStep) * 0.42);
      out.push({
        t: cur.d,
        o,
        h: Math.max(o, c) + avgVol * (c >= o ? 0.52 : 0.78),
        l: Math.max(0.01, Math.min(o, c) - avgVol * (c >= o ? 0.72 : 0.48)),
        c,
        v: cur.v,
      });
    }
  } else {
    for (let i = 0; i < slice.length; i += bucket) {
      const grp = slice.slice(i, i + bucket);
      if (!grp.length) continue;
      const o = i === 0 ? firstClose : slice[i - 1].c;
      const c = grp[grp.length - 1].c;
      let hi = Math.max(o, c);
      let lo = Math.min(o, c);
      let volSum = 0;
      for (const g of grp) {
        if (g.c > hi) hi = g.c;
        if (g.c < lo) lo = g.c;
        volSum += g.v;
      }
      const pad = Math.max((hi - lo) * 0.18, c * 0.005);
      out.push({ t: grp[grp.length - 1].d, o, h: hi + pad, l: Math.max(0.01, lo - pad), c, v: volSum });
    }
  }
  return { points: out, periodReturn, lastClose };
}

export const LandingPage: React.FC<LandingPageProps> = ({
  catalog,
  panel,
  runCtx,
  theme,
  gpuProbe,
  llmStatus,
  initialSection = 'top',
  onRequestFullData,
  onToggleTheme,
  onLaunchTerminal,
  onOpenPalette,
  onOpenSettings,
  onOpenSetup,
  onOpenStrategies,
  onTickerClick,
}) => {
  // Mobile-First Feature Tap Section Switcher (keeps mobile clean & 1-tap — Desktop shows all folds!)
  const [mobileTab, setMobileTab] = useState<'features' | 'desk' | 'visuals' | 'privacy'>(
    initialSection === 'gallery' ? 'visuals' : 'features',
  );
  const [activePocIdx, setActivePocIdx] = useState<number>(0);
  const [showMoreDesks, setShowMoreDesks] = useState<boolean>(false);

  // Fold 2 Live Workstation state
  const [heroMode, setHeroMode] = useState<HeroModeId>('candles');
  const [candleTf, setCandleTf] = useState<CandleTf>('3M');
  const [stockIdx, setStockIdx] = useState(0);
  const [heroCard, setHeroCard] = useState<CardPayload | null>(null);
  const [rightTab, setRightTab] = useState<'whatif' | 'ask'>('ask');
  const [quickQty, setQuickQty] = useState<number>(150);
  const [quickMovePct, setQuickMovePct] = useState<number>(25);
  const [heroQuery, setHeroQuery] = useState('');

  // Fold 3 On-Demand Chart Explorer (lazy-activated when tapped/scrolled into view)
  const gallerySecRef = useRef<HTMLElement | null>(null);
  const [galleryActive, setGalleryActive] = useState(initialSection === 'gallery');
  const [selectedFamily, setSelectedFamily] = useState<string>('ALL');
  const [gallerySearch, setGallerySearch] = useState('');
  const [galleryLimit, setGalleryLimit] = useState(60);
  const [selectedVisual, setSelectedVisual] = useState<VisualSpec | null>(null);
  const [galleryCard, setGalleryCard] = useState<CardPayload | null>(null);

  // Fold 4 Compact Live Privacy Redactor & Quick Command Launcher
  const [samplePii, setSamplePii] = useState('sell 250 BSE worth ₹3,62,500? call 9876543210 or mail me@domain.in');
  const [quickPrompt, setQuickPrompt] = useState('');

  const activeStock = HERO_STOCKS[stockIdx % HERO_STOCKS.length];

  useEffect(() => {
    if (initialSection === 'gallery') {
      setMobileTab('visuals');
      setGalleryActive(true);
      onRequestFullData?.();
      document.getElementById('kp-gallery-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialSection, onRequestFullData]);

  // Trigger Stage-2 data hydration ONLY when user taps a non-candle mode or opens Visual Library
  useEffect(() => {
    if (heroMode !== 'candles' || galleryActive || mobileTab === 'visuals') {
      onRequestFullData?.();
    }
  }, [heroMode, galleryActive, mobileTab, onRequestFullData]);

  // Krera-parity Landing Page scroll-depth milestones (25%, 50%, 75%, 90%)
  useEffect(() => {
    const seen = new Set<number>();
    const onScroll = () => {
      const doc = document.documentElement;
      const denom = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.round((window.scrollY / denom) * 100);
      for (const m of [25, 50, 75, 90]) {
        if (pct >= m && !seen.has(m)) {
          seen.add(m);
          track('landing_scroll', { percent: m });
        }
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Activate gallery preview command ONLY once Explorer approaches viewport
  useEffect(() => {
    if (galleryActive) return;
    const el = gallerySecRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setGalleryActive(true);
          onRequestFullData?.();
          io.disconnect();
        }
      },
      { rootMargin: '80px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [galleryActive, onRequestFullData]);

  useEffect(() => {
    if (!runCtx || heroMode === 'candles') return;
    let alive = true;
    const mode = HERO_MODES.find((m) => m.id === heroMode);
    if (!mode?.cmd) return;
    runTerminalCommand(mode.cmd, runCtx).then((res) => {
      if (alive) setHeroCard(res.card);
    });
    return () => {
      alive = false;
    };
  }, [heroMode, runCtx]);

  const capsuleSeries = useMemo(() => {
    if (!panel) return { points: [] as CandlePt[], periodReturn: 0, lastClose: 4370.85 };
    const st = panel.stocks[activeStock];
    if (!st) return { points: [] as CandlePt[], periodReturn: 0, lastClose: 4370.85 };
    return buildRealCapsules(panel.dates, st.close, st.vol, candleTf);
  }, [panel, activeStock, candleTf]);

  const activeLtp = capsuleSeries.lastClose || 4370.85;

  const heroProj = useMemo(() => {
    const safeQty = Math.max(1, Number.isFinite(quickQty) ? quickQty : 1);
    return projectMove({ qty: safeQty, avgPrice: activeLtp, ltp: activeLtp, movePct: quickMovePct });
  }, [quickQty, activeLtp, quickMovePct]);

  const heroTax = useMemo(
    () => inHandAfterTax(heroProj.profit, heroProj.value, 'LTCG'),
    [heroProj.profit, heroProj.value],
  );

  // Uncapped Chart Explorer filter (NSE & BSE examples first)
  const allMatchingVisuals = useMemo(() => {
    if (!catalog) return [];
    const q = gallerySearch.trim().toLowerCase();
    const list = catalog.visuals
      .filter((v) => v.family !== 'PORTFOLIO' && !REMOVED_PORTFOLIO_CMDS.has(v.cmd.toLowerCase()))
      .map((v) => ({ ...v, command: normalizeNseBseExample(v.command) }))
      .filter((v) => selectedFamily === 'ALL' || v.family === selectedFamily)
      .filter(
        (v) =>
          !q ||
          v.name.toLowerCase().includes(q) ||
          v.familyShort.toLowerCase().includes(q) ||
          v.renderer.toLowerCase().includes(q) ||
          v.whenToUse.toLowerCase().includes(q) ||
          v.command.toLowerCase().includes(q) ||
          String(v.num) === q.replace(/^#/, ''),
      );
    if (q) return list;
    // Present broad NSE & BSE visuals cleanly at the top when browsing unfiltered
    return [...list].sort((a, b) => Number(isNseBseShowcaseCommand(b.command)) - Number(isNseBseShowcaseCommand(a.command)));
  }, [catalog, selectedFamily, gallerySearch]);

  const galleryVisuals = useMemo(
    () => allMatchingVisuals.slice(0, galleryLimit),
    [allMatchingVisuals, galleryLimit],
  );

  useEffect(() => {
    if (!galleryVisuals.length) return;
    if (!selectedVisual || !galleryVisuals.some((v) => v.id === selectedVisual.id)) {
      const preferred =
        selectedFamily === 'ALL' && !gallerySearch.trim()
          ? galleryVisuals.find((v) => !/INFY/i.test(v.command) && v.d3) || galleryVisuals[0]
          : galleryVisuals[0];
      setSelectedVisual(preferred);
    }
  }, [galleryVisuals, selectedVisual, selectedFamily, gallerySearch]);

  useEffect(() => {
    if (!galleryActive || !runCtx || !selectedVisual) return;
    let alive = true;
    runTerminalCommand(selectedVisual.command, runCtx).then((res) => {
      if (alive) setGalleryCard(res.card);
    });
    return () => {
      alive = false;
    };
  }, [galleryActive, selectedVisual, runCtx]);

  const orderedGalleryBlocks = useMemo(() => {
    const blocks = galleryCard?.card?.blocks || [];
    if (!selectedVisual || !blocks.length) return blocks;
    const matchIdx = blocks.findIndex((b) => (b.type === 'viz' ? b.viz : `block:${b.type}`) === selectedVisual.renderer);
    if (matchIdx <= 0) return blocks;
    return [blocks[matchIdx], ...blocks.slice(0, matchIdx), ...blocks.slice(matchIdx + 1)];
  }, [galleryCard, selectedVisual]);

  const nifty = panel?.indices?.['Nifty 50'];
  const heroVizBlock = heroCard?.card?.blocks?.find((b) => b.type === 'viz');
  const activeHeroMode = HERO_MODES.find((m) => m.id === heroMode) || HERO_MODES[0];

  return (
    <div className="kp-landing">
      {/* ==================== FOLD 1: INTERACTIVE HEXAGON WALL ==================== */}
      <HexVizHero
        catalog={catalog}
        panel={panel}
        runCtx={runCtx}
        theme={theme}
        onRequestFullData={onRequestFullData}
        onToggleTheme={onToggleTheme}
        onLaunchTerminal={onLaunchTerminal}
        onOpenPalette={onOpenPalette}
        onTickerClick={onTickerClick}
      />

      <div className="kp-container">
        {/* ==================== MOBILE-FIRST STICKY FEATURE TAP BAR (App-like 1-Tap Navigation on Phones!) ==================== */}
        <nav className="kp-mob-tabbar" aria-label="Mobile landing sections" role="tablist">
          {(
            [
              { id: 'features', label: 'Features', icon: Radar },
              { id: 'desk', label: 'Live Desk', icon: Activity },
              { id: 'visuals', label: 'Visuals', icon: Layers },
              { id: 'privacy', label: 'Privacy', icon: Lock },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={mobileTab === t.id}
                className={mobileTab === t.id ? 'active' : ''}
                onClick={() => {
                  setMobileTab(t.id);
                  if (t.id === 'visuals') {
                    setGalleryActive(true);
                    onRequestFullData?.();
                  }
                  track('landing_cta_click', { cta: `mob_tab_${t.id}` });
                }}
              >
                <Icon size={13} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* ==================== FOLD 2A: INTERACTIVE FEATURE POC HUB (TAP-FIRST ON MOBILE · 4-UP ON DESKTOP) ==================== */}
        <section
          id="kp-pocs-sec"
          className={`kp-sec ${mobileTab !== 'features' ? 'kp-mob-hidden' : ''}`}
          style={{ paddingTop: 18, paddingBottom: 14 }}
          aria-label="Interactive Feature Proofs of Concept"
        >
          <div className="kp-sec-head" style={{ marginBottom: 14 }}>
            <span className="kp-sec-kicker">Live Feature POCs · Zero Backend · Tap Any Feature</span>
            <h2 className="kp-sec-title" style={{ fontSize: 'clamp(19px, 2.5vw, 28px)' }}>
              Test real NSE IPO valuations, 652 anomaly detectors &amp; self-improving ACE memory right here.
            </h2>
          </div>

          {/* Mobile Tap Pills for the 4 Flagship Features */}
          <div className="kp-fam-pills kp-mobile-only" role="tablist" aria-label="Pick a live feature POC">
            {['IPO Desk', '652 Anomalies', 'ACE Memory', 'Data & AI'].map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                role="tab"
                aria-selected={activePocIdx === idx}
                className={`kp-stage-tab ${activePocIdx === idx ? 'active' : ''}`}
                onClick={() => setActivePocIdx(idx)}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="kp-bento">
            <article className={`kp-desk-card kp-glass ${activePocIdx !== 0 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon blue">
                <Briefcase size={18} />
              </div>
              <h3>IPO Valuation &amp; Demand Desk</h3>
              <p>
                IPOs open now on NSE, QIB vs Retail demand, 1-lot cost &amp; rough allotment odds (1/Retail×), and how the last 180 days of listings have done.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ipo', action: 'open_ipo' }); onLaunchTerminal('/ipo'); }}>
                  Try /ipo <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ipo', action: 'ipogains' }); onLaunchTerminal('/ipogains'); }}>
                  Recent IPO results <ArrowRight size={11} />
                </button>
              </div>
            </article>

            <article className={`kp-desk-card kp-glass ${activePocIdx !== 1 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon up">
                <Radar size={18} />
              </div>
              <h3>652 Live Anomaly Detectors</h3>
              <p>
                13 executable families including 100 new valuation-stretch, PEAD drift, bulk-deal &amp; VCP base detectors running live over {stockCountText(panel?.universeCount)} NSE &amp; BSE stocks.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'anomalies', action: 'scan_652' }); onLaunchTerminal('/anomalies'); }}>
                  Run 652 Scan <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'anomalies', action: 'audit_stock' }); onLaunchTerminal('/anomalies BSE'); }}>
                  Audit BSE <ArrowRight size={11} />
                </button>
              </div>
            </article>

            <article className={`kp-desk-card kp-glass ${activePocIdx !== 2 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon violet">
                <Brain size={18} />
              </div>
              <h3>ACE Playbook &amp; Tool Rewiring</h3>
              <p>
                Generator → Reflector → Curator local memory: 👍/👎 feedback diagnoses misses, suggests rewired tools, and lets you chain tools in chat.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ace', action: 'inspect_ace' }); onLaunchTerminal('/ace'); }}>
                  Inspect /ace <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ace', action: 'open_studio' }); onOpenSettings('ace'); }}>
                  ACE Studio <ArrowRight size={11} />
                </button>
              </div>
            </article>

            <article className={`kp-desk-card kp-glass ${activePocIdx !== 3 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon warn">
                <Database size={18} />
              </div>
              <h3>Separate Data Setup &amp; Local AI</h3>
              <p>
                1-Tap Market Data caching (0 MB AI) stays separate from 11 optional browser models (Qwen3.5 0.8B default) with live % loader &amp; ETA.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'setup', action: 'data_1tap' }); onOpenSetup('setup'); }}>
                  1-Tap Data <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'setup', action: 'ai_models' }); onOpenSetup('artifacts'); }}>
                  11 AI Models <ArrowRight size={11} />
                </button>
              </div>
            </article>
          </div>

          <div className="kp-mobile-only" style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="kp-try-chip" onClick={() => setMobileTab('desk')}>
              Try Live Chart &amp; IPO Desk <ArrowRight size={11} />
            </button>
            <button type="button" className="kp-try-chip" onClick={() => { setMobileTab('visuals'); setGalleryActive(true); onRequestFullData?.(); }}>
              Browse charts <ArrowRight size={11} />
            </button>
            <button type="button" className="kp-try-chip" onClick={() => setShowMoreDesks((v) => !v)}>
              {showMoreDesks ? 'Hide extra desks' : 'More desks (4)'}
            </button>
          </div>
        </section>

        {/* ==================== FOLD 2B: LIVE NSE WORKSTATION (CAPSULES + IPO + WHAT-IF) ==================== */}
        <section
          id="kp-workstation-sec"
          className={`kp-hl-frame ${mobileTab !== 'desk' ? 'kp-mob-hidden' : ''}`}
          aria-label="QuantOnEdge live workstation"
        >
          <div className="kp-hl-nav">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="kp-dot up" />
              <span style={{ fontWeight: 700, fontSize: 13.5 }}>Live NSE &amp; BSE Finance Desk</span>
              <span className="kp-tablet-up" style={{ fontSize: 12, color: 'var(--kp-text-3)' }}>
                {stockCountText(panel?.universeCount)} Stocks · 652 Live Anomalies · IPO Valuation &amp; ACE AI
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal('/ipo')}>
                <Briefcase size={12} /> IPO Desk
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal('/anomalies')}>
                <Radar size={12} /> 652 Anomaly Scan
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSettings('ace')}>
                <Brain size={12} /> ACE Memory
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSetup('setup')}>
                <Database size={12} /> 1-Tap Data
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSetup('artifacts')}>
                <Cpu size={12} /> {llmStatus.state === 'ready' ? 'On-Web AI Live' : '11 AI Models'}
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal()}>
                <Terminal size={12} /> Terminal <ArrowRight size={11} />
              </button>
            </div>
          </div>

          <div className="kp-hl-grid">
            {/* LEFT PANEL: Chromeless Deferred D3 Workstation */}
            <div className="kp-hl-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="kp-kicker" style={{ color: 'var(--kp-text-2)', textTransform: 'none', letterSpacing: '0.01em', fontSize: 12 }}>
                  <span className="kp-dot blue" />
                  {heroMode === 'candles'
                    ? `${activeStock} · NSE & BSE Desk (${panel?.asOf || '740d'})`
                    : `${activeHeroMode.title} · ${panel?.asOf || '740d'}`}
                </span>
                <button
                  type="button"
                  className="kp-try-chip"
                  onClick={(e) => onTickerClick(activeStock, { x: e.clientX, y: e.clientY })}
                >
                  <Target size={12} /> {activeStock} 360°
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div className="kp-seg-nav" role="tablist" aria-label="Chart mode">
                  {HERO_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={heroMode === m.id}
                      className={heroMode === m.id ? 'active' : ''}
                      onClick={() => {
                        setHeroMode(m.id);
                        track('workstation_tab', { mode: m.id, timeframe: candleTf });
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {heroMode === 'candles' ? (
                  <div className="kp-stage-tabs" role="tablist" aria-label="Candle timeframe">
                    {(['1M', '3M', '6M', '1Y'] as const).map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        role="tab"
                        aria-selected={candleTf === tf}
                        className={`kp-stage-tab ${candleTf === tf ? 'active' : ''}`}
                        onClick={() => setCandleTf(tf)}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button type="button" className="kp-try-chip" onClick={() => onLaunchTerminal(activeHeroMode.cmd)}>
                    Open {activeHeroMode.cmd} <ArrowRight size={11} />
                  </button>
                )}
              </div>

              <div className="kp-hl-kpis tabular">
                {heroMode === 'candles' ? (
                  <>
                    <div>
                      <div className="kp-hl-kpi-l">{activeStock} Close</div>
                      <div className="kp-hl-kpi-v">₹{formatIndian(activeLtp, 2)}</div>
                    </div>
                    <div>
                      <div className="kp-hl-kpi-l">Nifty 50</div>
                      <div className="kp-hl-kpi-v">
                        {nifty ? nifty.close.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '25,921.8'}
                      </div>
                    </div>
                    <div>
                      <div className="kp-hl-kpi-l">{candleTf} Return</div>
                      <div className={`kp-hl-kpi-v ${capsuleSeries.periodReturn >= 0 ? 'tone-up' : 'tone-down'}`}>
                        {formatPct(capsuleSeries.periodReturn)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="kp-hl-kpi-l">Commands</div>
                      <div className="kp-hl-kpi-v">{catalog?.counts.commands ?? '—'}</div>
                    </div>
                    <div>
                      <div className="kp-hl-kpi-l">Visuals</div>
                      <div className="kp-hl-kpi-v">{catalog?.counts.visuals.toLocaleString('en-IN') ?? '—'}</div>
                    </div>
                    <div>
                      <div className="kp-hl-kpi-l">Compute</div>
                      <div className="kp-hl-kpi-v tone-up">
                        {llmStatus.state === 'ready' ? 'On-Edge AI Live' : gpuProbe?.supported ? 'Qwen3.5 WebGPU' : 'Local Engine'}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div style={{ flex: 1, minHeight: 285, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {heroMode === 'candles' ? (
                  capsuleSeries.points.length >= 2 ? (
                    <VizFrame
                      viz="candles"
                      height={295}
                      data={{ points: capsuleSeries.points, labelPrefix: activeStock }}
                      theme={theme}
                      chromeless
                      defer
                      onTickerClick={(sym, anchor, strict) => onTickerClick(sym, anchor, strict)}
                    />
                  ) : (
                    <div className="kp-note">Loading NSE price series…</div>
                  )
                ) : heroVizBlock && heroVizBlock.type === 'viz' ? (
                  <VizFrame
                    viz={heroVizBlock.viz}
                    height={295}
                    data={heroVizBlock.data}
                    theme={theme}
                    chromeless
                    onTickerClick={(sym, anchor, strict) => onTickerClick(sym, anchor, strict)}
                  />
                ) : heroCard?.card ? (
                  <NativeBlocks
                    blocks={heroCard.card.blocks.slice(0, 2)}
                    theme={theme}
                    onAction={(cmd) => onLaunchTerminal(cmd)}
                    onTickerClick={(sym, anchor, strict) => onTickerClick(sym, anchor, strict)}
                  />
                ) : (
                  <div className="kp-note">Rendering live interactive visual…</div>
                )}
              </div>
            </div>

            {/* RIGHT PANEL: Quick What-If & Instant Terminal Query */}
            <div className="kp-hl-panel" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
                <div className="kp-seg-nav full" role="tablist" aria-label="Quick desk mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'ask'}
                    className={rightTab === 'ask' ? 'active' : ''}
                    onClick={() => setRightTab('ask')}
                  >
                    Ask AI &amp; Scan
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'whatif'}
                    className={rightTab === 'whatif' ? 'active' : ''}
                    onClick={() => setRightTab('whatif')}
                  >
                    What-If Math
                  </button>
                </div>

                {rightTab === 'whatif' ? (
                  <>
                    <div className="kp-well-label">
                      <span>Position (Shares)</span>
                      <span className="tabular">LTP ₹{formatIndian(activeLtp, 1)}</span>
                    </div>
                    <div className="kp-well-box">
                      <input
                        type="number"
                        min={1}
                        max={100000}
                        value={quickQty}
                        onChange={(e) => setQuickQty(Math.max(1, Number(e.target.value) || 1))}
                        className="kp-well-input tabular"
                        aria-label="Share quantity"
                      />
                      <button
                        type="button"
                        className="kp-well-chip"
                        onClick={() => setStockIdx((i) => (i + 1) % HERO_STOCKS.length)}
                        title="Switch NSE stock"
                      >
                        <span className="kp-dot up" />
                        {activeStock}
                        <ChevronDown size={13} />
                      </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 0' }}>
                      <input
                        type="range"
                        min={-50}
                        max={100}
                        step={1}
                        value={quickMovePct}
                        onChange={(e) => setQuickMovePct(Number(e.target.value))}
                        className="kp-range"
                        aria-label="Hypothetical move percentage"
                      />
                      <div className="kp-well-label tabular" style={{ marginBottom: 0, fontSize: 11.5 }}>
                        <span>Scenario Move</span>
                        <strong className={quickMovePct >= 0 ? 'tone-up' : 'tone-down'}>{formatPct(quickMovePct)}</strong>
                      </div>
                    </div>

                    <div className="kp-well-label">
                      <span>Projected Value</span>
                      <span className={`tabular ${heroProj.profit >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontWeight: 600 }}>
                        {formatSignedInr(heroProj.profit, true)}
                      </span>
                    </div>
                    <div className="kp-well-box">
                      <div className="kp-well-input tabular" style={{ fontSize: 16 }}>
                        {formatInrCompact(heroProj.value)}
                      </div>
                      <img src="./icon.png" alt="QuantOnEdge" style={{ width: 24, height: 24, borderRadius: 7, objectFit: 'cover', flexShrink: 0 }} />
                    </div>

                    <button
                      type="button"
                      className="kp-btn-primary"
                      style={{ width: '100%', padding: '12px 18px', fontSize: 13.5 }}
                      onClick={() => onLaunchTerminal()}
                    >
                      Open Terminal <ArrowRight size={15} />
                    </button>

                    <div className="kp-kv-list tabular">
                      <div className="kp-kv-row">
                        <span>Target Price</span>
                        <strong>₹{formatIndian(heroProj.price, 2)}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Post-LTCG In-Hand</span>
                        <strong className={heroTax.inHand >= 0 ? 'tone-up' : 'tone-down'}>
                          {formatSignedInr(heroTax.inHand, true)}
                        </strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Visual Library</span>
                        <strong className="tone-up">{catalog ? `${catalog.counts.visuals.toLocaleString('en-IN')} visuals · ${catalog.counts.chartTypes} styles` : 'Charts and tables'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Runtime</span>
                        <strong>Local WebGPU · 0 Cloud</strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="kp-well-label">
                      <span>Ask On-Web AI or Run /Command</span>
                      <span>652 Algos · IPO Desk · ACE</span>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        onLaunchTerminal(heroQuery.trim() || undefined);
                      }}
                      style={{ display: 'flex', flexDirection: 'column', gap: 11 }}
                    >
                      <div className="kp-well-box">
                        <input
                          value={heroQuery}
                          onChange={(e) => setHeroQuery(e.target.value)}
                          placeholder="Find stealth accumulation, /anomalies BSE, or compare..."
                          className="kp-well-input"
                          style={{ fontSize: 13.5, fontWeight: 500 }}
                          aria-label="Ask QuantOnEdge"
                        />
                        <button
                          type="button"
                          className="kp-well-chip"
                          onClick={(e) => onTickerClick(activeStock, { x: e.clientX, y: e.clientY })}
                        >
                          <Target size={12} /> {activeStock}
                        </button>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {ASK_PRESETS.map((p) => (
                          <button key={p.label} type="button" className="kp-try-chip" onClick={() => onLaunchTerminal(p.cmd)}>
                            {p.label}
                          </button>
                        ))}
                      </div>

                      <button type="submit" className="kp-btn-primary" style={{ width: '100%', padding: '12px 18px', fontSize: 13.5 }}>
                        {heroQuery.trim() ? 'Run Query' : 'Open Terminal'} <ArrowRight size={15} />
                      </button>
                    </form>

                    <div className="kp-kv-list tabular">
                      <div className="kp-kv-row">
                        <span>Commands</span>
                        <strong>{catalog ? `${catalog.counts.commands}, all local` : 'All local'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Charts</span>
                        <strong>{catalog ? `${catalog.counts.visuals.toLocaleString('en-IN')} visuals · ${catalog.counts.chartTypes} styles` : 'Charts and tables'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>On-Device AI</span>
                        <strong>{llmStatus.state === 'ready' ? 'On-Edge AI Live' : gpuProbe?.supported ? 'Qwen3.5 0.8B + 10' : 'ONNX WASM Ready'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Privacy</span>
                        <strong className="tone-up">Zero Backend</strong>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== FOLD 3A: 8 FINANCE DESKS (EXPANDABLE ON MOBILE, FULL BENTO ON DESKTOP) ==================== */}
        <section id="kp-desks-sec" className={`kp-sec ${!(mobileTab === 'features' && showMoreDesks) ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-sec-head">
            <span className="kp-sec-kicker">IPO Valuation Desk · 652 Anomaly Detectors · ACE Memory · 500 Strategies</span>
            <h2 className="kp-sec-title">Research stocks, audit IPOs &amp; spot anomalies — privately in one browser tab.</h2>
          </div>

          <div className="kp-bento">
            {EIGHT_DESKS.map((desk) => {
              const Icon = desk.icon;
              return (
                <article key={desk.title} className="kp-desk-card kp-glass">
                  <div className={`kp-desk-icon ${desk.tone}`}>
                    <Icon size={18} />
                  </div>
                  <h3>{desk.title}</h3>
                  <p>{desk.desc}</p>
                  <div className="kp-desk-actions">
                    {desk.actions.map((a) => (
                      <button key={a.label} type="button" className="kp-try-chip" onClick={() => onLaunchTerminal(a.cmd)}>
                        {a.label} <ArrowRight size={11} />
                      </button>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* ==================== FOLD 3B: ON-DEMAND CHART EXPLORER (MOBILE-FIRST PREVIEW + SWIPEABLE RAIL!) ==================== */}
        <section id="kp-gallery-sec" ref={gallerySecRef} className={`kp-sec ${mobileTab !== 'visuals' ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-sec-head">
            <span className="kp-sec-kicker">Interactive Visual Library{catalog ? ` · ${catalog.counts.families} groups · ${catalog.counts.chartTypes} chart styles` : ''}</span>
            <h2 className="kp-sec-title">Anomalies, strategies and comparisons, as interactive charts and tables.</h2>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 420 }}>
              <Search size={15} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
              <input
                value={gallerySearch}
                onChange={(e) => {
                  setGallerySearch(e.target.value);
                  setGalleryLimit(60);
                  onRequestFullData?.();
                }}
                placeholder="Search #420, radar, ipo, var, optionchain..."
                style={{
                  width: '100%',
                  padding: '9px 14px 9px 38px',
                  borderRadius: 999,
                  border: '1px solid var(--kp-hairline-strong)',
                  background: 'var(--kp-well)',
                  fontSize: 13,
                  outline: 'none',
                }}
              />
            </div>
            <span className="kp-badge blue tabular">
              {catalog ? `${galleryVisuals.length.toLocaleString('en-IN')} / ${allMatchingVisuals.length.toLocaleString('en-IN')} visuals` : 'Charts and tables'}
            </span>
            <button type="button" className="kp-btn-ghost kp-tablet-up" style={{ padding: '8px 14px', fontSize: 12.5 }} onClick={onOpenPalette}>
              <Layers size={14} /> Quick Palette (⌘K)
            </button>
          </div>

          {catalog && (
            <div className="kp-fam-pills" role="tablist" aria-label="Filter visual families">
              <button
                type="button"
                className={`kp-stage-tab ${selectedFamily === 'ALL' ? 'active' : ''}`}
                onClick={() => {
                  setSelectedFamily('ALL');
                  setGalleryLimit(60);
                }}
              >
                All ({catalog.counts.visuals.toLocaleString('en-IN')})
              </button>
              {catalog.families
                .filter((f) => f.id !== 'PORTFOLIO')
                .map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`kp-stage-tab ${selectedFamily === f.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedFamily(f.id);
                    setGalleryLimit(150);
                  }}
                >
                  {f.short} ({f.total})
                </button>
              ))}
            </div>
          )}

          <div className="kp-gallery-grid">
            <div className="kp-viz-list">
              {galleryVisuals.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={`kp-viz-list-item ${selectedVisual?.id === v.id ? 'active' : ''}`}
                  onClick={() => {
                    setGalleryActive(true);
                    setSelectedVisual(v);
                    track('visual_gallery_interact', {
                      family: v.family,
                      renderer: v.renderer,
                      visual_num: v.num,
                      has_search: Boolean(gallerySearch.trim()),
                    });
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontWeight: 600, fontSize: 13 }}>
                      <span>
                        #{v.num} {v.name}
                      </span>
                      <span className={`kp-badge ${v.d3 ? 'blue' : 'violet'}`}>{v.renderer.replace('block:', '').toUpperCase()}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', marginTop: 3 }}>{v.whenToUse}</div>
                  </div>
                  <span
                    className="mono tone-blue"
                    style={{ fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0, maxWidth: 135, overflow: 'hidden', textOverflow: 'ellipsis' }}
                    title={v.command}
                  >
                    {v.command}
                  </span>
                </button>
              ))}
              {galleryVisuals.length < allMatchingVisuals.length && (
                <div style={{ display: 'flex', gap: 8, padding: '6px 2px', flexWrap: 'wrap' }}>
                  <button type="button" className="kp-try-chip" style={{ flex: 1, justifyContent: 'center', padding: '8px 12px' }} onClick={() => setGalleryLimit((n) => n + 200)}>
                    Load +200 ({(allMatchingVisuals.length - galleryVisuals.length).toLocaleString('en-IN')} left)
                  </button>
                  <button type="button" className="kp-try-chip" style={{ justifyContent: 'center', padding: '8px 12px' }} onClick={() => setGalleryLimit(allMatchingVisuals.length)}>
                    Show all {allMatchingVisuals.length.toLocaleString('en-IN')}
                  </button>
                </div>
              )}
              {!galleryVisuals.length && <div className="kp-note">No visuals matched &ldquo;{gallerySearch}&rdquo;.</div>}
            </div>

            <div className="kp-stage kp-glass">
              <div className="kp-stage-head">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span className="kp-kicker">
                    <span className="kp-dot blue" /> #{selectedVisual?.num || 1} · {selectedVisual?.familyShort || 'Visual'} ·{' '}
                    {selectedVisual?.renderer.replace('block:', '').toUpperCase()}
                  </span>
                  {selectedVisual && (
                    <button type="button" className="kp-try-chip" onClick={() => onLaunchTerminal(selectedVisual.command)}>
                      Run {selectedVisual.command} <ArrowRight size={11} />
                    </button>
                  )}
                </div>
                {selectedVisual && (
                  <div style={{ fontSize: 12.5, color: 'var(--kp-text-2)' }}>{selectedVisual.decision}</div>
                )}
              </div>

              <div className="kp-stage-body">
                {galleryCard?.card ? (
                  <>
                    <div className="kp-headline tabular" style={{ fontSize: 17.5 }}>
                      {galleryCard.card.headline}
                    </div>
                    <NativeBlocks
                      blocks={orderedGalleryBlocks}
                      theme={theme}
                      onAction={(cmd) => onLaunchTerminal(cmd)}
                      onTickerClick={(sym, anchor, strict) => onTickerClick(sym, anchor, strict)}
                    />
                  </>
                ) : (
                  <div className="kp-note">Select any visual on the left to render it live.</div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== FOLD 4: ZERO-BACKEND PRIVACY STRIP + QUICK LAUNCHER + FOOTER ==================== */}
        <section id="kp-privacy-sec" className={`kp-sec ${mobileTab !== 'privacy' ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-privacy-grid" style={{ marginBottom: 20 }}>
            <div className="kp-glass" style={{ borderRadius: 20, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <span className="kp-sec-kicker">Zero-Backend Architecture</span>
              <h2 className="kp-sec-title" style={{ fontSize: 'clamp(20px, 2.5vw, 26px)' }}>
                Private by physics, not policy.
              </h2>
              <div className="kp-kv-list">
                <div className="kp-kv-row">
                  <span><Lock size={13} className="tone-up" style={{ verticalAlign: -2, marginRight: 6 }} />Backend Servers</span>
                  <strong className="tone-up">0 · Pure Static Edge</strong>
                </div>
                <div className="kp-kv-row">
                  <span><Cpu size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />AI Runtime</span>
                  <strong>Qwen3.5 0.8B · 11 Local Models</strong>
                </div>
                <div className="kp-kv-row">
                  <span><ShieldCheck size={13} className="tone-up" style={{ verticalAlign: -2, marginRight: 6 }} />Chats &amp; Personalization</span>
                  <strong>Browser Storage Only</strong>
                </div>
                <div className="kp-kv-row">
                  <span><Lock size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />Web Search</span>
                  <strong>Only Cleaned Search Words · /web off Stops It</strong>
                </div>
              </div>
            </div>

            <div className="kp-glass" style={{ borderRadius: 20, padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="kp-sec-kicker">Live Query Redactor</span>
              <div style={{ fontSize: 13, color: 'var(--kp-text-2)' }}>
                Rupee values, phone numbers &amp; emails are stripped locally before any public lookup:
              </div>
              <input
                value={samplePii}
                onChange={(e) => setSamplePii(e.target.value)}
                aria-label="Test privacy query sanitizer"
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 12,
                  border: '1px solid var(--kp-hairline-strong)',
                  background: 'var(--kp-well)',
                  fontSize: 12.5,
                  outline: 'none',
                }}
              />
              <div className="kp-note mono tone-up" style={{ border: '1px dashed var(--kp-hairline-strong)' }}>
                {sanitizeWebQuery(samplePii) || '(empty)'}
              </div>
            </div>
          </div>

          <div className="kp-glass" style={{ borderRadius: 22, padding: '22px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
            <h2 className="kp-sec-title" style={{ fontSize: 'clamp(20px, 2.6vw, 26px)' }}>
              Explore stocks, learn strategies, or chat with private local AI right now.
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onLaunchTerminal(quickPrompt.trim() || undefined);
              }}
              style={{ display: 'flex', gap: 8, width: 'min(560px, 100%)', flexWrap: 'wrap', justifyContent: 'center' }}
            >
              <input
                value={quickPrompt}
                onChange={(e) => setQuickPrompt(e.target.value)}
                placeholder='Try "/ipo", "/anomalies", "/ace", "rewire with /dcf BSE and /var BSE"'
                style={{
                  flex: '1 1 240px',
                  padding: '11px 15px',
                  borderRadius: 999,
                  border: '1px solid var(--kp-hairline-strong)',
                  background: 'var(--kp-well)',
                  fontSize: 13.5,
                  outline: 'none',
                }}
              />
              <button type="submit" className="kp-btn-primary">
                Open Finance Desk <ArrowRight size={15} />
              </button>
            </form>
          </div>

          <footer className="kp-landing-footer">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <span>
                <strong>QuantOnEdge</strong> · <a href="https://prajax.com/" style={{ color: 'var(--kp-accent)' }}>prajax.com</a> · Private On-Edge Finance AI Desk
              </span>
              <span>Educational market analytics &amp; learning only — not investment advice.</span>
            </div>
            <AdSlot />
          </footer>
        </section>
      </div>
    </div>
  );
};
