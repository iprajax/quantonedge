/** Questions with one fixed answer: what this site is and keeps, and a few facts about the market that do not change from day to day. */
import { MAX_NOTES } from '../../core/storage';
import type { CardPayload } from '../../types';
import { count, niceDate, note, plural } from '../kit';
import type { RunContext } from '../terminalEngine';

const SITE = ['How this site works'];

interface Answer {
  kicker: string;
  headline: string;
  sub: string;
  blocks?: NonNullable<CardPayload['card']>['blocks'];
  pills: string[];
  sources?: string[];
}

const give = (a: Answer): CardPayload => ({
  card: { kicker: a.kicker, accent: 'blue', headline: a.headline, sub: a.sub, blocks: a.blocks ?? [] },
  summary: `${a.headline}. ${a.sub}`,
  sources: a.sources ?? SITE,
  pills: a.pills,
});

const ABROAD: Record<string, string> = { google: 'Google (Alphabet)', alphabet: 'Alphabet (Google)', facebook: 'Facebook (Meta)', meta: 'Meta (Facebook)', nvidia: 'Nvidia' };

function about(ctx: RunContext): Answer {
  const total = ctx.universe?.total;
  return {
    kicker: 'About this site',
    headline: 'QuantOnEdge answers questions about Indian shares',
    sub: 'Type a question or a command and it gives a card made from NSE and BSE data. It is a program, not a person, and it does not tell you what to buy or sell.',
    blocks: [
      {
        type: 'table',
        headers: ['What', 'How'],
        rows: [
          ['Prices', `${total ? `${count(total)} shares and funds, at` : 'At'} the close of ${niceDate(ctx.panel.asOf)}. Not live`],
          ['Cost', 'Free, with no account'],
          ['Where it runs', 'In your browser. An AI model is an extra you can add'],
        ].map((cells) => ({ cells })),
      },
    ],
    pills: ['/help', '/pulse', '/answer data', '/data'],
  };
}

function saved(ctx: RunContext): Answer {
  const notes = ctx.memories?.length ?? 0;
  return {
    kicker: 'What is saved, and where',
    headline: 'What you save here stays in this browser',
    sub: 'There is no account and no server that holds it. Clearing this site\'s data in your browser settings removes all of it at once.',
    blocks: [
      {
        type: 'table',
        title: 'Saved in this browser',
        headers: ['What', 'Now', 'How to clear it'],
        rows: [
          { cells: ['Chats', '', 'Clear All Saved Chats, in Profile & Notes'], action: '/answer chats' },
          { cells: ['Watchlist', plural(ctx.watchlist.length, 'stock'), "The star beside a stock's name"], action: '/watch' },
          { cells: ['Price alerts', String(ctx.alerts.length), '/alert remove all'], action: '/alert' },
          { cells: ['Notes', String(notes), '/forget all'], action: '/memory' },
        ],
      },
      note('What does leave the browser: a web search sends the words of your question to search services, without amounts, and some cards fetch fund prices or exchange rates. Type /web off to stop web searches. The site also counts which features are used, without your words, stock names or amounts.'),
    ],
    pills: ['/memory', '/alert', '/watch', '/web off'],
  };
}

const CHATS: Answer = {
  kicker: 'Your chats',
  headline: 'Nothing was deleted yet: use the button for it',
  sub: 'Open Profile & Notes in the side panel and press Clear All Saved Chats. To delete one chat, use the bin beside its name in the list.',
  blocks: [note('Chats are saved in this browser only. Undo stays on the screen for a few seconds after you delete.')],
  pills: ['/answer data', '/forget all', '/clear'],
};

