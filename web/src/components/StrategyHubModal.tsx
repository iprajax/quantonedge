import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Copy,
  ExternalLink,
  Flame,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { loadKnowledgeBank, searchKnowledgeScreens, type KnowledgeScreen } from '../core/knowledgeBank';
import { PLAYBOOK_ENTRIES } from '../core/playbook';
import { useDialog } from './useDialog';

export type StrategyHubTab = 'screens' | 'playbook' | 'live';

interface StrategyHubModalProps {
  initialTab?: StrategyHubTab;
  onRunCommand: (cmd: string) => void;
  onClose: () => void;
}

const LIVE_SCREENERS = [
  { title: 'Steady uptrend near the high (Minervini)', cmd: '/minervini', badge: 'Trend', desc: 'Above the 50-day average, averages of 50, 150 and 200 days in order, within 15% of the 52-week high.' },
  { title: 'Calming down near the high (VCP)', cmd: '/vcp', badge: 'Calm', desc: 'Within 15% of the 52-week high, with price swings and volume shrinking.' },
  { title: 'Fresh golden cross', cmd: '/golden', badge: 'Trend', desc: 'The 50-day average rose above the 200-day in the last 20 sessions, newest first.' },
  { title: 'Short dips inside an uptrend', cmd: '/rsi2', badge: 'Dip', desc: 'Above the 200-day average after a hard fall of a day or two (2-day RSI below 10).' },
  { title: 'Best one-year return for the risk', cmd: '/sharpe1y', badge: 'Risk', desc: 'One-year return above cash, ranked against the size of the price swings (Sharpe ratio).' },
  { title: 'Rose with high delivery', cmd: '/delivleaders', badge: 'Delivery', desc: 'NSE companies that rose with at least 60% of the shares traded delivered.' },
  { title: 'Who holds index futures', cmd: '/partoi', badge: 'Derivatives', desc: 'FIIs, DIIs, brokers and clients: which hold contracts that gain from a rise, and which from a fall.' },
  { title: 'What stood out', cmd: '/tape', badge: 'Day', desc: 'Big moves, heavy volume, high delivery, large deals and filings of the latest session, stock by stock.' },
  { title: 'BSE Corporate Filings & Notices', cmd: '/bse', badge: 'BSE', desc: 'Latest exchange disclosures, board meets, outcomes & corporate actions.' },
  { title: 'Bulk Deals Tape (NSE & BSE)', cmd: '/bulktape', badge: 'Deals', desc: 'Large institutional & HNI bulk prints across NSE and BSE cash segments.' },
  { title: 'Sector Rotation RRG (4 Quadrants)', cmd: '/rrg', badge: 'Rotation', desc: 'Leading, Weakening, Lagging & Improving NSE sector indices vs Nifty 50.' },
  { title: 'Nifty & Bank Nifty Option Chain', cmd: '/optionchain NIFTY', badge: 'Options', desc: 'Open calls and puts at the strikes around the price, for the nearest expiry.' },
];

