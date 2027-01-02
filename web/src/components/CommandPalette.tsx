import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import type { CatalogData, CommandMeta } from '../types';
import { commandChoice, commandList } from '../term/commandList';
import { useDialog } from './useDialog';

interface CommandPaletteProps {
  /** Null while it is loading. */
  catalog: CatalogData | null;
  /** Set when it could not be downloaded; `onRetry` tries again. */
  loadError: string | null;
  onRetry: () => void;
  onRun: (cmd: string) => void;
  /** Puts a command in the message box for the person to finish. */
  onFill: (text: string) => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ catalog, loadError, onRetry, onRun, onFill, onClose }) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'commands' | 'visuals'>('commands');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [familyFilter, setFamilyFilter] = useState<string>('ALL');
  const [limit, setLimit] = useState(150);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  const dialog = useDialog('Commands and charts');
  const visibleCommands = useMemo(() => (catalog ? commandList(catalog) : []), [catalog]);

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
    return (catalog?.visuals ?? [])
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
    const choice = commandChoice(c);
    onClose();
    if ('fill' in choice) onFill(choice.fill);
    else onRun(choice.run);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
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
          onClose();
          onRun(chosen.command);
        }
      }
    }
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div className="kp-modal wide" onClick={(e) => e.stopPropagation()} {...dialog}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={17} className="tone-blue" />
            <div>
              <div className="kp-modal-title">Commands and charts</div>
              {catalog && (
                <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                  {visibleCommands.length} commands · {catalog.visuals.length.toLocaleString('en-IN')} charts and tables of {catalog.counts.chartTypes} kinds
                </div>
              )}
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close">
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
              placeholder="Search, for example dividend, option or sector"
              aria-label="Search commands and charts"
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

          {catalog && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div className="kp-insp-tabs">
                <button type="button" className={`kp-tab-btn ${tab === 'visuals' ? 'active' : ''}`} onClick={() => { setTab('visuals'); setLimit(150); }}>
                  Charts ({catalog.visuals.length.toLocaleString('en-IN')})
                </button>
                <button type="button" className={`kp-tab-btn ${tab === 'commands' ? 'active' : ''}`} onClick={() => { setTab('commands'); setLimit(150); }}>
                  Commands ({visibleCommands.length})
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
                    All ({catalog.visuals.length.toLocaleString('en-IN')})
                  </button>
                  {catalog.families.map((f) => (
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
          )}
        </div>

        <div className="kp-modal-body" style={{ paddingTop: 10 }}>
          {!catalog ? (
            <div className="kp-note" role="status">
              {loadError ? 'The commands could not load.' : 'Loading the commands…'}{' '}
              {loadError && (
                <button type="button" className="kp-try-chip" onClick={onRetry}>
                  Try again
                </button>
              )}
            </div>
          ) : tab === 'commands' ? (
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
                      {c.visualCount > 0 && <span className="kp-badge up">{c.visualCount === 1 ? '1 chart' : `${c.visualCount} charts`}</span>}
                    </div>
                    <div className="kp-row-sub">{c.help}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {idx === safeIdx && <span className="kp-ac-kbd">{'fill' in commandChoice(c) ? '↵ Write' : '↵ Run'}</span>}
                    <span className="mono" style={{ fontSize: 11, color: 'var(--kp-text-3)', whiteSpace: 'nowrap' }}>
                      {c.usage.slice(0, 26)}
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
                    onClose();
                    onRun(v.command);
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
