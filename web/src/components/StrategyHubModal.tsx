import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Copy, ExternalLink, Search, Sparkles, TrendingUp, X } from 'lucide-react';
import type { CatalogData, LiveFeedsData, MarketPanelData } from '../types';
import type { UniverseIndex } from '../core/universeLoader';
import { findScreens, loadKnowledgeBank, type KnowledgeBankData, type KnowledgeScreen } from '../core/knowledgeBank';
import { PLAYBOOK_ENTRIES } from '../core/playbook';
import { PRICE_RULES, RULE_BY_ID, YEAR_LIMITS, matchesOn, ruleData, ruleYear, yearSpan, type RuleYear } from '../core/strategyRules';
import { pct } from '../term/format';
import { useDialog } from './useDialog';

export type StrategyHubTab = 'screens' | 'playbook' | 'live';

interface StrategyHubModalProps {
  panel: MarketPanelData | null;
  feeds: LiveFeedsData | null;
  universe?: UniverseIndex | null;
  catalog: CatalogData | null;
  initialTab?: StrategyHubTab;
  onRunCommand: (cmd: string) => void;
  onClose: () => void;
}

/** Ready-made lists elsewhere in the site. Each one's own help text says what it shows. */
const READY_LISTS: [title: string, command: string][] = [
  ['Steady uptrend near the high (Minervini)', '/minervini'],
  ['Calming down near the high (VCP)', '/vcp'],
  ['Fresh golden cross', '/golden'],
  ['Short dips inside an uptrend', '/rsi2'],
  ['Best one-year return for the risk', '/sharpe1y'],
  ['Rose with high delivery', '/delivleaders'],
  ['Who holds index futures', '/partoi'],
  ['What stood out', '/tape'],
  ['BSE filings and notices', '/bse'],
  ['Bulk deals', '/bulktape'],
  ['Sector rotation', '/rrg'],
  ['Nifty option chain', '/optionchain NIFTY'],
];

const FIRST = 40;
const PILL_INPUT: React.CSSProperties = { width: '100%', padding: '9px 12px 9px 34px', borderRadius: 999, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 13, outline: 'none' };

/** What each strategy that runs here picks today, and what it made over the past year. */
interface Result {
  today: number;
  year: RuleYear | null;
}