export const StrategyHubModal: React.FC<StrategyHubModalProps> = ({
  initialTab = 'screens',
  onRunCommand,
  onClose,
}) => {
  const dialog = useDialog('Strategy screens and playbook');
  const [tab, setTab] = useState<StrategyHubTab>(initialTab);
  const [screens, setScreens] = useState<KnowledgeScreen[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [theme, setTheme] = useState('ALL');
  const [limit, setLimit] = useState(40);
  const [playbookFilter, setPlaybookFilter] = useState<'all' | 'live' | 'fundamental'>('all');
  const [copiedName, setCopiedName] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadKnowledgeBank().then((bank) => {
      if (!alive) return;
      setScreens(bank.screens);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const themeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of screens) {
      for (const t of s.themes || []) {
        map.set(t, (map.get(t) || 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [screens]);

  const filteredScreens = useMemo(
    () => searchKnowledgeScreens(screens, query, theme, screens.length || 500),
    [screens, query, theme],
  );

  const visibleScreens = useMemo(() => filteredScreens.slice(0, limit), [filteredScreens, limit]);

  const filteredPlaybook = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PLAYBOOK_ENTRIES.filter((e) => {
      const runsHere = !e.needs;
      if (playbookFilter === 'live' && !runsHere) return false;
      if (playbookFilter === 'fundamental' && runsHere) return false;
      if (!q) return true;
      return `${e.name} ${e.idea} ${e.why} ${e.rules || ''} ${e.tags.join(' ')}`.toLowerCase().includes(q);
    });
  }, [query, playbookFilter]);

  const copyRule = (sc: KnowledgeScreen) => {
    navigator.clipboard?.writeText(sc.query).catch(() => {});
    setCopiedName(sc.name);
    setTimeout(() => setCopiedName((cur) => (cur === sc.name ? null : cur)), 1500);
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...dialog} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BookOpen size={17} className="tone-violet" />
            <div>
              <div className="kp-modal-title">Strategy Knowledge Bank · 500 Screens &amp; 25 Playbook Rules</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                100% browser-local NSE &amp; BSE strategy library · extracted directly from Android&rsquo;s knowledge pack
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close strategy hub">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`kp-tab-btn ${tab === 'screens' ? 'active' : ''}`} onClick={() => setTab('screens')}>
            <BookOpen size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            500 Community Screens ({screens.length || 500})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'playbook' ? 'active' : ''}`} onClick={() => setTab('playbook')}>
            <Sparkles size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            25 Playbook Rules ({PLAYBOOK_ENTRIES.length})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>
            <TrendingUp size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            Live NSE &amp; BSE Screeners ({LIVE_SCREENERS.length})
          </button>
        </div>

        <div className="kp-modal-body">
          {/* Shared Search Input for Screens & Playbook */}
          {tab !== 'live' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: '1 1 240px' }}>
                <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(40);
                  }}
                  placeholder={
                    tab === 'screens'
                      ? 'Search 500 screens: FII buying, ROCE > 20, debt free, coffee can, Piotroski, breakout...'
                      : 'Search 25 playbook rules: momentum, low volatility, magic formula, Graham, turnaround...'
                  }
                  style={{
                    width: '100%',
                    padding: '9px 12px 9px 34px',
                    borderRadius: 999,
                    border: '1px solid var(--kp-hairline-strong)',
                    background: 'var(--kp-well)',
                    fontSize: 13,
                    outline: 'none',
                  }}
                />
              </div>
              {tab === 'screens' && (
                <span className="kp-badge blue tabular">
                  {visibleScreens.length} / {filteredScreens.length} screens
                </span>
              )}
            </div>
          )}

          {/* ==================== TAB 1: 500 COMMUNITY STRATEGY SCREENS ==================== */}
          {tab === 'screens' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className={`kp-stage-tab ${theme === 'ALL' ? 'active' : ''}`}
                  onClick={() => {
                    setTheme('ALL');
                    setLimit(40);
                  }}
                >
                  All ({screens.length || 500})
                </button>
                {themeCounts.map(([t, cnt]) => (
                  <button
                    key={t}
                    type="button"
                    className={`kp-stage-tab ${theme === t ? 'active' : ''}`}
                    onClick={() => {
                      setTheme(t);
                      setLimit(60);
                    }}
                  >
                    {t} ({cnt})
                  </button>
                ))}
              </div>

              {loading ? (
                <div className="kp-note">Loading 500 community strategy screens…</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {visibleScreens.map((sc, idx) => (
                    <div key={`${sc.name}-${idx}`} className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '12px 14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13.5 }}>{sc.name}</strong>
                          {(sc.themes || []).map((t) => (
                            <span key={t} className="kp-badge violet">
                              {t}
                            </span>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button type="button" className="kp-try-chip" onClick={() => copyRule(sc)}>
                            <Copy size={11} /> {copiedName === sc.name ? 'Copied' : 'Copy Rule'}
                          </button>
                          <button
                            type="button"
                            className="kp-try-chip"
                            onClick={() => {
                              onClose();
                              onRunCommand(`/screens ${sc.name}`);
                            }}
                          >
                            Terminal <ArrowRight size={11} />
                          </button>
                          {sc.url && (
                            <a
                              href={sc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="kp-try-chip"
                              style={{ textDecoration: 'none' }}
                              title="Open reference screen on Screener.in"
                            >
                              <ExternalLink size={11} />
                            </a>
                          )}
                        </div>
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 11.5,
                          color: 'var(--kp-text-2)',
                          background: 'var(--kp-well)',
                          padding: '8px 10px',
                          borderRadius: 10,
                          border: '1px solid var(--kp-hairline)',
                          lineHeight: 1.45,
                          wordBreak: 'break-word',
                        }}
                      >
                        {sc.query}
                      </div>
                    </div>
                  ))}

                  {visibleScreens.length < filteredScreens.length && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="kp-try-chip"
                        style={{ flex: 1, justifyContent: 'center', padding: '9px 14px' }}
                        onClick={() => setLimit((n) => n + 80)}
                      >
                        Load +80 more ({filteredScreens.length - visibleScreens.length} remaining)
                      </button>
                      <button
                        type="button"
                        className="kp-try-chip"
                        style={{ justifyContent: 'center', padding: '9px 14px' }}
                        onClick={() => setLimit(filteredScreens.length)}
                      >
                        Show all {filteredScreens.length}
                      </button>
                    </div>
                  )}

                  {!visibleScreens.length && <div className="kp-note">No strategy screens matched &ldquo;{query}&rdquo;.</div>}
                </div>
              )}
            </>
          )}

          {/* ==================== TAB 2: 25 PLAYBOOK RULES ==================== */}
          {tab === 'playbook' && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className={`kp-stage-tab ${playbookFilter === 'all' ? 'active' : ''}`} onClick={() => setPlaybookFilter('all')}>
                  All ({PLAYBOOK_ENTRIES.length})
                </button>
                <button type="button" className={`kp-stage-tab ${playbookFilter === 'live' ? 'active' : ''}`} onClick={() => setPlaybookFilter('live')}>
                  Runs Live on 3Y Data ({PLAYBOOK_ENTRIES.filter((e) => !e.needs).length})
                </button>
                <button type="button" className={`kp-stage-tab ${playbookFilter === 'fundamental' ? 'active' : ''}`} onClick={() => setPlaybookFilter('fundamental')}>
                  Fundamental Factor Rules ({PLAYBOOK_ENTRIES.filter((e) => Boolean(e.needs)).length})
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredPlaybook.map((e) => (
                  <div key={e.id} className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div className="kp-verdict-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14 }}>{e.name}</strong>
                        <span className={`kp-badge ${!e.needs ? 'up' : 'violet'}`}>
                          {!e.needs ? 'Runs on 3Y NSE/BSE Data' : 'Fundamental Rulebook'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="kp-try-chip"
                          onClick={() => {
                            onClose();
                            onRunCommand(`/learn ${e.id}`);
                          }}
                        >
                          /learn {e.id} <ArrowRight size={11} />
                        </button>
                      </div>
                    </div>

                    <div style={{ fontSize: 12.5, color: 'var(--kp-text-1)' }}>{e.idea}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 12, color: 'var(--kp-text-2)' }}>
                      <div>
                        <strong style={{ color: 'var(--kp-up)' }}>Why it works:</strong> {e.why}
                      </div>
                      <div>
                        <strong style={{ color: 'var(--kp-warn)' }}>When it struggles:</strong> {e.struggles}
                      </div>
                    </div>
                    {e.rules && (
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--kp-accent)', background: 'var(--kp-well)', padding: '6px 10px', borderRadius: 8 }}>
                        Typical thresholds: {e.rules}
                      </div>
                    )}
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                      <strong>How to read:</strong> {e.read}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ==================== TAB 3: LIVE NSE & BSE SCREENERS ==================== */}
          {tab === 'live' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
              {LIVE_SCREENERS.map((sc) => (
                <button
                  key={sc.cmd}
                  type="button"
                  className="kp-starter-card"
                  style={{ textAlign: 'left', gap: 6 }}
                  onClick={() => {
                    onClose();
                    onRunCommand(sc.cmd);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 6 }}>
                    <strong style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {sc.badge === 'Wire' ? <Flame size={13} className="tone-warn" /> : <Activity size={13} className="tone-blue" />}
                      {sc.title}
                    </strong>
                    <span className="kp-badge blue">{sc.badge}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)', lineHeight: 1.4 }}>{sc.desc}</div>
                  <div className="mono tone-blue" style={{ fontSize: 11.5, marginTop: 2 }}>
                    {sc.cmd} →
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
