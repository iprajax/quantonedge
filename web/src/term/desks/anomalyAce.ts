import { ACE_SECTION_LABELS, loadAcePlaybook, type AcePlaybookState } from '../../core/acePlaybook';
import type { CardPayload } from '../../types';

/** /ace: the rules the chat follows, those it came with apart from those learned from the reader. */
export function aceCard(typed = '', { bullets }: AcePlaybookState = loadAcePlaybook()): CardPayload {
  const learned = bullets.filter((b) => b.source !== 'seed').length;
  const builtIn = bullets.length - learned;
  const headline = `${learned ? `${learned} ${learned === 1 ? 'rule' : 'rules'}` : 'No rules yet'} learned from you, and ${builtIn} built in`;
  return {
    card: {
      kicker: 'What the chat remembers',
      accent: 'violet',
      headline,
      sub: 'Like or dislike an answer to add or change a rule. They stay in this browser',
      blocks: [
        ...(typed.trim() ? [{ type: 'note' as const, text: `"${typed.trim()}" was not used: /ace only shows the rules. To add one, type it without /ace.` }] : []),
        ...[...new Set(bullets.map((b) => b.section))].map((section) => ({
          type: 'rows' as const,
          title: ACE_SECTION_LABELS[section],
          rows: bullets
            .filter((b) => b.section === section)
            .map((b) => ({
              title: b.content,
              sub: [b.source === 'seed' ? 'Built in' : `Learned from you · liked ${b.helpful}, disliked ${b.harmful}`, b.rewireTools?.length && `also runs ${b.rewireTools.join(', ')}`].filter(Boolean).join(' · '),
            })),
        })),
        {
          type: 'rows',
          title: 'Change them',
          rows: [
            { title: 'Open the list to edit or remove a rule', action: '@@open-ace' },
            { title: 'Add one by typing it', sub: 'For example: always add /fscore when checking a stock', action: 'always add /fscore when checking a stock' },
          ],
        },
      ],
    },
    summary: `${headline}. They are kept in this browser only.`,
    sources: ['This browser'],
    pills: ['@@open-ace', 'always add /fscore when checking a stock', '/anomalies'],
  };
}
