import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  HelpCircle,
  Newspaper,
  Radar,
  Scale,
  ShieldAlert,
  Star,
  Target,
  TrendingUp,
} from 'lucide-react';
import type { OntologySeed } from '../types';
import { ALGO_COUNT } from '../core/algoCount';
import { useDialog } from './useDialog';

interface TickerWheelProps {
  entity: OntologySeed;
  peerSymbol?: string;
  watched: boolean;
  /** False when the stock has too few closes for a trend, risk or value figure. */
  canAnalyse: boolean;
  /** An index, gold or cash fund, which has no profits to value and no sector peers. */
  fund: boolean;
  anchor?: { x: number; y: number } | null;
  onRun: (cmd: string) => void;
  onToggleWatch: (sym: string) => void;
  onClose: () => void;
}

interface SpokeAction {
  label: string;
  title: string;
  cmd: string;
  icon: React.ReactNode;
}

/**
 * 1:1 Web replication of Android's signature circular frosted Radial TickerWheel (TickerWheel.kt):
 * Opens right around the tapped/clicked coordinates with a luminous glass disc, hairline rings,
 * centered ticker hub + entity badge, and 360° radiating thin-line icon spokes.
 */
export const TickerWheel: React.FC<TickerWheelProps> = ({
  entity,
  peerSymbol,
  watched,
  canAnalyse,
  fund,
  anchor,
  onRun,
  onToggleWatch,
  onClose,
}) => {
  const [openAnim, setOpenAnim] = useState(false);
  const dialog = useDialog(`What to open for ${entity.name}`);

  useEffect(() => {
    const id = requestAnimationFrame(() => setOpenAnim(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const sym = entity.symbol || entity.shortName;
  const peer = peerSymbol && peerSymbol !== sym ? peerSymbol : sym === 'BSE' ? 'MCX' : 'BSE';

  const spokes: SpokeAction[] =
    entity.type === 'SECTOR'
      ? [
          { label: 'Sector', title: `${entity.name} Overview`, cmd: `/sector ${entity.name}`, icon: <BarChart3 size={17} /> },
          { label: 'Rotation', title: 'Sector Rotation Against the Nifty', cmd: `/rrg ${entity.name}`, icon: <Activity size={17} /> },
          { label: 'Board', title: 'All NSE Sectors Ranked', cmd: '/sectorboard', icon: <Scale size={17} /> },
          { label: 'News', title: `${entity.name} Headlines`, cmd: `/news ${entity.name}`, icon: <Newspaper size={17} /> },
          { label: 'Pulse', title: 'Market Pulse & Mood', cmd: '/pulse', icon: <TrendingUp size={17} /> },
          { label: 'Screen', title: 'Steady uptrends in it', cmd: `/minervini ${entity.name}`, icon: <Target size={17} /> },
        ]
      : entity.type === 'INDEX'
        ? [
            { label: 'Pulse', title: 'Market Pulse & Mood', cmd: '/pulse', icon: <Activity size={17} /> },
            { label: 'FII OI', title: 'Participant F&O OI', cmd: '/partoi', icon: <BarChart3 size={17} /> },
            { label: 'Chain', title: 'Option Chain OI Walls', cmd: '/optionchain NIFTY', icon: <Target size={17} /> },
            { label: 'Sectors', title: 'Sector Leaderboard', cmd: '/sectorboard', icon: <Scale size={17} /> },
            { label: 'Tape', title: 'Live Signal Tape', cmd: '/tape', icon: <TrendingUp size={17} /> },
            { label: 'News', title: 'Indian Market Headlines', cmd: '/news', icon: <Newspaper size={17} /> },
          ]
        : entity.type === 'IPO'
          ? [
              { label: 'IPO', title: 'IPO Desk & Bid Window', cmd: `/ipo ${entity.shortName}`, icon: <Target size={17} /> },
              { label: 'Demand', title: 'How Many Times It Is Subscribed', cmd: `/ipodemand ${entity.shortName}`, icon: <TrendingUp size={17} /> },
              { label: 'News', title: 'Latest IPO Headlines', cmd: `/news ${entity.shortName}`, icon: <Newspaper size={17} /> },
              { label: 'Calendar', title: 'Market Calendar', cmd: '/calendar', icon: <Calendar size={17} /> },
            ]
          : !canAnalyse
            ? [
                { label: 'Quote', title: `Latest price · ${sym}`, cmd: `/quote ${sym}`, icon: <BarChart3 size={17} /> },
                { label: 'News', title: `Latest Headlines & Filings · ${sym}`, cmd: `/news ${sym}`, icon: <Newspaper size={17} /> },
                { label: 'What if', title: `What a 10% rise would mean · ${sym}`, cmd: `/move 10 ${sym}`, icon: <TrendingUp size={17} /> },
              ]
            : [
              { label: 'Trend', title: `Technicals & Bands · ${sym}`, cmd: `/ta ${sym}`, icon: <TrendingUp size={17} /> },
              { label: `${ALGO_COUNT} Algos`, title: `Run all ${ALGO_COUNT} anomaly checks on ${sym}`, cmd: `/anomalies ${sym}`, icon: <Radar size={17} /> },
              ...(fund
                ? [
                    { label: 'Falls', title: `How deep its falls were · ${sym}`, cmd: `/drawdown ${sym}`, icon: <Target size={17} /> },
                    { label: 'Returns', title: `Returns over each period · ${sym}`, cmd: `/returns ${sym}`, icon: <BarChart3 size={17} /> },
                    { label: 'vs Nifty', title: `${sym} against the Nifty 50 over a year`, cmd: `/compare ${sym} NIFTY 1y`, icon: <Scale size={17} /> },
                  ]
                : [
                    { label: 'Worth', title: `What its price counts on · ${sym}`, cmd: `/dcf ${sym}`, icon: <Target size={17} /> },
                    { label: '9 checks', title: `Nine price and delivery checks · ${sym}`, cmd: `/fscore ${sym}`, icon: <BarChart3 size={17} /> },
                    { label: `vs ${peer}`, title: `${sym} and ${peer}, side by side`, cmd: `/deepcompare ${sym} ${peer}`, icon: <Scale size={17} /> },
                  ]),
              { label: 'VaR Risk', title: `Historical VaR Tail Risk · ${sym}`, cmd: `/var ${sym}`, icon: <ShieldAlert size={17} /> },
              { label: 'News', title: `Latest Headlines & Filings · ${sym}`, cmd: `/news ${sym}`, icon: <Newspaper size={17} /> },
              { label: 'Why?', title: `Why is ${sym} moving?`, cmd: `/why ${sym}`, icon: <HelpCircle size={17} /> },
            ];

  // Clamp wheel center cleanly inside viewport so zero spokes ever clip off-screen
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const radius = vw < 420 ? 104 : 114;
  const margin = radius + 48;
  const hasAnchor = Boolean(anchor && (anchor.x > 0 || anchor.y > 0));
  const cx = Math.max(margin, Math.min(vw - margin, hasAnchor ? anchor!.x : vw / 2));
  const cy = Math.max(margin, Math.min(vh - margin, hasAnchor ? anchor!.y : vh / 2));
  const discSize = radius * 2 + 86;

  return (
    <div
      className={`kp-radial-backdrop ${openAnim ? 'open' : ''}`}
      onClick={onClose}
      {...dialog}
    >
      {/* Frosted Circular Disc */}
      <div
        className="kp-radial-disc"
        style={{
          left: cx,
          top: cy,
          width: discSize,
          height: discSize,
          marginLeft: -discSize / 2,
          marginTop: -discSize / 2,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kp-radial-inner-ring" />

        {/* Center Glass Hub (tap to close; star toggles watchlist) */}
        <button
          type="button"
          className="kp-radial-hub"
          onClick={onClose}
          title={`${entity.name} — tap to close`}
        >
          <span className="kp-radial-sym" style={{ fontSize: sym.length > 8 ? 10 : 12 }}>
            {sym}
          </span>
          <span className="kp-radial-badge">{fund ? 'FUND' : entity.type}</span>
        </button>

        {/* Radiating 360° Spokes */}
        {spokes.map((sp, i) => {
          const angleDeg = -90 + (i * 360) / spokes.length;
          const rad = (angleDeg * Math.PI) / 180;
          const x = discSize / 2 + radius * Math.cos(rad);
          const y = discSize / 2 + radius * Math.sin(rad);
          const dx = -radius * 0.28 * Math.cos(rad);
          const dy = -radius * 0.28 * Math.sin(rad);
          return (
            <button
              key={sp.label}
              type="button"
              className="kp-radial-spoke"
              title={sp.title}
              style={
                {
                  left: x,
                  top: y,
                  transitionDelay: `${45 + i * 22}ms`,
                  '--dx': `${dx}px`,
                  '--dy': `${dy}px`,
                } as React.CSSProperties
              }
              onClick={() => {
                onRun(sp.cmd);
                onClose();
              }}
            >
              <span className="kp-radial-icon">{sp.icon}</span>
              <span className="kp-radial-lbl">{sp.label}</span>
            </button>
          );
        })}

        {/* Floating Subtle Action Bar below disc for Entity Name + Watchlist Star */}
        <div className="kp-radial-caption">
          <span>{entity.name}{!canAnalyse && ' · no price history here, only the latest close'}</span>
          {entity.type === 'STOCK' && entity.symbol && (
            <button
              type="button"
              className={`kp-radial-watch ${watched ? 'on' : ''}`}
              onClick={() => onToggleWatch(entity.symbol!)}
              title={watched ? 'Remove from local watchlist' : 'Add to local watchlist'}
            >
              <Star size={12} fill={watched ? 'currentColor' : 'none'} />
              {watched ? 'Watched' : 'Watch'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