export const StrategyHubModal: React.FC<StrategyHubModalProps> = ({ panel, feeds, universe, catalog, initialTab = 'screens', onRunCommand, onClose }) => {
  const dialog = useDialog('Strategy screens and playbook');
  const [tab, setTab] = useState<StrategyHubTab>(initialTab);
  const [bank, setBank] = useState<KnowledgeBankData | null>(null);
  const [query, setQuery] = useState('');
  const [theme, setTheme] = useState('ALL');
  const [limit, setLimit] = useState(FIRST);
  const [playbookFilter, setPlaybookFilter] = useState<'all' | 'here' | 'accounts'>('all');
  const [copiedName, setCopiedName] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});

  useEffect(() => {
    let alive = true;
    void loadKnowledgeBank().then((b) => alive && setBank(b));
    return () => {
      alive = false;
    };
  }, []);

  // One strategy at a time, so the window stays usable while the year of each is worked out.
  useEffect(() => {
    if (tab !== 'playbook' || !panel || Object.keys(results).length === PRICE_RULES.length) return undefined;
    let alive = true;
    void (async () => {
      const data = ruleData(panel, feeds, universe);
      for (const rule of PRICE_RULES.filter((r) => !results[r.id])) {
        await new Promise((done) => setTimeout(done));
        if (!alive) return;
        const result = { today: Math.min(rule.hold, matchesOn(rule, data).length), year: ruleYear(rule, data) };
        setResults((prev) => ({ ...prev, [rule.id]: result }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [tab, panel, feeds, universe]);

  const screens = bank?.screens || [];
  const themeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of screens.flatMap((s) => s.themes)) map.set(t, (map.get(t) || 0) + 1);
    return [...map].sort((a, b) => b[1] - a[1]);
  }, [screens]);

  const found = useMemo(() => {
    const pool = theme === 'ALL' ? screens : screens.filter((s) => s.themes.includes(theme));
    return query.trim() ? findScreens(pool, query) : { hits: pool, all: true, unknown: [] };
  }, [screens, query, theme]);

  const playbook = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return PLAYBOOK_ENTRIES.filter((e) => {
      if (playbookFilter !== 'all' && (playbookFilter === 'accounts') !== Boolean(e.needs)) return false;
      const text = `${e.id} ${e.name} ${e.idea} ${e.why} ${e.rules} ${e.tags.join(' ')}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [query, playbookFilter]);

  const copyRule = (sc: KnowledgeScreen) => {
    navigator.clipboard?.writeText(sc.query).catch(() => {});
    setCopiedName(sc.name);
    setTimeout(() => setCopiedName((cur) => (cur === sc.name ? null : cur)), 1500);
  };
  const launch = (cmd: string) => {
    onClose();
    onRunCommand(cmd);
  };
  const pickTheme = (t: string) => {
    setTheme(t);
    setLimit(FIRST);
  };
  const withYear = Object.values(results).find((r) => r.year)?.year;
  const accountsOnly = PLAYBOOK_ENTRIES.filter((e) => e.needs).length;

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...dialog} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <BookOpen size={17} className="tone-violet" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div className="kp-modal-title">Stock screens and strategies</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                Screens to read and open on Screener.in, and {PLAYBOOK_ENTRIES.length} strategies explained, {PRICE_RULES.length} of which run here
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close screens and strategies">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {([['screens', BookOpen, `Community screens (${bank ? screens.length : '…'})`], ['playbook', Sparkles, `Strategies (${PLAYBOOK_ENTRIES.length})`], ['live', TrendingUp, `Ready-made lists (${READY_LISTS.length})`]] as const).map(([id, Icon, label]) => (
            <button key={id} type="button" className={`kp-tab-btn ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              <Icon size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              {label}
            </button>
          ))}
        </div>

        <div className="kp-modal-body">
          {tab !== 'live' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: '1 1 240px' }}>
                <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(FIRST);
                  }}
                  aria-label={tab === 'screens' ? 'Search the screens' : 'Search the strategies'}
                  placeholder={tab === 'screens' ? 'Search: low debt, ROCE, promoter holding, Piotroski' : 'Search: momentum, low volatility, Graham'}
                  style={PILL_INPUT}
                />
              </div>
              {tab === 'screens' && bank && (
                <span className="kp-badge blue tabular">
                  {found.hits.length > limit ? `${limit} of ${found.hits.length}` : found.hits.length} {found.hits.length === 1 ? 'screen' : 'screens'}
                </span>
              )}
            </div>
          )}

          {/* ==================== Community screens ==================== */}
          {tab === 'screens' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {bank && ([['ALL', screens.length], ...themeCounts] as [string, number][]).map(([t, n]) => (
                  <button key={t} type="button" className={`kp-stage-tab ${theme === t ? 'active' : ''}`} onClick={() => pickTheme(t)}>
                    {t === 'ALL' ? 'All' : t} ({n})
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 12, color: 'var(--kp-text-3)' }}>
                {bank
                  ? `${bank.count} screens that people have saved on Screener.in${bank.count > screens.length ? `; the ${bank.count - screens.length} that repeat another's rule are left out` : ''}. Most need years of company accounts, so they run there and not here.`
                  : 'Loading the screens…'}
              </div>
              {found.unknown.length > 0 && <div className="kp-note">No screen here mentions {found.unknown.map((w) => `“${w}”`).join(', ')}.</div>}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {found.hits.slice(0, limit).map((sc) => (
                  <div key={sc.url || sc.name + sc.query} className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '12px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5, overflowWrap: 'anywhere' }}>{sc.name}</strong>
                        {sc.themes.map((t) => (
                          <span key={t} className="kp-badge violet">{t}</span>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button type="button" className="kp-try-chip" onClick={() => copyRule(sc)}>
                          <Copy size={11} /> {copiedName === sc.name ? 'Copied' : 'Copy rule'}
                        </button>
                        {sc.url && (
                          <a href={sc.url} target="_blank" rel="noopener noreferrer" className="kp-try-chip" style={{ textDecoration: 'none' }}>
                            Open on Screener.in <ExternalLink size={11} />
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--kp-text-2)', background: 'var(--kp-well)', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--kp-hairline)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                      {sc.query}
                    </div>
                  </div>
                ))}
                {found.hits.length > limit && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="kp-try-chip" style={{ flex: 1, justifyContent: 'center', padding: '9px 14px' }} onClick={() => setLimit((n) => n + 80)}>
                      Show more ({found.hits.length - limit} left)
                    </button>
                    <button type="button" className="kp-try-chip" style={{ justifyContent: 'center', padding: '9px 14px' }} onClick={() => setLimit(found.hits.length)}>
                      Show all {found.hits.length}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==================== The strategies ==================== */}
          {tab === 'playbook' && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {([['all', `All (${PLAYBOOK_ENTRIES.length})`], ['here', `Run here on prices (${PRICE_RULES.length})`], ['accounts', `Need company accounts (${accountsOnly})`]] as const).map(([id, label]) => (
                  <button key={id} type="button" className={`kp-stage-tab ${playbookFilter === id ? 'active' : ''}`} onClick={() => setPlaybookFilter(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {withYear && playbookFilter !== 'accounts' && (
                <div style={{ fontSize: 12, color: 'var(--kp-text-3)', lineHeight: 1.5 }}>
                  Results are from {yearSpan(withYear)}. All leading stocks together made {pct(withYear.all[withYear.all.length - 1] - 100)}
                  {withYear.nifty ? ` and the Nifty 50 ${pct(withYear.nifty[withYear.nifty.length - 1] - 100)}` : ''}. {YEAR_LIMITS}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {playbook.map((e) => {
                  const rule = RULE_BY_ID.get(e.id);
                  const result = results[e.id];
                  const made = result?.year && result.year.rule[result.year.rule.length - 1] - 100;
                  return (
                    <div key={e.id} className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                      <div className="kp-verdict-head" style={{ flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{e.name}</strong>
                          <span className={`kp-badge ${rule ? 'up' : 'violet'}`}>{rule ? 'Runs here' : 'Needs company accounts'}</span>
                          {made != null && (
                            <span className={`mono ${made >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 12.5, fontWeight: 700 }}>
                              {pct(made)} over the year
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {rule && (
                            <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => launch(`/screen ${e.id}`)}>
                              {result ? `${result.today || 'No'} ${result.today === 1 ? 'stock' : 'stocks'} now` : 'Run it'} <ArrowRight size={11} />
                            </button>
                          )}
                          <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap' }} onClick={() => launch(`/learn ${e.id}`)}>
                            Learn it <ArrowRight size={11} />
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--kp-text-1)' }}>{e.idea}</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 12, color: 'var(--kp-text-2)' }}>
                        <div>
                          <strong style={{ color: 'var(--kp-up)' }}>Why it has worked:</strong> {e.why}
                        </div>
                        <div>
                          <strong style={{ color: 'var(--kp-warn)' }}>When it struggles:</strong> {e.struggles}
                        </div>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', background: 'var(--kp-well)', padding: '6px 10px', borderRadius: 8 }}>
                        <strong>{rule ? 'The rule run here:' : 'Usual rule:'}</strong> {rule ? rule.rule : e.rules}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                        <strong>How to read:</strong> {e.read}
                      </div>
                    </div>
                  );
                })}
                {!playbook.length && <div className="kp-note">No strategy here matches &ldquo;{query}&rdquo;.</div>}
              </div>
            </>
          )}

          {/* ==================== Ready-made lists ==================== */}
          {tab === 'live' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 10 }}>
              {READY_LISTS.map(([title, cmd]) => (
                <button key={cmd} type="button" className="kp-starter-card" style={{ textAlign: 'left', gap: 6 }} onClick={() => launch(cmd)}>
                  <strong style={{ fontSize: 13.5 }}>{title}</strong>
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)', lineHeight: 1.4 }}>{catalog?.commands.find((c) => `/${c.id}` === cmd.split(' ')[0])?.help}</div>
                  <div className="mono" style={{ fontSize: 11.5, marginTop: 2 }}>{cmd} →</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
