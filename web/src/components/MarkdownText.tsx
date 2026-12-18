import React from 'react';
import type { OntologySeed } from '../types';
import type { StockOntology } from '../core/stockOntology';

interface MarkdownTextProps {
  text: string;
  ontology?: StockOntology;
  onEntityClick?: (ent: OntologySeed, anchor?: { x: number; y: number }) => void;
  onCommand?: (cmd: string) => void;
}

/** Renders inline bold/code/entity links cleanly without dangerouslySetInnerHTML. */
function renderInline(
  line: string,
  ontology: StockOntology | undefined,
  onEntityClick: ((ent: OntologySeed, anchor?: { x: number; y: number }) => void) | undefined,
  onCommand: ((cmd: string) => void) | undefined,
): React.ReactNode[] {
  // Split by **bold**, `code`, or /command tokens first
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(cmd:[^)]+\))/g);
  const out: React.ReactNode[] = [];

  tokens.forEach((tok, idx) => {
    if (!tok) return;
    if (tok.startsWith('**') && tok.endsWith('**')) {
      out.push(<strong key={`b-${idx}`}>{tok.slice(2, -2)}</strong>);
      return;
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      const inner = tok.slice(1, -1);
      if (inner.startsWith('/') && onCommand) {
        out.push(
          <button key={`c-${idx}`} type="button" className="kp-entity-link mono" onClick={() => onCommand(inner)}>
            {inner}
          </button>,
        );
      } else {
        out.push(
          <code key={`cd-${idx}`} className="mono" style={{ fontSize: '0.9em', padding: '1px 4px', borderRadius: 5, background: 'var(--kp-elev-2)' }}>
            {inner}
          </code>,
        );
      }
      return;
    }
    const cmdM = /^\[([^\]]+)\]\(cmd:([^)]+)\)$/.exec(tok);
    if (cmdM && onCommand) {
      out.push(
        <button key={`cl-${idx}`} type="button" className="kp-entity-link" onClick={() => onCommand(cmdM[2])}>
          {cmdM[1]}
        </button>,
      );
      return;
    }

    // Highlight ontology entities inline
    if (ontology && onEntityClick) {
      const spans = ontology.findInText(tok);
      if (spans.length > 0) {
        let cur = 0;
        spans.forEach((sp, si) => {
          if (sp.start > cur) out.push(<React.Fragment key={`t-${idx}-${si}`}>{tok.slice(cur, sp.start)}</React.Fragment>);
          out.push(
            <button
              key={`e-${idx}-${si}`}
              type="button"
              className="kp-entity-link"
              title={`${sp.entity.name} (${sp.entity.type}) — click for 360° Radial Wheel`}
              onClick={(e) => onEntityClick(sp.entity, { x: e.clientX, y: e.clientY })}
            >
              {tok.slice(sp.start, sp.end)}
            </button>,
          );
          cur = sp.end;
        });
        if (cur < tok.length) out.push(<React.Fragment key={`te-${idx}`}>{tok.slice(cur)}</React.Fragment>);
        return;
      }
    }

    out.push(<React.Fragment key={`raw-${idx}`}>{tok}</React.Fragment>);
  });

  return out;
}

export const MarkdownText: React.FC<MarkdownTextProps> = React.memo(({ text, ontology, onEntityClick, onCommand }) => {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && /^[\s|:-]+$/.test(lines[i + 1].trim())) {
      const headers = line.split('|').map((s) => s.trim()).filter(Boolean);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(lines[i].split('|').map((s) => s.trim()).filter(Boolean));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="kp-table-wrap" style={{ margin: '8px 0' }}>
          <table className="kp-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td key={ci} className="tabular">
                      {renderInline(c, ontology, onEntityClick, onCommand)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      blocks.push(<h4 key={`h4-${i}`}>{renderInline(line.slice(4), ontology, onEntityClick, onCommand)}</h4>);
      i++;
      continue;
    }
    if (line.startsWith('## ') || line.startsWith('# ')) {
      blocks.push(<h3 key={`h3-${i}`}>{renderInline(line.replace(/^#+\s*/, ''), ontology, onEntityClick, onCommand)}</h3>);
      i++;
      continue;
    }

    // Bullet list
    if (/^[-•*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-•*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-•*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`}>
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, ontology, onEntityClick, onCommand)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Paragraph
    blocks.push(<p key={`p-${i}`}>{renderInline(line, ontology, onEntityClick, onCommand)}</p>);
    i++;
  }

  return <div className="kp-prose">{blocks}</div>;
});
