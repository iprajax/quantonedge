import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Brain,
  Briefcase,
  ChevronDown,
  Cpu,
  Database,
  Flame,
  Layers,
  Lock,
  Mic,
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
import { pct } from '../term/format';
import { MODEL_PRESET_LIST, type LlmStatus } from '../ai/litertEngine';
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
import { FactTiles, HexVizHero } from './HexVizHero';
import { NativeBlocks } from './NativeBlocks';
import { NumberInput } from './NumberInput';
import { AdSlot } from './AdSlot';
import { track } from '../core/telemetry';
import { ALGO_COUNT } from '../core/algoCount';
import { ipoPipeline } from '../core/ipoBooks';
import { ALGO_FAMILY_COUNT, MARKET_SCAN_DETECTORS, closesOver, type LandingCore, type PriceWindow } from '../core/landingData';
import { niceDate } from '../core/stockHistory';
import { stockCountText } from '../core/stockCount';

interface LandingPageProps {
  catalog: CatalogData | null;
  core: LandingCore | null;
  panel: MarketPanelData | null;
  /** When the data build ran (`generatedAt` of data_version.json). */
  builtAt?: string;
  /** Set when the data could not be downloaded; `onRequestFullData` tries again. */
  loadError: string | null;
  runCtx: RunContext | null;
  theme: 'dark' | 'light';
  llmStatus: LlmStatus;
  initialSection?: 'top' | 'gallery';
  onRequestFullData?: () => void;
  onToggleTheme: () => void;
  onLaunchTerminal: (initialQuery?: string) => void;
  onOpenPalette: () => void;
  onOpenSettings: (tab: 'profile' | 'ace' | 'ai') => void;
  onOpenSetup: (tab?: 'setup' | 'artifacts' | 'schedule') => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
}

interface Figure {
  l: string;
  v: string;
  tone?: string;
}

type HeroModeId = 'price' | 'ipo' | 'anomalies' | 'duel' | 'dcf' | 'partoi';

