import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import type { CatalogData, CommandMeta } from '../types';
import { REMOVED_PORTFOLIO_CMDS, isNseBseShowcaseCommand, normalizeNseBseExample } from '../term/format';
import { ALGO_COUNT } from '../core/algoCount';

interface CommandPaletteProps {
  catalog: CatalogData;
  onRun: (cmd: string) => void;
  onClose: () => void;
}

const EXTRA_ALGO_COMMANDS: CommandMeta[] = [
  {
    id: 'anomalies',
    usage: '/anomalies [stock|query]',
    help: `Run ${ALGO_COUNT}-algo live NSE anomaly scan or full ${ALGO_COUNT}-algo stock diagnostic`,
    group: 'ALGO_LAB',
    groupTitle: `${ALGO_COUNT}-Algo Lab`,
    needsWeb: false,
    method: `${ALGO_COUNT}-Algo Anomaly Engine`,
    visualCount: 2,
    renderers: ['scatter', 'quadrant'],
  },
  {
    id: 'algos',
    usage: '/algos catalog',
    help: `Browse all ${ALGO_COUNT} executable time-series & valuation anomaly families`,
    group: 'ALGO_LAB',
    groupTitle: `${ALGO_COUNT}-Algo Lab`,
    needsWeb: false,
    method: `${ALGO_COUNT}-Algo Anomaly Engine`,
    visualCount: 0,
    renderers: [],
  },
  {
    id: 'runalgo',
    usage: '/runalgo <algo_id|keyword> [stock]',
    help: `Execute any specific algorithm out of ${ALGO_COUNT} across the leading NSE stocks`,
    group: 'ALGO_LAB',
    groupTitle: `${ALGO_COUNT}-Algo Lab`,
    needsWeb: false,
    method: `${ALGO_COUNT}-Algo Anomaly Engine`,
    visualCount: 1,
    renderers: ['bars'],
  },
  {
    id: 'ace',
    usage: '/ace',
    help: 'Open browser-local ACE Evolving Playbook (Generator → Reflector → Curator) & tool-rewiring rules',
    group: 'ALGO_LAB',
    groupTitle: 'ACE Memory',
    needsWeb: false,
    method: 'ACE Playbook Engine',
    visualCount: 0,
    renderers: [],
  },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({ catalog, onRun, onClose }) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'commands' | 'visuals'>('commands');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [familyFilter, setFamilyFilter] = useState<string>('ALL');
  const [limit, setLimit] = useState(150);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  const visibleCommands = useMemo(() => {
    const blocked = new Set([...REMOVED_PORTFOLIO_CMDS, 'pnl']);
    const existing = catalog.commands
      .filter((c) => !blocked.has(c.id.toLowerCase()) && c.group.toLowerCase() !== 'portfolio')
      .map((c) => ({ ...c, help: c.help.replace(/,?\s*Kite\b/gi, '') }));
    const seen = new Set(EXTRA_ALGO_COMMANDS.map((x) => x.id));
    return [...EXTRA_ALGO_COMMANDS, ...existing.filter((c) => !seen.has(c.id.toLowerCase()))];
  }, [catalog]);

  const groups = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of visibleCommands) {
      if (!map.has(c.group)) map.set(c.group, c.groupTitle);
    }
    return [['ALL', `All (${visibleCommands.length})`], ...Array.from(map.entries())];
  }, [visibleCommands]);

  const allFilteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\//, '');
    const pool = visibleCommands.filter((c) => groupFilter === 'ALL' || c.group === groupFilter);
    if (!q) return pool;
    const scored = pool
      .map((c) => {
        const idL = c.id.toLowerCase();
        const helpL = c.help.toLowerCase();
        const grpL = c.groupTitle.toLowerCase();
        let s = 0;
        if (idL === q) s = 120;
        else if (idL.startsWith(q)) s = 90 - Math.min(20, idL.length);
        else if (idL.includes(q)) s = 55;
        else if (helpL.includes(q) || grpL.includes(q) || c.usage.toLowerCase().includes(q)) s = 25;
        return { c, s };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    return scored.map((x) => x.c);
  }, [visibleCommands, query, groupFilter]);

  const allFilteredVisuals = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = catalog.visuals
      .filter((v) => v.family !== 'PORTFOLIO' && !REMOVED_PORTFOLIO_CMDS.has(v.cmd.toLowerCase()))
      .map((v) => ({ ...v, command: normalizeNseBseExample(v.command) }))
      .filter((v) => familyFilter === 'ALL' || v.family === familyFilter)
      .filter(
        (v) =>
          !q ||
          v.name.toLowerCase().includes(q) ||
          v.familyShort.toLowerCase().includes(q) ||
          v.renderer.toLowerCase().includes(q) ||
          v.whenToUse.toLowerCase().includes(q) ||
          v.cmd.toLowerCase().includes(q) ||
          v.command.toLowerCase().includes(q) ||
          String(v.num) === q.replace(/^#/, ''),
      );
    if (q) return list;
    return [...list].sort((a, b) => Number(isNseBseShowcaseCommand(b.command)) - Number(isNseBseShowcaseCommand(a.command)));
  }, [catalog, query, familyFilter]);

  const filteredCommands = allFilteredCommands.slice(0, limit);
  const filteredVisuals = allFilteredVisuals.slice(0, limit);
  const currentLen = tab === 'commands' ? filteredCommands.length : filteredVisuals.length;
  const safeIdx = currentLen > 0 ? Math.min(activeIdx, currentLen - 1) : 0;

  useEffect(() => {
    setActiveIdx(0);
  }, [query, tab, groupFilter, familyFilter]);

  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [safeIdx, tab]);

  const runCommandItem = (c: CommandMeta) => {
    const sample = normalizeNseBseExample(
      c.usage.split('|')[0].replace(/<[^>]+>/g, '').replace(/\[[^\]]+\]/g, '').trim(),
    );
    onRun(sample || `/${c.id}`);
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (currentLen === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % currentLen);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + currentLen) % currentLen);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (tab === 'commands') {
        const chosen = filteredCommands[safeIdx];
        if (chosen) runCommandItem(chosen);
      } else {
        const chosen = filteredVisuals[safeIdx];
        if (chosen) {
          onRun(chosen.command);
          onClose();
        }
      }
    }
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={17} className="tone-blue" />
            <div>
              <div className="kp-modal-title">Terminal Command & Visual Explorer</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                {catalog.counts.commands} commands · {catalog.counts.visuals.toLocaleString('en-IN')} charts and tables · {catalog.counts.chartTypes} interactive chart types
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close palette">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '12px 18px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="Search commands (/anomalies, /dcf, /minervini, /partoi) or visuals · ↑↓ select · ↵ run..."
              style={{
                width: '100%',
                padding: '10px 12px 10px 36px',
                borderRadius: 12,
                border: '1px solid var(--kp-hairline-strong)',
                background: 'var(--kp-bg-subtle)',
                fontSize: 13.5,
                outline: 'none',
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div className="kp-insp-tabs">
              <button type="button" className={`kp-tab-btn ${tab === 'visuals' ? 'active' : ''}`} onClick={() => { setTab('visuals'); setLimit(150); }}>
                Visual Artifacts ({catalog.counts.visuals.toLocaleString('en-IN')})
              </button>
              <button type="button" className={`kp-tab-btn ${tab === 'commands' ? 'active' : ''}`} onClick={() => { setTab('commands'); setLimit(150); }}>
                Commands ({catalog.counts.commands})
              </button>
            </div>
            {tab === 'commands' ? (
              <div style={{ display: 'flex', gap: 5, overflowX: 'auto', maxWidth: '100%' }}>
                {groups.map(([gid, label]) => (
                  <button
                    key={gid}
                    type="button"
                    className={`kp-pill ${groupFilter === gid ? 'nav' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    onClick={() => { setGroupFilter(gid); setLimit(200); }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 5, overflowX: 'auto', maxWidth: '100%' }}>
                <button
                  type="button"
                  className={`kp-pill ${familyFilter === 'ALL' ? 'nav' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 11 }}
                  onClick={() => { setFamilyFilter('ALL'); setLimit(150); }}
                >
                  All ({catalog.counts.visuals.toLocaleString('en-IN')})
                </button>
                {catalog.families
                  .filter((f) => f.id !== 'PORTFOLIO')
                  .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`kp-pill ${familyFilter === f.id ? 'nav' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    onClick={() => { setFamilyFilter(f.id); setLimit(200); }}
                  >
                    {f.short} ({f.total})
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="kp-modal-body" style={{ paddingTop: 10 }}>
          {tab === 'commands' ? (
            <div className="kp-rows-list">
              {filteredCommands.map((c, idx) => (
                <button
                  key={c.id}
                  ref={idx === safeIdx ? activeRowRef : undefined}
                  type="button"
                  className={`kp-row-item ${idx === safeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => runCommandItem(c)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="kp-row-title">
                      <span className="mono tone-blue">/{c.id}</span>
                      <span className="kp-badge">{c.groupTitle}</span>
                      {c.visualCount > 0 && <span className="kp-badge up">{c.visualCount} viz</span>}
                    </div>
                    <div className="kp-row-sub">{c.help}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {idx === safeIdx && <span className="kp-ac-kbd">↵ Run</span>}
                    <span className="mono" style={{ fontSize: 11, color: 'var(--kp-text-3)', whiteSpace: 'nowrap' }}>
                      {normalizeNseBseExample(c.usage).slice(0, 26)}
                    </span>
                  </div>
                </button>
              ))}
              {filteredCommands.length < allFilteredCommands.length && (
                <button type="button" className="kp-row-item" style={{ justifyContent: 'center', fontWeight: 600 }} onClick={() => setLimit(allFilteredCommands.length)}>
                  Show all {allFilteredCommands.length} matching commands ({allFilteredCommands.length - filteredCommands.length} more)
                </button>
              )}
              {!filteredCommands.length && <div className="kp-note">No commands match "{query}".</div>}
            </div>
          ) : (
            <div className="kp-rows-list">
              {filteredVisuals.map((v, idx) => (
                <button
                  key={v.id}
                  ref={idx === safeIdx ? activeRowRef : undefined}
                  type="button"
                  className={`kp-row-item ${idx === safeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onRun(v.command);
                    onClose();
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="kp-row-title">
                      <span>
                        #{v.num} {v.name}
                      </span>
                      <span className={`kp-badge ${v.d3 ? 'blue' : 'violet'}`}>{v.renderer.replace('block:', '').toUpperCase()}</span>
                      <span className="kp-badge">{v.familyShort}</span>
                    </div>
                    <div className="kp-row-sub">
                      {v.whenToUse} · {v.decision}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {idx === safeIdx && <span className="kp-ac-kbd">↵ Run</span>}
                    <span className="mono tone-blue" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                      {v.command}
                    </span>
                  </div>
                </button>
              ))}
              {filteredVisuals.length < allFilteredVisuals.length && (
                <button type="button" className="kp-row-item" style={{ justifyContent: 'center', fontWeight: 600 }} onClick={() => setLimit(allFilteredVisuals.length)}>
                  Show all {allFilteredVisuals.length.toLocaleString('en-IN')} visuals ({(allFilteredVisuals.length - filteredVisuals.length).toLocaleString('en-IN')} more)
                </button>
              )}
              {!filteredVisuals.length && <div className="kp-note">No visuals match "{query}".</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
