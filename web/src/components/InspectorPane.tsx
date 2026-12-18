import React, { useState } from 'react';
import { Layers, Pin, Star, Trash2, X } from 'lucide-react';
import type { CardPayload, PinnedArtifact } from '../types';
import { ResultCard } from './ResultCard';
import { pillLabel } from '../term/contextPills';

interface InspectorPaneProps {
  latestCard: { title: string; command: string; card: CardPayload } | null;
  pinned: PinnedArtifact[];
  watchlist: string[];
  theme: 'dark' | 'light';
  onRun: (cmd: string) => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
  resolveTicker?: (raw: string) => string | null;
  onUnpin: (id: string) => void;
  onToggleWatch: (sym: string) => void;
  onClose: () => void;
}

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  latestCard,
  pinned,
  watchlist,
  theme,
  onRun,
  onTickerClick,
  resolveTicker,
  onUnpin,
  onToggleWatch,
  onClose,
}) => {
  const [tab, setTab] = useState<'live' | 'pinned' | 'watch'>('live');
  const activeCard = tab === 'live' ? latestCard : null;

  return (
    <aside className="kp-inspector" aria-label="Live Artifact Canvas">
      <div className="kp-insp-head">
        <div className="kp-insp-tabs">
          <button type="button" className={`kp-tab-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>
            <Layers size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Canvas
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'pinned' ? 'active' : ''}`} onClick={() => setTab('pinned')}>
            <Pin size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Pinned ({pinned.length})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'watch' ? 'active' : ''}`} onClick={() => setTab('watch')}>
            <Star size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Watch ({watchlist.length})
          </button>
        </div>
        <button type="button" className="kp-icon-mini" onClick={onClose} title="Close Inspector Pane">
          <X size={15} />
        </button>
      </div>

      <div className="kp-insp-body">
        {tab === 'live' &&
          (activeCard ? (
            <>
              <ResultCard card={activeCard.card} theme={theme} onAction={onRun} onTickerClick={onTickerClick} resolveTicker={resolveTicker} />
              {activeCard.card.pills && activeCard.card.pills.length > 0 && (
                <div>
                  <div className="kp-block-title">Sibling Visual Views</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {activeCard.card.pills.map((p) => (
                      <button key={p} type="button" className="kp-pill" onClick={() => onRun(p)}>
                        {pillLabel(p)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="kp-note">
              Run any command or ask a question in the chat lane — live D3 charts, comparison tables, and scorecards automatically dock here side-by-side.
            </div>
          ))}

        {tab === 'pinned' &&
          (pinned.length > 0 ? (
            pinned.map((item) => (
              <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                  <span className="mono">{item.command || item.title}</span>
                  <button type="button" className="kp-icon-mini" onClick={() => onUnpin(item.id)} title="Unpin">
                    <Trash2 size={13} />
                  </button>
                </div>
                <ResultCard card={item.card} theme={theme} onAction={onRun} onTickerClick={onTickerClick} resolveTicker={resolveTicker} />
              </div>
            ))
          ) : (
            <div className="kp-note">Tap "Pin" on any visual card in chat to keep it docked here while exploring other stocks.</div>
          ))}

        {tab === 'watch' && (
          <>
            {watchlist.length > 0 ? (
              <div className="kp-rows-list">
                {watchlist.map((sym) => (
                  <div key={sym} className="kp-row-item" onClick={(e) => onTickerClick(sym, { x: e.clientX, y: e.clientY }, false)}>
                    <div>
                      <div className="kp-row-title mono">{sym}</div>
                      <div className="kp-row-sub">Tap for TA, DCF, F-Score & Peer Compare</div>
                    </div>
                    <button
                      type="button"
                      className="kp-icon-mini"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatch(sym);
                      }}
                      title="Remove from watchlist"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="kp-note">Tap any stock ticker in chat or D3 charts to inspect it or pin it to your local watchlist.</div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
