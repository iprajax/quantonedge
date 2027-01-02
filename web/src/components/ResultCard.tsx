import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Maximize2, Pin, Sparkles, ThumbsDown, ThumbsUp, Volume2 } from 'lucide-react';
import type { AnswerProvenance, CardPayload, ChatTurn, MarketPanelData } from '../types';
import type { UniverseIndex } from '../core/universeLoader';
import type { AceReflectionResult } from '../core/acePlaybook';
import { Guard } from './Guard';
import { NativeBlocks } from './NativeBlocks';
import { ExplainToggleButton, ExplainabilityPanel, OriginBadges, TopRightFreshnessLabel, normalizeProvenance } from './ProvenanceBar';
import { SinceLine } from './SinceLine';
import { track } from '../core/telemetry';

interface ResultCardProps {
  card: CardPayload;
  turn?: ChatTurn;
  theme: 'dark' | 'light';
  isPinned?: boolean;
  aceNote?: AceReflectionResult;
  onAction: (cmd: string) => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
  resolveTicker?: (raw: string) => string | null;
  /** Latest prices, for the line that says what has happened since an older answer. Null until all of them have loaded. */
  panel: MarketPanelData | null;
  universe: UniverseIndex | null;
  onPin?: () => void;
  onExpand?: () => void;
  onSpeak?: (text: string) => void;
  onFeedback?: (val: 'up' | 'down') => void;
}

function dotToneClass(accent?: string, tone?: string): string {
  const k = accent || tone || 'blue';
  if (k === 'green' || k === 'up') return 'up';
  if (k === 'red' || k === 'down') return 'down';
  if (k === 'saffron' || k === 'warn') return 'warn';
  return 'blue';
}

