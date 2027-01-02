import type { CatalogData, CommandMeta } from '../types';
import { NEEDS_HOLDINGS, webExample } from '../core/webCatalog';

const CHAT = { group: 'CHAT', groupTitle: 'Chat', needsWeb: false, method: '', visualCount: 0, renderers: [] };

/** Commands that work but are not in the catalogue. They are suggested while typing; the catalogue, and every count of it, leaves them out. */
const CHAT_COMMANDS: CommandMeta[] = [
  { id: 'marketopen', usage: '/marketopen', help: 'Is the NSE open now, when it opens next, and the next holiday', ...CHAT },
  { id: 'whatif', usage: '/whatif', help: 'What a fall or rise in the market could mean for a stock, from how it moved before', ...CHAT },
  { id: 'which', usage: '/which <name>', help: 'Companies with a word in their name, most traded first', ...CHAT },
  { id: 'under', usage: '/under <price>', help: 'Shares that closed under a price, most traded first', ...CHAT },
  { id: 'mode', usage: '/mode', help: 'What works now, and what an AI model on your device would add', ...CHAT },
  { id: 'ace', usage: '/ace', help: 'What the site has learned from your likes and dislikes, kept in this browser', ...CHAT },
];

/** The catalogue describes the phone app, which can notify and summarise. These do what is said here. */
const HELP: Record<string, string> = {
  remember: 'Save a note about yourself in this browser',
  memory: 'Your saved notes',
  forget: 'Remove one saved note, or all of them',
  clear: 'Start a new chat. The one you are in stays in your list',
  compact: "Reset the AI model's working memory. Your chat history stays",
};

/** Shown when only "/" has been typed. */
const FIRST = ['pulse', 'ta', 'anomalies', 'deepcompare', 'ipo', 'news', 'alert', 'mode'];

/** These save or need what the person types, so a sample must never be run for them. */
const WANTS_WORDS = new Set(['alert', 'remember', 'which', 'under']);

/** Savings and tax calculators that the phone app keeps in its Chat group. Here they stand with the other calculators. */
const MONEY_TOOLS = new Set(['fd', 'goal', 'grow', 'move', 'tax']);

export function commandList(catalog: CatalogData): CommandMeta[] {
  const tools = catalog.commands.find((c) => c.groupTitle === 'Tools');
  return catalog.commands.map((c) => ({
    ...c,
    ...(HELP[c.id] ? { help: HELP[c.id] } : {}),
    ...(tools && MONEY_TOOLS.has(c.id) ? { group: tools.group, groupTitle: tools.groupTitle } : {}),
  }));
}

/** What choosing a command in a list does: run a clean sample, or put the command in the box for the person to finish. */
export function commandChoice(c: CommandMeta): { run: string } | { fill: string } {
  if (WANTS_WORDS.has(c.id)) return { fill: `/${c.id} ` };
  // Optional parts go first: some hold a "|" themselves, as in "/mfcat [equity|debt]".
  const sample = c.usage.replace(/<[^>]*>|\[[^\]]*\]/g, '').split('|')[0].replace(/\s+/g, ' ').trim();
  return { run: webExample(sample) || `/${c.id}` };
}

/** True when the word is a command, or a short form of one that works here, and so runs as typed. */
export function isCommand(word: string, catalog: CatalogData): boolean {
  const id = word.toLowerCase();
  const target = catalog.aliases[id] || id;
  if (NEEDS_HOLDINGS.has(target)) return false;
  return /^(mode|welcome|status|ace|playbook|anomal(y|ies)|algos?|scan|detect|runalgo|help|marketopen|whatif|which|under|sensex)$/.test(id) || catalog.commands.some((c) => c.id.toLowerCase() === target);
}

/** The best matches for what has been typed after "/": by name first, then by what the command does. */
export function suggestCommands(catalog: CatalogData, typed: string, max = 8): CommandMeta[] {
  const list = [...commandList(catalog), ...CHAT_COMMANDS];
  const q = typed.toLowerCase();
  if (!q) return FIRST.flatMap((id) => list.find((c) => c.id === id) ?? []).slice(0, max);
  const word = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
  const scored = list
    .map((c) => {
      const id = c.id.toLowerCase();
      const help = c.help.toLowerCase();
      const score = id === q ? 140 : id.startsWith(q) ? 100 - Math.min(20, id.length) : id.includes(q) ? 60 : word.test(help) ? 35 : help.includes(q) ? 12 : 0;
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  // Three good matches or more: leave out those that only share letters with the help text.
  const strong = scored.filter((x) => x.score >= 35);
  return (strong.length >= 3 ? strong : scored).slice(0, max).map((x) => x.c);
}