function exchanges(ctx: RunContext): Answer {
  const u = ctx.universe;
  const only = u ? u.list.filter((x) => x.ex === 'BSE').length : 0;
  return {
    kicker: 'NSE and BSE',
    headline: 'NSE and BSE are India\'s two main stock exchanges',
    sub: 'Most large companies trade on both, at almost the same price. NSE has most of the trading; BSE is older and lists many small companies that are not on NSE.',
    blocks: [
      {
        type: 'table',
        headers: ['', 'NSE', 'BSE'],
        rows: [
          ['Main index', 'Nifty 50', 'Sensex'],
          ['Companies in it', '50', '30'],
          ...(only ? [['Shares and funds here', count(u!.total - only), `${count(only)} that are only on BSE`]] : []),
        ].map((cells) => ({ cells })),
      },
      note('This site uses the NSE price, and the BSE price for shares listed only there.'),
    ],
    pills: ['/sensex', '/pulse', '/quote BSE', '/quote NSE'],
    sources: [u ? `NSE and BSE directory, ${niceDate(u.asOf)}` : 'NSE and BSE'],
  };
}

const DIVIDEND_TAX: Answer = {
  kicker: 'Tax on dividends',
  headline: 'Yes: a dividend is added to your income and taxed at your slab rate',
  sub: 'A company takes off 10% first (TDS) when it pays you more than ₹10,000 in a year. That counts towards your tax, and you can claim back what is too much.',
  blocks: [note('This is the rule for people living in India, for the year from April 2026. It is not tax advice: check your own case on incometax.gov.in or with an accountant.')],
  pills: ['/divcal', '/tax 2 lakh', '/regime80c', '/divladder 50000'],
  sources: ['Income Tax Department rules, year from April 2026'],
};

const accounts = (what: string): Answer => ({
  kicker: 'Company accounts',
  headline: `Shares cannot be sorted by ${what || 'company accounts'} here`,
  sub: 'That takes years of company accounts. This site holds the last few quarters of results, and each company’s P/E, market value and dividends.',
  blocks: [
    {
      type: 'rows',
      title: 'What shares can be sorted by here',
      rows: [
        { title: 'A low P/E: a low price for a year’s profit', action: '/find low p/e' },
        { title: 'A high dividend for the price', action: '/find high dividend yield' },
        { title: 'Market value: the largest companies', action: '/find market value above 1 lakh crore' },
        { title: 'Price: gains, falls and highs', action: '/movers' },
        { title: 'Steady rise near the high', action: '/minervini' },
        { title: 'Smallest price swings', action: '/lowvol' },
        { title: 'Delivery: shares kept, not sold the same day', action: '/delivleaders' },
        { title: 'Sectors by P/E', action: '/sectorvalue' },
      ],
    },
  ],
  pills: ['/find low p/e', '/find high dividend yield', '/sectorvalue', '/strategies'],
});

const abroad = (word: string): Answer => {
  const name = ABROAD[word] || `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`;
  return {
    kicker: 'Companies abroad',
    headline: `${name} is not listed on NSE or BSE`,
    sub: 'This site holds prices of shares listed in India only.',
    pills: ['/global', '/usindia', '/movers'],
    sources: ['NSE and BSE directory'],
  };
};

/** The chat saves a fact about the person before this card is made, so the card says what became of it. */
function keptFact(fact: string, ctx: RunContext): Answer {
  const notes = ctx.memories ?? [];
  const full = notes.length >= MAX_NOTES && !notes.some((m) => m.text === fact);
  return {
    kicker: full ? 'Not saved' : 'Saved in this browser',
    headline: full ? `Not saved: you have ${MAX_NOTES} notes, the most this site keeps` : `Saved: ${fact}`,
    sub: full ? 'Delete one in /memory, then type it again.' : 'It is kept in this browser only, and used when a sum needs it. See or remove it in your notes.',
    pills: ['/memory', `/forget ${fact}`, '/help'],
    sources: ['Notes saved in this browser'],
  };
}

export function answerCard(arg: string, ctx: RunContext): CardPayload {
  const [topic, ...rest] = arg.trim().split(/\s+/);
  const words = rest.join(' ');
  switch (topic) {
    case 'data': return give(saved(ctx));
    case 'chats': return give(CHATS);
    case 'exchanges': return give(exchanges(ctx));
    case 'dividend-tax': return give(DIVIDEND_TAX);
    case 'accounts': return give(accounts(words));
    case 'abroad': return give(abroad(words));
    case 'saved': return give(keptFact(words, ctx));
    default: return give(about(ctx));
  }
}