const CardBody: React.FC<ResultCardProps> = ({
  card,
  turn,
  theme,
  isPinned,
  aceNote,
  onAction,
  onTickerClick,
  resolveTicker,
  panel,
  universe,
  onPin,
  onExpand,
  onSpeak,
  onFeedback,
}) => {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  if (card.error) {
    return (
      <div className="kp-card">
        <div className="kp-card-head">
          <div className="kp-kicker">
            <span className="kp-dot warn" /> Desk Notice
          </div>
          <h3 className="kp-headline" style={{ fontSize: 16 }}>
            {card.error}
          </h3>
          {card.fix && <div className="kp-card-sub">{card.fix}</div>}
        </div>
      </div>
    );
  }

  const c = card.card;
  if (!c) return null;

  const sources = card.sources || turn?.sources || [];
  const provenance: AnswerProvenance = normalizeProvenance(
    turn?.provenance ||
      card.provenance || {
        origin: 'dataset',
        originLabel: 'Prices and lists saved on this website',
        pulledFrom: sources[0] || 'NSE and BSE closing prices',
        dataDate: 'unknown date',
        modelUsed: 'None: no AI wrote this card',
        command: turn?.command,
        steps: ['Worked out in your browser from the data saved on this website.'],
        sources: sources.length ? sources : ['NSE and BSE closing prices'],
        privacyNote: 'Worked out in your browser',
        ms: turn?.ms,
      },
    turn?.ts,
  );
  const copyText = [c.kicker, c.headline, c.sub, card.summary].filter(Boolean).join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <article className="kp-card">
      <header className="kp-card-head">
        <div className="kp-card-top-row">
          <div className="kp-kicker">
            <span className={`kp-dot ${dotToneClass(c.accent, c.tone)}`} />
            <span>{c.kicker}</span>
          </div>
          <div className="kp-foot-group" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <TopRightFreshnessLabel provenance={provenance} onRefreshClick={() => onAction('/sync')} />
            {onPin && (
              <button
                type="button"
                className={`kp-foot-btn ${isPinned ? 'active' : ''}`}
                onClick={onPin}
                aria-pressed={Boolean(isPinned)}
                title={isPinned ? 'Remove from your pinned answers' : 'Keep this answer in your pinned answers'}
              >
                <Pin size={12} /> {isPinned ? 'Pinned' : 'Pin'}
              </button>
            )}
            {onExpand && (
              <button type="button" className="kp-foot-btn" onClick={onExpand} aria-label="Open this answer on its own" title="Open this answer on its own">
                <Maximize2 size={12} />
              </button>
            )}
          </div>
        </div>
        <OriginBadges provenance={provenance} onRefreshClick={() => onAction('/sync')} />
        {c.headline && <h3 className={`kp-headline tabular ${c.tone === 'up' ? 'tone-up' : c.tone === 'down' ? 'tone-down' : ''}`}>{c.headline}</h3>}
        {c.sub && <div className="kp-card-sub">{c.sub}</div>}
        <SinceLine card={card} command={turn?.command || provenance.command} dataDate={provenance.dataDate} panel={panel} universe={universe} />
      </header>

      <div className="kp-card-body">
        <NativeBlocks
          blocks={c.blocks}
          theme={theme}
          onAction={onAction}
          onTickerClick={onTickerClick}
          resolveTicker={resolveTicker}
          onExpandViz={onExpand}
        />
      </div>

      <footer className="kp-card-foot">
        <div className="kp-foot-group">
          <ExplainToggleButton
            open={explainOpen}
            onToggle={() => {
              setExplainOpen((v) => {
                track('explainability_toggle', { state: !v ? 'open' : 'close', origin: provenance.origin });
                return !v;
              });
            }}
            ms={turn?.ms || provenance.ms}
          />
          {sources.length > 0 && (
            <button type="button" className="kp-foot-btn" onClick={() => setSourcesOpen((v) => !v)}>
              Sources · {sources.length} {sourcesOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )}
        </div>

        <div className="kp-foot-group">
          {onSpeak && (
            <button type="button" className="kp-foot-btn" onClick={() => { track('voice_desk_action', { action: 'speak_card' }); onSpeak(card.summary || c.headline || ''); }} title="Read aloud (Indian pronunciation)">
              <Volume2 size={13} />
            </button>
          )}
          <button type="button" className="kp-foot-btn" onClick={() => { track('chat_action', { action: 'card_copy' }); handleCopy(); }} title="Copy summary">
            {copied ? <Check size={13} className="tone-up" /> : <Copy size={13} />}
          </button>
          {onFeedback && (
            <>
              <button
                type="button"
                className={`kp-foot-btn ${turn?.feedback === 'up' ? 'active' : ''}`}
                onClick={() => onFeedback('up')}
                aria-label="Helpful"
                title="Like: more answers of this kind"
              >
                <ThumbsUp size={12} />
              </button>
              <button
                type="button"
                className={`kp-foot-btn ${turn?.feedback === 'down' ? 'active' : ''}`}
                onClick={() => onFeedback('down')}
                aria-label="Not helpful"
                title="Dislike: see other ways to look at it"
              >
                <ThumbsDown size={12} />
              </button>
            </>
          )}
        </div>
      </footer>

      {aceNote && (
        <div className={`kp-ace-reflect-bar ${aceNote.sentiment === 'up' ? 'up' : 'down'}`} role="status">
          <div className="kp-ace-reflect-head">
            <Sparkles size={12} />
            <strong>Remembered</strong>
            <span>{aceNote.diagnosis}</span>
          </div>
          {aceNote.rewireSuggestions.length > 0 && (
            <div className="kp-ace-rewire-row">
              {aceNote.rewireSuggestions.map((s) => (
                <button
                  key={s.command}
                  type="button"
                  className="kp-try-chip"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  title={s.why}
                  onClick={() => {
                    track('ace_rewire_click', {
                      source: 'reflector_bar',
                      command_id: s.command.replace(/^\//, '').split(/\s+/)[0].toLowerCase(),
                    });
                    onAction(s.command);
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {explainOpen && <ExplainabilityPanel provenance={provenance} onRefreshClick={() => onAction('/sync')} />}

      {sourcesOpen && sources.length > 0 && (
        <div style={{ padding: '8px 16px 12px', borderTop: '1px solid var(--kp-hairline)', fontSize: 11.5, color: 'var(--kp-text-2)' }}>
          <strong>Sources:</strong> {sources.join(' · ')}
          {card.method ? <div style={{ marginTop: 4, color: 'var(--kp-text-3)' }}>Method: {card.method}</div> : null}
        </div>
      )}
    </article>
  );
};

/** One answer that cannot be drawn says so and leaves the others as they are. */
export const ResultCard: React.FC<ResultCardProps> = React.memo((props) => (
  <Guard fallback={<div className="kp-card kp-note">This answer could not be shown. Ask the question again to get a new one.</div>}>
    <CardBody {...props} />
  </Guard>
));
