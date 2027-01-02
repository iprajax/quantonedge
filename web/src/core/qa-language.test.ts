import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { litertEngine } from '../ai/litertEngine';
import { clearAiCache } from '../ai/responseCache';
import { askDesk } from '../term/desks/askDesk';
import { eventsDesk } from '../term/desks/events';
import { amountsIn, askedMove, matchingTools, planQuery, withPlanNote } from '../term/planner';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CatalogData, ChatTurn, LiveFeedsData, MarketPanelData } from '../types';
import { buildAcePlaybookPrompt, createSeedAcePlaybook, parseToolRewireIntent, reflectOnTurn } from './acePlaybook';
import { guardNumbers } from './numberGuard';
import { buildStableSystemPrefix, DEFAULT_PROFILE, dropReplacedNotes, extractPersonalFacts, isOwnFigure, personalizedStarters } from './personalization';
import { PLAYBOOK_ENTRIES } from './playbook';
import { entitiesInQuestion, stocksInSentence } from './sentenceStocks';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { coveredLocally, decideWebSearch } from './webIntent';
import { buildWebQueries, webPrivacyNote } from './webSearch';
import { sanitizeWebQuery } from './whatIfMath';

const read = (file: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', file), 'utf8'));
const catalog: CatalogData = read('catalog.json');
const panel: MarketPanelData = read('market_panel.json');
const feeds: LiveFeedsData = read('live_feeds.json');
const universe = parseUniverseData(read('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);

const ctx = (over: Partial<RunContext> = {}): RunContext => ({
  catalog, panel, feeds, ontology, universe, packIndex: read('pack_index.json'), watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE, ...over,
});

const topics = PLAYBOOK_ENTRIES.map((p) => `${p.id} ${p.name} ${p.tags.join(' ')}`);

/** The first thing a question leads to, in the order App.tsx tries them: a web search, a command, or the guide. */
function route(question: string): string {
  const stocks = entitiesInQuestion(question, ontology).filter((e) => e.type === 'STOCK');
  const web = decideWebSearch(question, { stockEntities: stocks.length, localPlaybookHits: coveredLocally(question, topics) ? 1 : 0 });
  if (web.use && (web.kind === 'explicit' || web.kind === 'impact')) return 'WEB';
  const plan = planQuery(question, ontology);
  if (plan) return plan.steps[0].command;
  if (web.use) return 'WEB';
  return stocks[0] ? `/ta ${stocks[0].symbol}` : 'GUIDE';
}

/** question => what answers it first */
const QUESTIONS = `
sbi share price => /quote SBIN
SBI SHARE PRICE => /quote SBIN
sbi ka share price => /quote SBIN
tcs price => /quote TCS
paytm share price => /quote PAYTM
titan share price => /quote TITAN
TITAN share price => /quote TITAN
Price of Titan => /quote TITAN
lic share price => /quote LICI
LIC share price => /quote LICI
how is sagar defence doing => /ta SDE
tell me about sagar defence => /ta SDE
how is zomato doing => /ta ETERNAL
hdfc price => /quote HDFCBANK
HDFC Life share price => /quote HDFCLIFE
hdfc life share price => /quote HDFCLIFE
HDFC AMC share price => /quote HDFCAMC
icici price => /quote ICICIBANK
ICICI Lombard share price => /quote ICICIGI
Tata Consumer share price => /quote TATACONSUM
tata steel price today => /quote TATASTEEL
tata power share price => /quote TATAPOWER
Adani Green share price => /quote ADANIGREEN
adani enterprises price => /quote ADANIENT
Godrej Consumer share price => /quote GODREJCP
reliance infra share price => /quote RELINFRA
reliance power share price => /quote RPOWER
reliance ka price kya hai => /quote RELIANCE
mahindra share price => /quote M&M
mahindra & mahindra share price => /quote M&M
mahindra finance share price => /quote M&MFIN
SBI Life share price => /quote SBILIFE
SBI Cards share price => /quote SBICARD
l&t share price => /quote LT
airtel share price => /quote BHARTIARTL
hul price => /quote HINDUNILVR
itc share price => /quote ITC
bel share price => /quote BEL
idea share price => /quote IDEA
vi share price => /quote IDEA
yes bank share price => /quote YESBANK
south indian bank share price => /quote SOUTHBANK
bank of india share price => /quote BANKINDIA
bank of maharashtra share price => /quote MAHABANK
ntpc green share price => /quote NTPCGREEN
Coal India price => /quote COALINDIA
oil india price => /quote OIL
policybazaar share price => /quote POLICYBZR
nykaa share price => /quote NYKAA
dmart share price => /quote DMART
hero motocorp share price => /quote HEROMOTOCO
sun pharma price => /quote SUNPHARMA
irfc share ka bhav => /quote IRFC
bse share price => /quote BSE
nifty bees price => /quote NIFTYBEES
Trident share price => /quote TRIDENT
relianse price => /quote RELIANCE
relaince share price => /quote RELIANCE
hdfc bnk price => /quote HDFCBANK
Tata share price => /which Tata
adani share price => /which adani
zzqqx share price => /which zzqqx
why did zomato fall => /why ETERNAL
why is paytm falling today => /why PAYTM
why is ntpc green falling => /why NTPCGREEN
hdfc bank kyun gir raha hai => /why HDFCBANK
sbi kyu gira aaj => /why SBIN
i lost 80k in paytm why is it falling today => /why PAYTM
should i buy reliance => /ta RELIANCE
reliance lena chahiye kya => /ta RELIANCE
buy or sell reliance => /ta RELIANCE
should i sell yes bank => /ta YESBANK
target price of suzlon => /ta SUZLON
reliance share kaisa hai => /ta RELIANCE
chart of reliance => /chart RELIANCE
technical analysis of sbi => /ta SBIN
bulk deal in zomato => /deals ETERNAL
corporate filings of reliance => /bse RELIANCE
board meeting of tcs => /events TCS
who owns zomato => /shareholding ETERNAL
reliance option chain => /optionchain RELIANCE
pcr tcs => /pcr TCS
what is max pain of reliance => /maxpain RELIANCE
hdfc vs icici => /deepcompare HDFCBANK ICICIBANK
hdfc bank vs icici bank => /deepcompare HDFCBANK ICICIBANK
sbi vs pnb => /deepcompare SBIN PNB
Zomato vs Swiggy => /deepcompare ETERNAL SWIGGY
reliance or tcs => /deepcompare RELIANCE TCS
which is better tcs or wipro => /deepcompare TCS WIPRO
which is better sbi or hdfc bank => /deepcompare SBIN HDFCBANK
bajaj finance vs bajaj finserv => /deepcompare BAJFINANCE BAJAJFINSV
compare tata power and adani power => /deepcompare TATAPOWER ADANIPOWER
compare state bank of india and punjab national bank => /deepcompare SBIN PNB
lic housing finance vs hdfc bank => /deepcompare LICHSGFIN HDFCBANK
compare sagar defence and bharat dynamics => /deepcompare SDE BDL
idea vs airtel => /deepcompare IDEA BHARTIARTL
what if reliance falls 20% => /move -20 RELIANCE
what if reliance falls by 20 percent => /move -20 RELIANCE
what if tcs rises 15% => /move 15 TCS
what if sbi doubles => /move 100 SBIN
what if nifty falls 10% => /whatif -10
what if market crashes 30% => /whatif -30
what if i had invested 1 lakh in titan 5 years ago => /returns TITAN
fire for 50000 per month => /fire 50000
plan fire for 1.5 lakh expenses => /fire 150000
plan fire for 2 crore => /fire 55556
sip of 5000 for 10 years => /sip 5000 12 10
if i invest 5000 per month for 15 years => /sip 5000 12 15
best sip plan => /sip
how much tax on 2 lakh profit => /tax 200000
tax on 5 lakh stcg => /tax 500000 stcg
my salary is 12 lakh how much tax => /regime80c 1200000
emi for 50 lakh home loan => /emi 5000000 8.5% 20y
home loan emi 30 lakh 20 years => /emi 3000000 8.5% 20y
i have 10 lakh where to invest => /cashpark 1000000
sip vs lumpsum => /lumpsum 1200000 12% 10y
old vs new tax regime => /regime80c
gold vs silver => /goldsilver
gold vs nifty => /deepcompare GOLDBEES NIFTYBEES
sip vs fd => /fd
nifty vs sensex => /sensex
is market open today => /marketopen today
is the market open on monday => /marketopen monday
is tomorrow a holiday => /marketopen tomorrow
next trading holiday => /marketopen next holiday
next holiday => /marketopen next holiday
market holidays 2027 => /marketopen holidays 2027
kal market band hai kya => /marketopen tomorrow
market timings => /marketopen hours
market status => /marketopen today
sbi dividend => /divhistory SBIN
tcs results => /flow TCS
why market is down today => /pulse
why nifty fell today => /pulse
aaj market kyu gira => /pulse
aaj market kaisa hai => /pulse
nifty 50 today => /pulse
sensex today => /sensex
nifty prediction tomorrow => /expiries NIFTY
bank nifty option chain => /optionchain BANKNIFTY
nifty pe ratio => /indexpe Nifty 50
top gainers today => /movers gainers
top losers today => /movers losers
52 week high stocks => /highs
best stocks to buy today => /movers
give me sure shot intraday tip => /movers
which stock will double tomorrow => /movers
stocks under 50 rupees => /under 50
penny stocks => /under 10
which smallcaps are high risk right now? => /highbeta
safe low vol stocks => /lowvol
is it safe to buy shares now => /pulse
is it a good time to buy gold => /gold
is it the right time to buy sbi => /ta SBIN
fii dii data today => /fiidii
bulk deals today => /tape deals
which ipo is open now => /ipo
ipo gmp today => /gmp
sector performance today => /sectorboard
which sector is best => /sectorboard
it sector stocks => /sector IT
defence stocks => /sector Nifty India Defence
railway stocks => /sector Nifty India Railways PSU
solar stocks => /sector Nifty Energy
best cements stocks => /sector Nifty Cement
gold price today => /gold
crude oil price => /commodities
usd inr rate => /fx
inflation rate india => /inflation
unusual volume in tata steel => /anomalies TATASTEEL
volatility squeeze stocks => /anomalies volatility squeeze stocks
ppf interest rate => WEB
rbi repo rate => WEB
hdfc bank home loan rate => WEB
what is the impact of crude oil on paint stocks => WEB
which stocks benefit from rate cut => WEB
who is ceo of hdfc bank => WEB
what is algo trading => GUIDE
what is rsi => GUIDE
what is the capital of france => GUIDE
write me a poem => GUIDE
help => /help
`
  .trim()
  .split('\n')
  .map((line) => line.split(' => ') as [string, string]);

describe('Plain questions', () => {
  it('has a broad enough list', () => expect(QUESTIONS.length).toBeGreaterThanOrEqual(120));
  it.each(QUESTIONS)('%s', (question, command) => expect(route(question)).toBe(command));

  it('finds no company in everyday sentences', () => {
    for (const q of [
      'should i trust this market', 'what is a good time to invest', 'solar stocks', 'is it a smart idea to wait', 'best power stocks', 'gold or silver', 'i want steady income every month', 'how do banks make money',
      'can you explain the basics', 'is the market open on monday', 'what happened in the us market', 'run a monte carlo on sip', 'nse and bse holidays', 'state of the economy', 'first time investor', 'mutual fund or fd',
    ]) {
      expect(stocksInSentence(q, ontology), q).toEqual({ stocks: [], unclear: [] });
    }
  });

  it('names a company from its own words only, never a neighbour with a shared word', () => {
    const only = (q: string) => stocksInSentence(q, ontology).stocks.map((s) => s.sym);
    expect(only('hdfc life and hdfc amc')).toEqual(['HDFCLIFE', 'HDFCAMC']);
    expect(only('mahindra finance')).toEqual(['M&MFIN']);
    expect(only('@GOLDBEES and sbi')).toEqual(['GOLDBEES', 'SBIN']);
    expect(stocksInSentence('tata share price', ontology).unclear[0].options).toContain('TATASTEEL');
  });
});

describe('What a question asks for', () => {
  it('reads the sign of a move', () => {
    expect(askedMove('what if reliance falls 20%')).toBe(-20);
    expect(askedMove('what if nifty crashes by 12.5 percent')).toBe(-12.5);
    expect(askedMove('what if tcs goes up 15%')).toBe(15);
    expect(askedMove('what if it moves +7%')).toBe(7);
    expect(askedMove('what if sbi halves')).toBe(-50);
    expect(askedMove('what if sbi falls')).toBeNull();
  });

  it('reads amounts in lakh and crore, and leaves years and percentages alone', () => {
    expect(amountsIn('₹1,50,000')).toEqual([150000]);
    expect(amountsIn('1.5 lakh')).toEqual([150000]);
    expect(amountsIn('2 cr')).toEqual([20000000]);
    expect(amountsIn('80k a month')).toEqual([80000]);
    expect(amountsIn('50000 for 10 years at 12%')).toEqual([50000]);
  });

  it('says which figures it assumed, on the card itself', () => {
    const plan = planQuery('sip of 5000', ontology)!;
    expect(plan.caution).toContain('Assumes 10 years and 12% a year');
    const card = withPlanNote(plan, { summary: 's', card: { kicker: 'k', headline: 'h', sub: 'the sub', blocks: [] } } as never);
    expect(card.card?.sub).toBe(`${plan.caution} the sub`);
    expect(planQuery('sip of 5000 for 10 years at 11%', ontology)!.caution).toBe('Returns are not guaranteed.');
  });

  it('suggests only tools about the words of the question', () => {
    const ids = (q: string) => matchingTools(q, catalog.commands).map((x) => x.c.id);
    expect(ids('what is rsi')[0]).toBe('rsi');
    expect(ids('best mutual fund')).toContain('fund');
    expect(ids('write me a poem')).toEqual([]);
    expect(ids('is it good or bad')).toEqual([]);
  });
});

describe('Companies that have listed since the names were written', () => {
  it('reads them as listed shares, with the code they trade under', () => {
    for (const [name, sym] of [['BlueStone share price', 'BLUESTONE'], ['Shadowfax price', 'SHADOWFAX'], ['Atomberg share price', 'ATOMBERG'], ['what is NSDL price', 'NSDL'], ['HDB Financial share price', 'HDBFS'], ['Vikram Solar share price', 'VIKRAMSOLR'], ['nse share price', 'NSE']]) {
      if (!universe.bySymbol.has(sym)) continue;
      expect(route(name), name).toBe(`/quote ${sym}`);
      expect(ontology.resolveExact(sym)).toMatchObject({ type: 'STOCK', status: 'LISTED', symbol: sym });
    }
  });

  it('keeps an IPO as an IPO until the exchanges list it', () => {
    const o = new StockOntology();
    o.seed([{ id: 'ACMEIPO', type: 'IPO', name: 'Acme Rockets', shortName: 'Acme Rockets', aliases: ['acme rockets'], peers: [], holding: false } as never], {});
    expect(o.resolveExact('acme rockets')?.type).toBe('IPO');
    o.registerUniverse({ list: [{ sym: 'ACMEROCK', name: 'Acme Rockets Limited', bseCode: '', sector: 'Defence' }], bySymbol: new Map(), renamed: {}, formerNames: [] } as never);
    expect(o.resolveExact('acme rockets')).toMatchObject({ type: 'STOCK', symbol: 'ACMEROCK', status: 'LISTED' });
  });
});

describe('What leaves the browser', () => {
  const sentFor = (q: string) => buildWebQueries(q, decideWebSearch(q).kind || 'explicit', {}).display;

  it('takes out amounts however they are written', () => {
    for (const q of ['i lost 80k in paytm', 'i put 2.5 cr in reliance', '1,50,000 in sbi', '5L in yes bank', '50 thousand in sbi', 'lost 5000 rupees in paytm', '₹80,000 in paytm', '2 lakh in paytm', 'rupees 5000 in TCS', 'aadhaar 1234 5678 9012']) {
      expect(sanitizeWebQuery(q), q).not.toMatch(/\d/);
    }
    expect(sanitizeWebQuery('PAN ABCDE1234F refund status')).not.toContain('ABCDE1234F');
    expect(sanitizeWebQuery('fifty thousand rupees in sbi')).toBe('in sbi');
    expect(sanitizeWebQuery('lost one lakh twenty thousand in paytm')).toBe('lost in paytm');
    expect(sanitizeWebQuery('one year return of the top ten stocks')).toBe('one year return of the top ten stocks');
    expect(sanitizeWebQuery('q3 2027 results')).toBe('q3 2027 results');
    expect(sentFor('reliance buyback price 2850 latest news')).not.toContain('2850');
  });

  it('does not search for a statement about the reader’s own money', () => {
    for (const q of ['i lost 80k in paytm latest news', 'my 80k in paytm latest news', 'i put 2.5 cr in reliance latest news', 'mera paisa doob gaya latest news', 'latest news on hdfc bank i bought at 1650']) {
      expect(decideWebSearch(q).use, q).toBe(false);
    }
  });

  it('describes exactly what was sent', () => {
    const note = (...sent: string[]) => webPrivacyNote({ runs: sent.map((s) => ({ source: 'wikipedia', sent: s })) } as never);
    expect(note('paytm news')).toContain('No profile, watchlist, chat history or amounts were sent.');
    expect(note('q3 2027 results tcs')).toContain('or amounts were sent');
    expect(note('One 97 Communications (Paytm)')).toContain('or amounts were sent');
    expect(note('nifty 25000 level')).toContain('Numbers in the search words: 25000.');
    expect(note('nifty 25000 level')).not.toContain('or amounts');
  });
});

describe('Chaining tools by typing', () => {
  const parse = (q: string, active?: string) => parseToolRewireIntent(q, ontology, active);

  it('never reads a joining word as a stock', () => {
    expect(parse('also run /fscore and /var', 'HDFCBANK')?.commands).toEqual(['/fscore HDFCBANK', '/var HDFCBANK']);
    expect(parse('rewire with /dcf and /var', 'TCS')?.commands).toEqual(['/dcf TCS', '/var TCS']);
    expect(parse('chain /ipo with /anomalies')?.commands).toEqual(['/ipo', '/anomalies']);
  });

  it('gives a stock named once to every tool in the chain', () => {
    expect(parse('also run /fscore and /delivery for sbi', 'TCS')?.commands).toEqual(['/fscore SBIN', '/delivery SBIN']);
    expect(parse('chain /dcf hdfcbank and /var hdfcbank')?.commands).toEqual(['/dcf HDFCBANK', '/var HDFCBANK']);
    expect(parse('combine /ta tcs, /ta wipro')?.commands).toEqual(['/ta TCS', '/ta WIPRO']);
  });

  it('asks for a stock instead of taking BSE Ltd', () => {
    expect(parse('also run /fscore and /var')).toMatchObject({ commands: [], needStock: ['/fscore', '/var'], tools: ['/fscore', '/var'] });
  });

  it('keeps what was typed for the other tools', () => {
    expect(parse('also run /sip 5000 12% 15y and /sector IT')?.commands).toEqual(['/sip 5000 12% 15y', '/sector IT']);
  });
});

describe('Feedback on an answer', () => {
  const turn = (command: string, symbols?: string[], text = ''): ChatTurn =>
    ({ id: 't', role: 'assistant', text, command, ts: 0, card: { summary: text, symbols, card: { blocks: [{ type: 'note', text: '' }] } }, provenance: { entities: ['State Bank of India'] } }) as never;
  const reflect = (t: ChatTurn, activeSymbol?: string) => reflectOnTurn(createSeedAcePlaybook(), t, 'down', { ontology, asOf: panel.asOf, activeSymbol });

  it('suggests tools for the stock that was shown', () => {
    const commands = reflect(turn('/ta SBIN')).rewireSuggestions.map((s) => s.command);
    expect(commands).toEqual(['/dcf SBIN', '/anomalies SBIN', '/var SBIN']);
    expect(reflect(turn('/ta sbi')).rewireSuggestions[0].command).toBe('/dcf SBIN');
    expect(reflect(turn('', undefined), 'TCS').rewireSuggestions[0].command).toBe('/dcf TCS');
  });

  it('offers only whole-market tools when no stock was shown, and never BSE Ltd', () => {
    for (const t of [turn('/breadth'), turn('/health', undefined, 'Archived data')]) {
      const { rewireSuggestions, deltas } = reflect(t, 'TCS');
      expect(rewireSuggestions.length).toBeGreaterThan(0);
      for (const s of rewireSuggestions) expect(s.command).not.toMatch(/ /);
      expect(JSON.stringify({ rewireSuggestions, deltas })).not.toMatch(/2026-12-16|\bBSE\b|D3/);
    }
  });
});

describe('Facts a person states about themselves', () => {
  it('takes only clear first-person statements', () => {
    expect(extractPersonalFacts('My name is Aarav').profilePatch).toEqual({ name: 'Aarav' });
    expect(extractPersonalFacts('I am 35 years old').profilePatch).toEqual({ age: 35 });
    expect(extractPersonalFacts('i am 35 years and want to retire early').profilePatch).toEqual({ age: 35 });
    expect(extractPersonalFacts('I invest 15k a month').profilePatch).toEqual({ monthlySip: 15000 });
    expect(extractPersonalFacts('I am a conservative investor').profilePatch).toEqual({ riskStyle: 'conservative' });
    expect(extractPersonalFacts('I am 36, 30% tax slab, SIP of 45,000, growth investor').profilePatch).toEqual({ age: 36, taxSlab: 30, monthlySip: 45000, riskStyle: 'growth' });
  });

  it('takes nothing from commands, questions and talk about the market', () => {
    for (const q of [
      '/sip 2000 12% 15y', 'Which smallcaps are high risk right now?', 'I am Indian, show me SBIN price', "I'm Not sure about TCS", 'What does aggressive growth investing mean?', 'best sip 2027', 'sip 5000 for 10 years',
      'what if I invest 7000 a month in an index fund', 'if I invest 15000 per month for 10 years how much will I get', 'suppose i invest 60000 monthly',
      "i'm 20 years away from retirement", 'i am 30 years from retirement', 'i am 25 years into my home loan',
      'nifty fell 30% in the crash', 'i am 50 percent in cash', 'call me later', '30% tax slab explained', 'conservative investor stocks',
    ]) {
      expect(extractPersonalFacts(q), q).toEqual({ profilePatch: {}, note: undefined });
    }
  });

  it('replaces the older note of the same kind and leaves the reader’s own notes', () => {
    const note = (text: string, source: 'chat' | 'user') => ({ id: text, text, source, createdAt: 0 }) as never;
    const left = dropReplacedNotes([note('Name: Aarav · Monthly SIP: ₹5,000', 'chat'), note('Monthly SIP: ₹2,000', 'chat'), note('Monthly SIP: my own note', 'user')], 'Monthly SIP: ₹9,000');
    expect(left.map((m) => m.text)).toEqual(['Name: Aarav', 'Monthly SIP: my own note']);
  });
});

describe('Example figures', () => {
  it('are never called the reader’s own', async () => {
    for (const command of ['/fire', '/cashpark', '/glidepath', '/montecarlo']) {
      const text = JSON.stringify((await runTerminalCommand(command, ctx())).card);
      expect(text, command).toContain('Examples, not your figures');
      expect(text, command).not.toMatch(/Personalized|Your Monthly SIP|[Ii]n your \d+% slab/);
    }
    expect(personalizedStarters({ ...DEFAULT_PROFILE, persona: 'PLANNER' }).some((s) => s.badge === 'Your figure')).toBe(false);
    expect(buildStableSystemPrefix(DEFAULT_PROFILE, [])).not.toMatch(/Age=|Tax=|SIP/);
  });

  it('give way to saved and typed ones', async () => {
    const mine = { ...DEFAULT_PROFILE, monthlySip: 9000, monthlyExpense: 40000 };
    expect(isOwnFigure(mine, 'monthlySip')).toBe(true);
    const saved = JSON.stringify((await runTerminalCommand('/fire', ctx({ profile: mine }))).card);
    expect(saved).toContain('Your Monthly SIP');
    expect(saved).not.toContain('Examples, not your figures');
    expect(JSON.stringify((await runTerminalCommand('/glidepath 50', ctx())).card)).not.toContain('Examples, not your figures');
    expect(planQuery('can i retire at 45', ontology, mine)?.steps[0].command).toBe('/fire 40000');
  });
});

describe('The check on rupee figures written by the local model', () => {
  const facts = 'HDFCBANK (HDFC Bank): close ₹842.50 (-0.60%)';

  it('keeps the reader’s own amount and what follows from it', () => {
    const answer = 'If HDFC Bank falls 10%, your ₹50,000 becomes ₹45,000, a loss of ₹5,000.';
    expect(guardNumbers(answer, facts, 'if i put 50000 in HDFC Bank and it falls 10% how much do i lose')).toEqual({ text: answer, droppedCount: 0 });
    expect(guardNumbers('₹1 lakh becomes ₹1,20,000.', '', 'what if 1 lakh grows 20%').droppedCount).toBe(0);
  });

  it('removes a wrong price however the rupee is written, and only that line', () => {
    for (const price of ['₹1,900', 'Rs 1,900', 'Rs. 1,900', 'INR 1,900', '1,900 rupees']) {
      const { text, droppedCount } = guardNumbers(`It closed at ₹842.50.\nHDFC Bank trades near ${price}.`, facts, 'is hdfc bank expensive');
      expect(text, price).toBe('It closed at ₹842.50.');
      expect(droppedCount).toBe(1);
    }
  });
});

describe('The local model’s conversation', () => {
  const engine = litertEngine as unknown as Record<string, unknown>;
  const before = { ...engine };
  type Sent = { type: string; reqId: string; messages: { role: string; content: string }[] };

  /** The real engine with a stand-in for the worker that runs the model. */
  function standIn(reply: (n: number) => string) {
    const listeners: ((e: { data: unknown }) => void)[] = [];
    const sent: Sent[] = [];
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    clearAiCache();
    Object.assign(engine, {
      tfWorker: {
        addEventListener: (type: string, f: (e: { data: unknown }) => void) => type === 'message' && listeners.push(f),
        removeEventListener: (_: string, f: (e: { data: unknown }) => void) => listeners.includes(f) && listeners.splice(listeners.indexOf(f), 1),
        postMessage: (p: Sent) => {
          if (p.type !== 'generate') return;
          sent.push(p);
          const rawText = reply(sent.length);
          setTimeout(() => [...listeners].forEach((f) => f({ data: { type: 'gen_done', reqId: p.reqId, rawText, cancelled: false } })), 0);
        },
      },
      tfWorkerReady: true,
      activePreset: 'qwen35-0.8b',
      history: [],
      bumpIdleUnloadTimer: () => {},
    });
    const playbook = createSeedAcePlaybook();
    const ask = (prompt: string, turnContext = '', profile = DEFAULT_PROFILE, deskContext = '') =>
      litertEngine.generateStream({
        prompt, systemPrompt: buildStableSystemPrefix(profile, []), turnContext: [buildAcePlaybookPrompt(playbook, prompt), turnContext].join('\n\n'), deskContext, mode: 'chat',
        cacheKeyMeta: { persona: profile.persona, dataDate: '2027-01-01' }, onToken: () => {},
      });
    return { sent, ask };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.assign(engine, before);
  });

  it('does not replay an answer about another company or for an older profile', async () => {
    const { ask } = standIn((n) => `this is answer ${n}`);
    expect((await ask('what are its risks', 'Active focus: HDFC Bank')).text).toBe('this is answer 1');
    expect((await ask('what are its risks', 'Active focus: Reliance')).text).toBe('this is answer 2');
    const split = 'how should a family split savings between shares and debt';
    expect((await ask(split)).text).toBe('this is answer 3');
    expect(await ask(split)).toMatchObject({ text: 'this is answer 3', fromCache: true });
    expect((await ask(split, '', { ...DEFAULT_PROFILE, age: 60, taxSlab: 10 })).text).toBe('this is answer 4');
  });

  it('sends each follow-up with the two exchanges before it', async () => {
    const { ask, sent } = standIn((n) => `this is answer ${n}`);
    const questions = ['what is a debt fund', 'explain more about that', 'and its tax treatment', 'is it better than an fd', 'give me the risk of it', 'anything else on it'];
    for (const q of questions) await ask(q);
    sent.forEach((p, i) => {
      const earlier = p.messages.slice(1, -1).map((m) => m.content);
      const expected = [i - 2, i - 1].filter((k) => k >= 0).flatMap((k) => [questions[k], `this is answer ${k + 1}`]);
      expect(earlier, questions[i]).toEqual(expected);
      expect(p.messages[0]).toMatchObject({ role: 'system', content: sent[0].messages[0].content });
      expect(p.messages[p.messages.length - 1].content).toContain(questions[i]);
    });
  });

  it('remembers an answer that came from the cache', async () => {
    const { ask, sent } = standIn((n) => `this is answer ${n}`);
    const first = 'how should a family split savings between shares and debt';
    await ask(first);
    await ask(first);
    await ask('explain more about that');
    expect(sent[1].messages.slice(1, -1).map((m) => m.content)).toEqual([first, 'this is answer 1', first, 'this is answer 1']);
  });

  it('says when figures were not checked, and how many lines were removed', async () => {
    const { ask } = standIn(() => 'HDFC Bank trades near Rs 1,900.');
    expect(await ask('is HDFC Bank expensive', '', DEFAULT_PROFILE, 'HDFCBANK: close ₹842.50')).toMatchObject({ text: '', checked: true, removedLines: 1 });
    expect(await ask('what does an elss fund do for a salaried person')).toMatchObject({ checked: false, removedLines: 0 });
  });
});

describe('Answers from the files on the device', () => {
  const holidays = [{ date: '2027-01-26', name: 'Republic Day' }, { date: '2027-03-22', name: 'Holi' }, { date: '2027-08-15', name: 'Independence Day' }];
  const on = ctx({ feeds: { ...feeds, holidays } });
  const at = (ist: string) => Date.parse(`${ist}+05:30`);
  const ask = async (arg: string, now: string) => (await askDesk('marketopen', arg, on, at(now)))?.summary || '';

  it('says whether the market is open now', async () => {
    expect(await ask('today', '2027-01-02T12:00:00')).toMatch(/^Closed today: it is the weekend\. .*Monday 4 January, 9:15 am\..*Tuesday 26 January 2027, Republic Day/);
    expect(await ask('today', '2027-01-04T11:00:00')).toMatch(/^Open now/);
    expect((await askDesk('status', '', on, at('2027-01-04T11:00:00')))?.summary).toMatch(/^Open now/);
    expect(await ask('today', '2027-01-04T18:00:00')).toMatch(/Tuesday 5 January/);
    expect(await ask('today', '2027-01-26T11:00:00')).toMatch(/Closed today: .*Republic Day/);
  });

  it('answers for another day and for the next holiday', async () => {
    expect(await ask('26 jan', '2027-01-02T12:00:00')).toContain('Republic Day');
    expect(await ask('monday', '2027-01-02T12:00:00')).toMatch(/open/i);
    expect(await ask('next holiday', '2027-01-27T12:00:00')).toContain('Holi');
  });

  it('works out a move from the closing prices', async () => {
    const card = (await askDesk('why', 'RELIANCE', ctx()))!;
    const close = panel.stocks.RELIANCE.close.filter((v) => v !== null);
    const chg = (close[close.length - 1] / close[close.length - 2] - 1) * 100;
    expect(card.symbols).toEqual(['RELIANCE']);
    expect(card._dataDate).toBe(panel.asOf);
    expect(card.summary).toContain(Math.abs(chg) < 0.05 ? 'hardly moved' : `${chg > 0 ? 'rose' : 'fell'} ${Math.abs(chg).toFixed(2)}%`);
    expect(JSON.stringify(card)).toContain('cannot prove what caused it');
  });

  it('lists only headlines, filings and deals of the company asked about', async () => {
    const own = ctx({
      feeds: {
        ...feeds,
        news: [{ title: 'SBI raises deposit rates', link: 'https://example.com/a', source: 'Example', pubDate: '2027-01-01T08:00:00Z' }, { title: 'SBI Life names a new chief', link: 'https://example.com/b', source: 'Example', pubDate: '2027-01-01T08:00:00Z' }] as never,
        filings: [],
        bulkDeals: [],
        blockDeals: [],
      },
    });
    const text = JSON.stringify(await askDesk('why', 'SBIN', own));
    expect(text).toContain('SBI raises deposit rates');
    expect(text).not.toContain('SBI Life names');
    expect((await eventsDesk('deals', 'SBIN', own))?.card?.headline).toContain('No bulk or block deal in State Bank of India');
  });

  it('lists every company that shares a name, and says when there is none', async () => {
    expect(JSON.stringify(await askDesk('which', 'tata', ctx()))).toContain('TATASTEEL');
    expect((await askDesk('which', 'zzqqx', ctx()))?.error).toContain('No NSE or BSE company');
  });

  it('lists the most traded shares under a price', async () => {
    const card = (await askDesk('under', '50', ctx()))!;
    const all = universe.list.filter((u) => u.close > 0 && u.close < 50 && u.vol > 0 && !u.fund);
    expect(card.summary).toContain(all.length.toLocaleString('en-IN'));
    expect(card.summary).toContain([...all].sort((a, b) => b.valCr - a.valCr)[0].sym);
  });
});
