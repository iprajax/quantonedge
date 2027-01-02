import type { StockOntology } from '../core/stockOntology';
import type { ChatTurn, OntologySeed } from '../types';
import { ConversationContext } from './conversationContext';
import { PageStack } from './pageStack';

/** One page per answered question. The chat's own messages are the only source, so a chat never shows another one's pages. */
export function pagesOf(turns: ChatTurn[]): PageStack {
  const answered: { asked: ChatTurn; answer: ChatTurn }[] = [];
  let asked: ChatTurn | null = null;
  for (const t of turns) {
    if (t.role === 'user') asked = t;
    else if (asked && t.pills) {
      if (answered.at(-1)?.asked === asked) answered.pop();
      answered.push({ asked, answer: t });
    }
  }
  const stack = new PageStack();
  for (const { asked: q, answer } of answered) {
    const question = q.text.trim();
    stack.push(pageTitle(question, answer), question, q.id, answer.pills, answer.provenance?.entities ?? answer.card?.symbols);
  }
  return stack;
}

function pageTitle(question: string, answer: ChatTurn): string {
  if (!question.startsWith('/')) return question;
  const headline = answer.card?.card?.headline;
  // A price alone does not say what it is the price of.
  return headline && !headline.startsWith('₹') ? headline : question.slice(1);
}

/** What a chat has been about, read from its messages: for a chat that was opened again after a reload. */
export function contextOf(turns: ChatTurn[], ontology: StockOntology): ConversationContext {
  const context = new ConversationContext();
  for (const t of turns) {
    const about =
      t.role === 'user'
        ? ontology.findInText(t.text).map((m) => m.entity)
        : (t.provenance?.entities ?? t.card?.symbols ?? []).map((name) => ontology.resolveExact(name)).filter((e): e is OntologySeed => Boolean(e));
    context.recordTurn(about, t.command);
  }
  return context;
}