/** 202609 -> 'Sept 2026' */
const quarterName = (end: number) => new Date(Date.UTC(Math.floor(end / 100), (end % 100) - 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const HERO_MODES: { id: HeroModeId; label: string; title: string; cmd?: string }[] = [
  { id: 'price', label: 'Price', title: 'Closing prices' },
  { id: 'ipo', label: 'IPO Desk', title: 'IPO demand and recent results', cmd: '/ipo' },
  { id: 'anomalies', label: 'Anomalies', title: 'Market anomaly scan', cmd: '/anomalies' },
  { id: 'duel', label: 'Duel', title: 'RELIANCE vs HDFCBANK', cmd: '/deepcompare RELIANCE HDFCBANK' },
  { id: 'dcf', label: 'DCF', title: 'What BSE Ltd has to earn', cmd: '/dcf BSE' },
  { id: 'partoi', label: 'FII OI', title: 'Who holds index futures', cmd: '/partoi' },
];

const HERO_STOCKS = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'] as const;

const ASK_PRESETS = [
  { label: '/ipo', cmd: '/ipo' },
  { label: 'How recent IPOs did', cmd: '/ipogains' },
  { label: 'Scan the market', cmd: '/anomalies' },
  { label: 'What the chat remembers', cmd: '/ace' },
  { label: 'RELIANCE vs HDFCBANK', cmd: 'Compare Reliance vs HDFC Bank for a long-term investor' },
  { label: 'Run DCF + VaR together', cmd: 'Combine /dcf BSE and /var BSE' },
];

const AI_MODELS = MODEL_PRESET_LIST.length;

const desksOf = (counts: LandingCore['counts']) => [
  {
    title: 'IPO demand & allotment odds',
    icon: Briefcase,
    tone: 'blue',
    desc: 'Mainboard and SME issues from NSE\'s own lists: bids from institutions (QIB) and small investors, the smallest application in rupees, rough allotment odds, and how the last 180 days of listings stand against issue price.',
    actions: [
      { label: 'Open IPO Desk', cmd: '/ipo' },
      { label: 'Recent listings', cmd: '/ipogains' },
    ],
  },
  {
    title: `${ALGO_COUNT} anomaly detectors`,
    icon: Radar,
    tone: 'up',
    desc: `Each is one rule that looks for unusual price, volume or delivery in daily closing data. The market scan runs a standard set of ${MARKET_SCAN_DETECTORS}, a scan of one stock runs all ${ALGO_COUNT}, and each detector\'s own card shows how often it was right before.`,
    actions: [
      { label: 'Scan the market', cmd: '/anomalies' },
      { label: 'List of detectors', cmd: '/algos catalog' },
    ],
  },
  {
    title: 'An editable chat memory (ACE)',
    icon: Brain,
    tone: 'violet',
    desc: 'A like or dislike on an answer adds or changes a short written rule, kept in this browser. Every rule can be read, edited or deleted, and one message can run several commands together.',
    actions: [
      { label: 'See the rules', cmd: '/ace' },
      { label: 'Run two tools together', cmd: 'Combine /dcf BSE and /var BSE' },
    ],
  },
  {
    title: 'Saved data & on-device AI',
    icon: Cpu,
    tone: 'blue',
    desc: `The market data is kept in the browser for faster visits and replaced when the site has newer files. The AI chat model is optional: there are ${AI_MODELS}, the suggested one suits the device, and it runs there.`,
    actions: [
      { label: 'Mode & Setup', cmd: '/mode' },
      { label: 'Check for newer data', cmd: '/sync' },
    ],
  },
  {
    title: 'Strategies & stock screens',
    icon: BookOpen,
    tone: 'up',
    desc: `${counts?.strategies ?? 'Well-known'} ways of choosing stocks explained, such as Magic Formula, Coffee Can and Graham, with why each has worked and when it fails, and a searchable list of ${counts?.screens ?? ''} public screens from Screener.in. Most screens need years of company accounts, which the site does not hold, so they are for reading.`,
    actions: [
      { label: 'Strategies explained', cmd: '/learn' },
      { label: 'Search the screens', cmd: '/screens' },
    ],
  },
  {
    title: 'Flows, deals & filings',
    icon: Flame,
    tone: 'warn',
    desc: 'What foreign and Indian funds hold in futures and options and what they bought and sold in shares, bulk and block deals, delivery share, the F&O ban list, BSE notices and NSE company filings.',
    actions: [
      { label: 'FII / DII positions', cmd: '/partoi' },
      { label: 'Filings', cmd: '/bse' },
    ],
  },
  {
    title: 'Comparison & valuation',
    icon: Scale,
    tone: 'blue',
    desc: 'Two stocks side by side on return, risk and delivery, the earnings a share price needs at an assumed rate of growth, and nine checks of price trend, risk and delivery.',
    actions: [
      { label: 'RELIANCE vs HDFCBANK', cmd: '/deepcompare RELIANCE HDFCBANK' },
      { label: 'DCF · BSE', cmd: '/dcf BSE' },
    ],
  },
  {
    title: 'Options, risk & tax',
    icon: BarChart3,
    tone: 'violet',
    desc: 'Open calls and puts by strike, put-call ratio and max pain at the last close, how much a stock loses on a bad day, tax on a sale, and the years to a savings goal.',
    actions: [
      { label: 'Option Chain', cmd: '/optionchain NIFTY' },
      { label: 'Risk · BSE', cmd: '/var BSE' },
    ],
  },
];

const inputStyle: React.CSSProperties = {
  width: '100%',
  border: '1px solid var(--kp-hairline-strong)',
  background: 'var(--kp-well)',
  outline: 'none',
};

export const LandingPage: React.FC<LandingPageProps> = ({
  catalog,
  core,
  panel,
  builtAt,
  loadError,
  runCtx,
  theme,
  llmStatus,
  initialSection = 'top',
  onRequestFullData,
  onToggleTheme,
  onLaunchTerminal,
  onOpenPalette,
  onOpenSettings,
  onOpenSetup,
  onTickerClick,
}) => {
  // Mobile-First Feature Tap Section Switcher (keeps mobile clean & 1-tap — Desktop shows all folds!)
  const [mobileTab, setMobileTab] = useState<'features' | 'desk' | 'visuals' | 'privacy'>(
    initialSection === 'gallery' ? 'visuals' : 'features',
  );
  const [activePocIdx, setActivePocIdx] = useState<number>(0);
  const [showMoreDesks, setShowMoreDesks] = useState<boolean>(false);

  const [heroMode, setHeroMode] = useState<HeroModeId>('price');
  const [priceWindow, setPriceWindow] = useState<PriceWindow>('3M');
  const [stockIdx, setStockIdx] = useState(0);
  const [heroCard, setHeroCard] = useState<CardPayload | null>(null);
  const [rightTab, setRightTab] = useState<'whatif' | 'ask'>('ask');
  const [quickQty, setQuickQty] = useState<number>(150);
  const [quickMovePct, setQuickMovePct] = useState<number>(25);
  const [heroQuery, setHeroQuery] = useState('');

  // The chart explorer starts only when it is tapped or scrolled into view.
  const gallerySecRef = useRef<HTMLElement | null>(null);
  const [galleryActive, setGalleryActive] = useState(initialSection === 'gallery');
  const [selectedFamily, setSelectedFamily] = useState<string>('ALL');
  const [gallerySearch, setGallerySearch] = useState('');
  const [galleryLimit, setGalleryLimit] = useState(60);
  const [selectedVisual, setSelectedVisual] = useState<VisualSpec | null>(null);
  const [galleryCard, setGalleryCard] = useState<CardPayload | null>(null);

  const [samplePii, setSamplePii] = useState('sell 250 BSE worth ₹3.6 lakh? call 98765 43210 or mail me@domain.in');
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

  // Trigger Stage-2 data hydration ONLY when user taps a non-price mode or opens Visual Library
  useEffect(() => {
    if (heroMode !== 'price' || galleryActive || mobileTab === 'visuals') {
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
    setHeroCard(null);
    if (!runCtx || heroMode === 'price') return;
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

  const price = useMemo(
    () => panel && closesOver(panel.dates, panel.stocks[activeStock]?.close, priceWindow),
    [panel, activeStock, priceWindow],
  );
  const lastClose = price?.points[price.points.length - 1];

  const quickMove = lastClose && projectMove({ qty: quickQty, avgPrice: lastClose.c, ltp: lastClose.c, movePct: quickMovePct });
  const quickTax = quickMove && inHandAfterTax(quickMove.profit, quickMove.value, 'LTCG');

  const visuals = catalog?.visuals;

  const allMatchingVisuals = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    return (visuals || [])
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
  }, [visuals, selectedFamily, gallerySearch]);

  const galleryVisuals = useMemo(
    () => allMatchingVisuals.slice(0, galleryLimit),
    [allMatchingVisuals, galleryLimit],
  );

  useEffect(() => {
    if (!galleryVisuals.length) return;
    if (!selectedVisual || !galleryVisuals.some((v) => v.id === selectedVisual.id)) {
      const preferred =
        selectedFamily === 'ALL' && !gallerySearch.trim()
          ? galleryVisuals.find((v) => v.d3) || galleryVisuals[0]
          : galleryVisuals[0];
      setSelectedVisual(preferred);
    }
  }, [galleryVisuals, selectedVisual, selectedFamily, gallerySearch]);

  useEffect(() => {
    if (!galleryActive || !runCtx || !selectedVisual) return;
    let alive = true;
    setGalleryCard(null);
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

  const heroVizBlock = heroCard?.card?.blocks?.find((b) => b.type === 'viz');
  const activeHeroMode = HERO_MODES.find((m) => m.id === heroMode) || HERO_MODES[0];

  const chartCount = visuals?.length ?? core?.counts?.visuals;
  const commandCount = catalog?.commands.length ?? core?.counts?.commands;
  const scanStocks = core?.counts?.scanStocks;
  const facts = core?.facts;
  const desks = desksOf(core?.counts);
  const pricesOf = panel ? niceDate(panel.asOf) : '—';
  const ipoMain = facts?.ipo?.stats.Mainboard;
  const ipoSme = facts?.ipo?.stats.SME;
  const ipoNow = facts?.ipo && ipoPipeline({ ipo: { ...facts.ipo, listed: [] } } as unknown as LiveFeedsData);
  const ipoShown = ipoNow && [...ipoNow.open, ...ipoNow.awaiting].filter((b) => b.demand?.total != null).slice(0, 3);
  const aiStatus = llmStatus.state === 'ready' ? 'Loaded on this device' : 'Optional · not loaded';

  const oneYear = (sym: string): Figure => {
    const r = panel && closesOver(panel.dates, panel.stocks[sym]?.close, '1Y');
    return { l: `${sym} 1Y return`, v: r ? pct(r.returnPct) : '—', tone: r ? (r.returnPct < 0 ? 'tone-down' : 'tone-up') : '' };
  };
  const nifty = panel?.indices['Nifty 50'];
  const figures: Record<HeroModeId, Figure[]> = {
    price: [
      { l: `${activeStock} close`, v: lastClose ? `₹${formatIndian(lastClose.c, 2)}` : '—' },
      { l: 'Nifty 50', v: nifty ? nifty.close.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '—' },
      {
        l: price ? `Since ${niceDate(price.points[0].t)}` : `${priceWindow} return`,
        v: price ? pct(price.returnPct) : '—',
        tone: price ? (price.returnPct < 0 ? 'tone-down' : 'tone-up') : '',
      },
    ],
    ipo: [
      { l: 'Open for bids', v: ipoNow ? String(ipoNow.open.length) : '—' },
      { l: 'Waiting to list', v: ipoNow ? String(ipoNow.awaiting.length) : '—' },
      { l: 'Main board above issue price', v: ipoMain ? `${ipoMain.aboveIssue} of ${ipoMain.count}` : '—' },
    ],
    anomalies: [
      { l: 'Detectors run', v: `${MARKET_SCAN_DETECTORS} of ${ALGO_COUNT}` },
      { l: 'NSE stocks checked', v: scanStocks ? scanStocks.toLocaleString('en-IN') : '—' },
      { l: 'Closing prices of', v: pricesOf },
    ],
    duel: [oneYear('RELIANCE'), oneYear('HDFCBANK'), { l: 'Closing prices of', v: pricesOf }],
    dcf: [oneYear('BSE'), { l: facts?.results ? `Profit, quarter to ${quarterName(facts.results.quarter)}` : 'Company results', v: facts?.results ? `₹${Math.round(facts.results.profitCr).toLocaleString('en-IN')} crore` : '—' }, { l: 'Closing prices of', v: pricesOf }],
    partoi: [
      { l: 'FII index futures, long', v: facts?.fiiFutures ? `${facts.fiiFutures.longPct}%` : '—' },
      { l: 'FII net contracts', v: facts?.fiiFutures ? formatIndian(facts.fiiFutures.net) : '—' },
      { l: 'Positions of', v: facts?.fiiFutures ? niceDate(facts.fiiFutures.date) : '—' },
    ],
  };

  const retry = (
    <button type="button" className="kp-try-chip" onClick={onRequestFullData}>
      Try again
    </button>
  );

  return (
    <div className="kp-landing">
      <HexVizHero
        visuals={visuals}
        core={core}
        panel={panel}
        builtAt={builtAt}
        loadError={loadError}
        chartCount={chartCount}
        deskCount={desks.length}
        runCtx={runCtx}
        theme={theme}
        onRequestFullData={onRequestFullData}
        onToggleTheme={onToggleTheme}
        onLaunchTerminal={onLaunchTerminal}
        onOpenPalette={onOpenPalette}
        onTickerClick={onTickerClick}
      />

      <div className="kp-container">
        {facts?.fiiFutures && facts.foBan && ipoNow && (
          <FactTiles
            className="three"
            onRun={onLaunchTerminal}
            facts={[
              {
                label: `FII index futures · ${niceDate(facts.fiiFutures.date)}`,
                value: `${facts.fiiFutures.longPct}% long`,
                note: `net ${formatIndian(facts.fiiFutures.net)} contracts`,
                cmd: '/partoi',
              },
              {
                label: `F&O ban list · for ${niceDate(facts.foBan.date)}`,
                value: facts.foBan.symbols.length ? facts.foBan.symbols.slice(0, 2).join(', ') : 'No stock',
                note: facts.foBan.symbols.length > 2 ? `and ${facts.foBan.symbols.length - 2} more` : 'no new F&O positions while on it',
                cmd: '/foban',
              },
              {
                label: `NSE IPOs · list of ${niceDate(facts.ipo!.asOf)}`,
                value: ipoNow.open.length ? `${ipoNow.open.length} open for bids` : 'None open for bids',
                note: `${ipoNow.upcoming.length} coming up · ${ipoNow.awaiting.length} waiting to list`,
                cmd: '/ipo',
              },
            ]}
          />
        )}

        {/* ==================== MOBILE-FIRST STICKY FEATURE TAP BAR (App-like 1-Tap Navigation on Phones!) ==================== */}
        <nav className="kp-mob-tabbar" aria-label="Mobile landing sections" role="tablist">
          {(
            [
              { id: 'features', label: 'Features', icon: Radar },
              { id: 'desk', label: 'Desk', icon: Activity },
              { id: 'visuals', label: 'Charts', icon: Layers },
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
          aria-label="Main features"
        >
          <div className="kp-sec-head" style={{ marginBottom: 14 }}>
            <span className="kp-sec-kicker">Start here</span>
            <h2 className="kp-sec-title" style={{ fontSize: 'clamp(19px, 2.5vw, 28px)' }}>
              IPO results, {ALGO_COUNT} pattern detectors, an editable chat memory &amp; market data saved in the browser.
            </h2>
          </div>

          {/* Mobile Tap Pills for the 4 Flagship Features */}
          <div className="kp-fam-pills kp-mobile-only" role="tablist" aria-label="Pick a feature">
            {['IPO Desk', 'Anomalies', 'Memory', 'Data & AI'].map((lbl, idx) => (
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

          <div className="kp-bento one-at-a-time">
            <article className={`kp-desk-card kp-glass ${activePocIdx !== 0 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon blue">
                <Briefcase size={18} />
              </div>
              <h3>IPO demand &amp; results</h3>
              {ipoNow && ipoShown && facts?.ipo ? (
                <div className="kp-kv-list tabular">
                  {ipoShown.map((b) => (
                    <div key={b.symbol} className="kp-kv-row">
                      <span>{b.name.replace(/\s+(Limited|Ltd\.?)$/i, '')}</span>
                      <strong>{b.demand!.total}×</strong>
                    </div>
                  ))}
                  {ipoMain && (
                    <div className="kp-kv-row">
                      <span>Main board above issue</span>
                      <strong>{ipoMain.aboveIssue} of {ipoMain.count}</strong>
                    </div>
                  )}
                  {ipoSme && (
                    <div className="kp-kv-row">
                      <span>SME above issue</span>
                      <strong>{ipoSme.aboveIssue} of {ipoSme.count}</strong>
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>
                    {ipoShown.length > 0 && `× is times subscribed${ipoNow.open.length ? ' so far' : '; bidding has closed'}. `}
                    Last 180 days of listings, prices of {niceDate(facts.ipo.pricesAsOf)}
                    {ipoMain && ipoSme && `: median ${pct(ipoMain.medianNow)} main board, ${pct(ipoSme.medianNow)} SME`}.
                  </div>
                </div>
              ) : (
                <p>{desks[0].desc}</p>
              )}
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
              <h3>{ALGO_COUNT} anomaly detectors</h3>
              <p>
                Rules in {ALGO_FAMILY_COUNT} families that look for unusual price, volume and delivery. The market scan runs {MARKET_SCAN_DETECTORS} of them over{' '}
                {scanStocks ? `${scanStocks.toLocaleString('en-IN')} NSE stocks` : 'the larger NSE stocks'} on closing prices{panel ? ` of ${pricesOf}` : ''}; a scan of one stock runs all {ALGO_COUNT}.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'anomalies', action: 'scan_market' }); onLaunchTerminal('/anomalies'); }}>
                  Scan the market <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'anomalies', action: 'audit_stock' }); onLaunchTerminal('/anomalies BSE'); }}>
                  All {ALGO_COUNT} on BSE Ltd <ArrowRight size={11} />
                </button>
              </div>
            </article>

            <article className={`kp-desk-card kp-glass ${activePocIdx !== 2 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon violet">
                <Brain size={18} />
              </div>
              <h3>An editable chat memory</h3>
              <p>
                A thumbs up or thumbs down on an answer adds or changes a short written rule that the chat follows. The rules stay in this browser, and each can be edited or deleted.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ace', action: 'inspect_ace' }); onLaunchTerminal('/ace'); }}>
                  See the rules <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'ace', action: 'open_studio' }); onOpenSettings('ace'); }}>
                  Edit them <ArrowRight size={11} />
                </button>
              </div>
            </article>

            <article className={`kp-desk-card kp-glass ${activePocIdx !== 3 ? 'kp-mob-hidden' : ''}`}>
              <div className="kp-desk-icon warn">
                <Database size={18} />
              </div>
              <h3>Saved data &amp; on-device AI</h3>
              <p>
                Prices, flows and IPO data are kept in the browser and downloaded again only when the site has newer files. The {AI_MODELS} AI chat models are optional; every command works without one.
              </p>
              <div className="kp-desk-actions">
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'setup', action: 'data_1tap' }); onOpenSetup('setup'); }}>
                  Save the data <ArrowRight size={11} />
                </button>
                <button type="button" className="kp-try-chip" onClick={() => { track('poc_card_click', { poc: 'setup', action: 'ai_models' }); onOpenSetup('artifacts'); }}>
                  {AI_MODELS} AI Models <ArrowRight size={11} />
                </button>
              </div>
            </article>
          </div>

          <p className="kp-limits">
            QuantOnEdge works with figures published after each trading day: daily prices, dividends and the quarterly results companies file with NSE. It has no prices of single
            minutes or hours, no shareholding and no insider trades by company. A card that needs one of these says so.
          </p>

          <div className="kp-mobile-only" style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="kp-try-chip" onClick={() => setMobileTab('desk')}>
              Price charts &amp; What-If <ArrowRight size={11} />
            </button>
            <button type="button" className="kp-try-chip" onClick={() => { setMobileTab('visuals'); setGalleryActive(true); onRequestFullData?.(); }}>
              Browse {chartCount ? `${chartCount.toLocaleString('en-IN')} ` : ''}charts <ArrowRight size={11} />
            </button>
            <button type="button" className="kp-try-chip" onClick={() => setShowMoreDesks((v) => !v)}>
              {showMoreDesks ? 'Hide extra desks' : `More desks (${desks.length})`}
            </button>
          </div>
        </section>

        {/* ==================== FOLD 2B: WORKSTATION (PRICES + IPO + WHAT-IF) ==================== */}
        <section
          id="kp-workstation-sec"
          className={`kp-hl-frame ${mobileTab !== 'desk' ? 'kp-mob-hidden' : ''}`}
          aria-label="Finance desk"
        >
          <div className="kp-hl-nav">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="kp-dot up" />
              <span style={{ fontWeight: 700, fontSize: 13.5 }}>NSE &amp; BSE Finance Desk</span>
              <span className="kp-tablet-up" style={{ fontSize: 12, color: 'var(--kp-text-3)' }}>
                {stockCountText(panel?.universeCount)} stocks{panel ? ` · closing prices of ${pricesOf}` : ''}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal('/ipo')}>
                <Briefcase size={12} /> IPO Desk
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal('/anomalies')}>
                <Radar size={12} /> Scan the market
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSettings('ace')}>
                <Brain size={12} /> Memory
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSetup('setup')}>
                <Database size={12} /> Save data
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpenSetup('artifacts')}>
                <Cpu size={12} /> {llmStatus.state === 'ready' ? 'AI loaded' : `${AI_MODELS} AI Models`}
              </button>
              <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => onLaunchTerminal()}>
                <Terminal size={12} /> Terminal <ArrowRight size={11} />
              </button>
            </div>
          </div>

          <div className="kp-hl-grid">
            {/* LEFT PANEL: charts */}
            <div className="kp-hl-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="kp-kicker" style={{ color: 'var(--kp-text-2)', textTransform: 'none', letterSpacing: '0.01em', fontSize: 12 }}>
                  <span className="kp-dot blue" />
                  {heroMode === 'price' ? `${activeStock} · ${activeHeroMode.title}` : activeHeroMode.title}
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
                        track('workstation_tab', { mode: m.id, timeframe: priceWindow });
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {heroMode === 'price' ? (
                  <div className="kp-stage-tabs" role="tablist" aria-label="Period">
                    {(['1M', '3M', '6M', '1Y'] as const).map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        role="tab"
                        aria-selected={priceWindow === tf}
                        className={`kp-stage-tab ${priceWindow === tf ? 'active' : ''}`}
                        onClick={() => setPriceWindow(tf)}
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
                {figures[heroMode].map((f) => (
                  <div key={f.l}>
                    <div className="kp-hl-kpi-l">{f.l}</div>
                    <div className={`kp-hl-kpi-v ${f.tone || ''}`}>{f.v}</div>
                  </div>
                ))}
              </div>

              <div style={{ flex: 1, minHeight: 285, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {loadError && (heroMode === 'price' ? !price : !runCtx) ? (
                  <div className="kp-note">Prices could not load. {retry}</div>
                ) : heroMode === 'price' ? (
                  price ? (
                    <VizFrame
                      viz="history"
                      height={275}
                      data={{ yLabel: 'Close (₹)', points: price.points }}
                      theme={theme}
                      chromeless
                      defer
                      caption={`Daily closes, ${niceDate(price.points[0].t)} to ${pricesOf}. High and Low are the highest and lowest close, not the day's trading range.`}
                      onTickerClick={(sym, anchor, strict) => onTickerClick(sym, anchor, strict)}
                    />
                  ) : (
                    <div className="kp-note">{panel ? `There are no closing prices for ${activeStock} in the data.` : 'Loading prices…'}</div>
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
                  <div className="kp-note">{heroCard?.error || `Drawing ${activeHeroMode.cmd}…`}</div>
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
                    Ask
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'whatif'}
                    className={rightTab === 'whatif' ? 'active' : ''}
                    onClick={() => setRightTab('whatif')}
                  >
                    What-If
                  </button>
                </div>

                {rightTab === 'whatif' ? (
                  <>
                    <div className="kp-well-label">
                      <span>Shares</span>
                      <span className="tabular">{lastClose ? `Close ₹${formatIndian(lastClose.c, 2)} · ${niceDate(lastClose.t)}` : '—'}</span>
                    </div>
                    <div className="kp-well-box">
                      <NumberInput
                        value={quickQty}
                        onChange={setQuickQty}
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
                        <span>If the price moves</span>
                        <strong className={quickMovePct >= 0 ? 'tone-up' : 'tone-down'}>{formatPct(quickMovePct)}</strong>
                      </div>
                    </div>

                    <div className="kp-well-label">
                      <span>Value then</span>
                      {quickMove && (
                        <span className={`tabular ${quickMove.profit >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontWeight: 600 }}>
                          {formatSignedInr(quickMove.profit, true)}
                        </span>
                      )}
                    </div>
                    <div className="kp-well-box">
                      <div className="kp-well-input tabular" style={{ fontSize: 16 }}>
                        {quickMove ? formatInrCompact(quickMove.value) : loadError ? 'Prices could not load' : 'Loading price…'}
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
                        <span>Share price then</span>
                        <strong>{quickMove ? `₹${formatIndian(quickMove.price, 2)}` : '—'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>After charges &amp; long-term tax</span>
                        <strong className={quickTax ? (quickTax.inHand >= 0 ? 'tone-up' : 'tone-down') : ''}>
                          {quickTax ? formatSignedInr(quickTax.inHand, true) : '—'}
                        </strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="kp-well-label">
                      <span>Ask a question or type a /command</span>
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
                          placeholder="Which IPOs are open? or /anomalies BSE"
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
                        <strong>{commandCount?.toLocaleString('en-IN') ?? '—'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Charts</span>
                        <strong>{chartCount?.toLocaleString('en-IN') ?? '—'}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>AI chat model</span>
                        <strong>{aiStatus}</strong>
                      </div>
                      <div className="kp-kv-row">
                        <span>Saved chats</span>
                        <strong>In this browser only</strong>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== FOLD 3A: FINANCE DESKS (EXPANDABLE ON MOBILE, FULL BENTO ON DESKTOP) ==================== */}
        <section id="kp-desks-sec" className={`kp-sec ${!(mobileTab === 'features' && showMoreDesks) ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-sec-head">
            <span className="kp-sec-kicker">All desks</span>
            <h2 className="kp-sec-title">Stock research, IPOs &amp; strategies explained, in one browser tab.</h2>
          </div>

          <div className="kp-bento">
            {desks.map((desk) => {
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

        {/* ==================== FOLD 3B: CHART EXPLORER (MOBILE-FIRST PREVIEW + SWIPEABLE RAIL!) ==================== */}
        <section id="kp-gallery-sec" ref={gallerySecRef} className={`kp-sec ${mobileTab !== 'visuals' ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-sec-head">
            <span className="kp-sec-kicker">Chart library</span>
            <h2 className="kp-sec-title">Every chart and table, beside the command that draws it.</h2>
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
                placeholder="Search ipo, risk, option chain, #420"
                aria-label="Search charts"
                style={{ ...inputStyle, padding: '9px 14px 9px 38px', borderRadius: 999, fontSize: 13 }}
              />
            </div>
            <span className="kp-badge blue tabular">
              {catalog
                ? `${galleryVisuals.length.toLocaleString('en-IN')} of ${allMatchingVisuals.length.toLocaleString('en-IN')} charts`
                : chartCount
                  ? `${chartCount.toLocaleString('en-IN')} charts`
                  : 'Charts'}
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
                All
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
              {!galleryVisuals.length && (
                <div className="kp-note">
                  {catalog ? (
                    <>No charts matched &ldquo;{gallerySearch}&rdquo;.</>
                  ) : loadError ? (
                    <>The chart library could not load. {retry}</>
                  ) : (
                    'Loading the chart library…'
                  )}
                </div>
              )}
            </div>

            <div className="kp-stage kp-glass">
              <div className="kp-stage-head">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span className="kp-kicker">
                    <span className="kp-dot blue" />
                    {selectedVisual
                      ? ` #${selectedVisual.num} · ${selectedVisual.familyShort} · ${selectedVisual.renderer.replace('block:', '').toUpperCase()}`
                      : ' Chart preview'}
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
                  <div className="kp-note">
                    {galleryCard?.error ||
                      (loadError && !runCtx ? (
                        <>The market data could not load. {retry}</>
                      ) : selectedVisual ? (
                        `Drawing ${selectedVisual.command}…`
                      ) : visuals ? (
                        'Pick a chart from the list to see it here.'
                      ) : (
                        'Loading the chart library…'
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== FOLD 4: PRIVACY + QUICK LAUNCHER ==================== */}
        <section id="kp-privacy-sec" className={`kp-sec ${mobileTab !== 'privacy' ? 'kp-mob-hidden' : ''}`}>
          <div className="kp-privacy-grid" style={{ marginBottom: 20 }}>
            <div className="kp-glass" style={{ borderRadius: 20, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <span className="kp-sec-kicker">Privacy</span>
              <h2 className="kp-sec-title" style={{ fontSize: 'clamp(20px, 2.5vw, 26px)' }}>
                Chats, notes and the watchlist stay in this browser.
              </h2>
              <div className="kp-kv-list">
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><ShieldCheck size={13} className="tone-up" style={{ verticalAlign: -2, marginRight: 6 }} />Account</span>
                  <strong>None · QuantOnEdge has no server that stores visitors&rsquo; data</strong>
                </div>
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><Cpu size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />AI chat model</span>
                  <strong>Runs on the device, only after it is loaded there</strong>
                </div>
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><Search size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />Web search</span>
                  <strong>Sends cleaned search words · /web off stops it</strong>
                </div>
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><Mic size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />Microphone</span>
                  <strong>Off until tapped · heard by the browser&rsquo;s own speech service</strong>
                </div>
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><Activity size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />Usage counts</span>
                  <strong>By Google Analytics · never the question or the stock</strong>
                </div>
                <div className="kp-kv-row">
                  <span style={{ flexShrink: 0 }}><Zap size={13} className="tone-blue" style={{ verticalAlign: -2, marginRight: 6 }} />Ads</span>
                  <strong>Google AdSense</strong>
                </div>
              </div>
            </div>

            <div className="kp-glass" style={{ borderRadius: 20, padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="kp-sec-kicker">What a web search sends</span>
              <div style={{ fontSize: 13, color: 'var(--kp-text-2)' }}>
                Rupee amounts, phone numbers, PAN and email addresses are taken out in the browser first. Any text typed here shows what is left:
              </div>
              <input
                value={samplePii}
                onChange={(e) => setSamplePii(e.target.value)}
                aria-label="Text to clean"
                style={{ ...inputStyle, padding: '9px 12px', borderRadius: 12, fontSize: 12.5 }}
              />
              <div className="kp-note mono tone-up" style={{ border: '1px dashed var(--kp-hairline-strong)' }}>
                {sanitizeWebQuery(samplePii) || '(empty)'}
              </div>
            </div>
          </div>

          <div className="kp-glass" style={{ borderRadius: 22, padding: '22px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
            <h2 className="kp-sec-title" style={{ fontSize: 'clamp(20px, 2.6vw, 26px)' }}>
              Look up a stock or ask a question.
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
                placeholder='Try "/ipo", "/anomalies" or "how did SBIN do this year"'
                aria-label="Question or command"
                style={{ ...inputStyle, width: 'auto', flex: '1 1 240px', padding: '11px 15px', borderRadius: 999, fontSize: 13.5 }}
              />
              <button type="submit" className="kp-btn-primary">
                Open Finance Desk <ArrowRight size={15} />
              </button>
            </form>
          </div>
        </section>

        <footer className="kp-landing-footer">
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <span>
              <strong>QuantOnEdge</strong> · <a href="https://prajax.com/" style={{ color: 'var(--kp-accent)' }}>prajax.com</a>
            </span>
            <span>For learning and research only. Not investment advice.</span>
          </div>
          <AdSlot />
        </footer>
      </div>
    </div>
  );
};
