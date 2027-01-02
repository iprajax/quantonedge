import React from 'react';
import { Layers, Pin, Star, Trash2, X } from 'lucide-react';
import type { CardPayload, LiveFeedsData, MarketPanelData, PinnedArtifact } from '../types';
import type { UniverseIndex } from '../core/universeLoader';
import { ResultCard } from './ResultCard';
import { useDialog } from './useDialog';
import { WatchRows } from './WatchRows';
import { pillLabel } from '../term/contextPills';

export type InspectorTab = 'live' | 'pinned' | 'watch';

interface InspectorPaneProps {
  /** There is room for it beside the chat. Without it, it is a window over the chat. */
  beside: boolean;
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  latestCard: { title: string; command: string; card: CardPayload; pills: string[] } | null;
  pinned: PinnedArtifact[];
  watchlist: string[];
  panel: MarketPanelData | null;
  universe: UniverseIndex | null;
  feeds: LiveFeedsData | null;
  theme: 'dark' | 'light';
  onRun: (cmd: string) => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
  resolveTicker?: (raw: string) => string | null;
  onUnpin: (id: string) => void;
  onToggleWatch: (sym: string) => void;
  onClose: () => void;
}

const LABEL = 'Side panel: latest answer, pinned answers and watchlist';

const OverChat: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
  <>
    <div className="kp-inspector-backdrop" onClick={onClose} />
    <div {...useDialog(LABEL)} className="kp-inspector">
      {children}
    </div>
  </>
);

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  beside,
  tab,
  onTab,
  latestCard,
  pinned,
  watchlist,
  panel,
  universe,
  feeds,
  theme,
  onRun,
  onTickerClick,
  resolveTicker,
  onUnpin,
  onToggleWatch,
  onClose,
}) => {
  const content = (
    <>
      <div className="kp-insp-head">
        <div className="kp-insp-tabs">
          <button type="button" className={`kp-tab-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => onTab('live')}>
            <Layers size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Canvas
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'pinned' ? 'active' : ''}`} onClick={() => onTab('pinned')}>
            <Pin size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Pinned ({pinned.length})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'watch' ? 'active' : ''}`} onClick={() => onTab('watch')}>
            <Star size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Watch ({watchlist.length})
          </button>
        </div>
        <button type="button" className="kp-icon-mini" onClick={onClose} title="Close" aria-label="Close side panel">
          <X size={15} />
        </button>
      </div>

      <div className="kp-insp-body">
        {tab === 'live' &&
          (latestCard ? (
            <>
              <ResultCard card={latestCard.card} theme={theme} onAction={onRun} onTickerClick={onTickerClick} resolveTicker={resolveTicker} panel={panel} universe={universe} />
              {latestCard.pills.length > 0 && (
                <div>
                  <div className="kp-block-title">Next questions</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {latestCard.pills.map((p) => (
                      <button key={p} type="button" className="kp-pill" onClick={() => onRun(p)}>
                        {pillLabel(p)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="kp-note">Ask a question or run a command. The latest answer also shows here, beside the chat.</div>
          ))}

        {tab === 'pinned' &&
          (pinned.length > 0 ? (
            pinned.map((item) => (
              <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                  <span className="mono">{item.command || item.title}</span>
                  <button type="button" className="kp-icon-mini" onClick={() => onUnpin(item.id)} title="Unpin" aria-label={`Unpin ${item.title}`}>
                    <Trash2 size={13} />
                  </button>
                </div>
                <ResultCard card={item.card} theme={theme} onAction={onRun} onTickerClick={onTickerClick} resolveTicker={resolveTicker} panel={panel} universe={universe} />
              </div>
            ))
          ) : (
            <div className="kp-note">Nothing pinned yet. Press "Pin" on an answer to keep it here.</div>
          ))}

        {tab === 'watch' &&
          (watchlist.length > 0 ? (
            <WatchRows symbols={watchlist} panel={panel} universe={universe} feeds={feeds} onOpen={(sym, at) => onTickerClick(sym, at, false)} onRemove={onToggleWatch} />
          ) : (
            <div className="kp-note">Nothing watched yet. Tap a stock code in an answer, then "Watch", to follow it here.</div>
          ))}
      </div>
    </>
  );
  return beside ? (
    <aside className="kp-inspector" aria-label={LABEL}>
      {content}
    </aside>
  ) : (
    <OverChat onClose={onClose}>{content}</OverChat>
  );
};
