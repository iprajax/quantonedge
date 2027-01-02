/**
 * The strategies explained by /learn: the idea, why it has worked, when it struggles and how to read it, with a search over all
 * of that. Those without `needs` also run here on prices alone: their rules are in strategyRules.ts.
 */
export interface PlaybookEntry {
  id: string;
  name: string;
  idea: string;
  why: string;
  struggles: string;
  read: string;
  tags: string[];
  rules?: string;
  needs?: string;
}

export const PLAYBOOK_ENTRIES: PlaybookEntry[] = [
  { id: 'momentum', name: '12-1 month momentum', idea: 'Picks the stocks that rose most over the past year, leaving out the latest month, and refreshes the list monthly.', why: 'Trends tend to carry on. News is taken in slowly, and large investors build a position over months. It is one of the most studied effects in the world, India included.', struggles: "When a crash ends, last year's losers often jump and the winners lag. It trades a lot, so costs and short-term tax eat into it.", read: 'It lists stocks that have already risen. It says nothing about what a company is worth.', tags: ['trend', 'winners', 'relative strength', 'rising', 'breakout'] },
  { id: 'highs', name: 'Near 52-week high', idea: 'Holds stocks trading close to their 52-week high and above their 200-day average price.', why: 'Many people hesitate to pay more than an old high, so good news reaches the price slowly.', struggles: 'Markets that move sideways, where a new high is often followed by a drop back.', read: 'Near a high tells you where the price stands, not whether it is expensive.', tags: ['52-week', '52 week high', 'breakout', 'high', 'strength', 'new highs'] },
  { id: 'lowvol', name: 'Low volatility', idea: 'Holds the steadiest stocks: those with the smallest daily moves over the last three months.', why: 'Calm stocks have tended to return about as much as the market, with much smaller falls on the way.', struggles: 'Strong rallies, when the riskiest stocks lead and calm ones are left behind.', read: 'Having been calm is no promise of staying calm.', tags: ['defensive', 'safe', 'stable', 'low risk', 'calm', 'drawdown'] },
  { id: 'trend', name: 'Trend following', idea: 'Holds stocks in a clear uptrend: the 50-day average price is above the 200-day one and the price is above both. Ranked by the past 3 months.', why: 'It keeps you out of long falls and in long rises.', struggles: 'Sideways markets, where the trend keeps switching and each switch costs a little.', read: 'A stock leaving the list means its price trend broke, not that its business did.', tags: ['golden cross', 'moving average', 'uptrend', 'trend', '200 day', '50 day'] },
  { id: 'reversal', name: 'Pullback in an uptrend', idea: 'Looks at stocks above their 200-day average price that fell the most over the last month.', why: 'In a healthy uptrend, people often overreact to a small piece of bad news, and part of the fall is undone.', struggles: 'When the bad news is real. A sharp dip can be the start of a long fall.', read: 'Every stock on the list has just fallen sharply, so look up why before anything else.', tags: ['dip', 'mean reversion', 'meanrev', 'oversold', 'pullback', 'contrarian'] },
  { id: 'breakout', name: 'Breakout on volume', idea: 'Holds stocks that closed at a 50-day high on at least twice their normal volume.', why: 'Heavy trading at a new high suggests that large buyers are at work.', struggles: 'False starts: in a weak market the price often slips straight back.', read: 'Each stock here just made a big move, so the list changes quickly.', tags: ['breakout', 'volume', 'new high', '50 day high', 'surge'] },
  { id: 'mom6', name: '6-month momentum', idea: 'Holds the stocks that rose most over six months, leaving out the latest week.', why: 'It notices new leaders sooner than the 12-month version.', struggles: 'Choppy markets, where the six-month leaders keep changing.', read: 'It trades more often than the 12-month version and turns faster when the market does.', tags: ['momentum', '6 month', 'medium term', 'winners'] },
  { id: 'sharpe', name: 'Steady compounders', idea: 'Holds stocks with the highest 1-year return for the amount their price swung about (the Sharpe ratio).', why: 'Smooth risers keep their owners longer than stocks that jump about.', struggles: 'When money moves to other sectors and the steady leaders all fall together.', read: 'A smooth past year does not promise a smooth next one.', tags: ['quality', 'steady', 'compounder', 'risk adjusted', 'sharpe', 'consistent'] },
  { id: 'lowbeta', name: 'Low beta', idea: 'Holds stocks that moved least with the market over six months (a low beta).', why: 'Smaller falls leave less ground to make up, which helps over many years.', struggles: 'Strong bull markets, when stocks that swing more than the market pull ahead.', read: 'Beta says how much a stock moved with the market, not how safe the company is.', tags: ['beta', 'market sensitivity', 'less risky'] },
  { id: 'accumulation', name: 'Accumulation', idea: 'Holds stocks that are up over 3 months while their traded volume kept rising.', why: 'A rising price on growing volume shows that demand is spreading. It does not show who is buying.', struggles: 'When everyone owns the same stocks, one bad set of results can send them all down.', read: "It reads price and volume only. Who bought shows up later, in the company's filings.", tags: ['accumulation', 'institutional buying', 'demand', 'on balance volume'] },
  { id: 'rsi', name: 'RSI pullback', idea: 'Looks at stocks above their 200-day average price whose 14-day RSI is lowest. RSI is a score from 0 to 100 that is low after a run of falls.', why: 'Inside a lasting uptrend, a stock that fell many days in a row has often recovered.', struggles: 'When the trend itself breaks: a low score then comes before a longer fall.', read: 'Worked out from daily closing prices.', tags: ['rsi', 'relative strength index', 'short term weakness'] },
  { id: 'nolottery', name: 'No lottery tickets', idea: 'Leaves out stocks that jumped sharply on a single day and holds those whose biggest 1-day rise last month was smallest.', why: 'People overpay for stocks that might jump like a lottery ticket, and these have tended to do worse afterwards.', struggles: 'Speculative rallies, when exactly those stocks keep jumping.', read: 'It favours calm stocks, so the list overlaps with low volatility.', tags: ['lottery', 'max effect', 'speculative', 'jumps'] },
  { id: 'largecap', name: 'Largest traded', idea: 'Holds the 30 most traded NSE stocks in equal amounts.', why: 'A simple way to own large companies that are easy to buy and sell.', struggles: 'Years when mid-size and small companies lead.', read: 'Ranked by money traded, not by the official Nifty 50 weights.', tags: ['large cap', 'index', 'blue chip', 'nifty', 'core'] },
  { id: 'weekrev', name: 'Weekly reversal', idea: 'Looks at stocks that fell most over the past week, expecting part of it to be undone.', why: 'Sellers in a hurry often push a price lower than it needs to go.', struggles: 'When the fall was caused by real news, it can go on for weeks.', read: 'A study of very short periods, not something to hold for long.', tags: ['bounce', 'losers', 'weekly', 'short term'] },
  { id: 'quality', name: 'Quality compounders', idea: 'Companies that earn a lot on the money they use, with low debt and profits that keep growing.', why: 'High returns let a company pay for its own growth, and low debt helps it through bad years.', struggles: "When the price is already high. Even a fine company's shares can fall if buyers pay less for each rupee of profit.", read: 'It finds good businesses, not cheap ones.', tags: ['quality', 'roce', 'roe', 'return on capital', 'compounder', 'moat'], rules: 'Return on capital (ROCE) above 20%, return on equity (ROE) above 15 to 17%, debt less than equity, profit growth above 15% a year over 3 to 5 years', needs: 'company accounts: results and balance sheet' },
  { id: 'garp', name: 'Growth at a reasonable price (GARP)', idea: 'Growing companies whose share price is not too high for the speed of their profit growth.', why: 'The PEG ratio sets the price paid for a rupee of profit (P/E) against profit growth, so you avoid overpaying.', struggles: 'When growth slows unexpectedly, a price that looked fair soon looks expensive.', read: 'Check whether the past growth can be repeated.', tags: ['garp', 'peg', 'growth', 'valuation', 'reasonable price'], rules: 'PEG below 1, P/E below 20 to 25, profit growth above 15% a year over 3 years', needs: 'company accounts' },
  { id: 'magicformula', name: 'Magic Formula (Greenblatt)', idea: 'Ranks companies on two things at once, the return they earn on capital and their profit for the price paid, and holds the best combined ranks.', why: 'It joins a good business and a low price in one fixed rule.', struggles: 'It can lag for several years in a row, which tests patience. Banks and other lenders are left out.', read: 'Any gain comes from following the rule for years, not from a single pick.', tags: ['magic formula', 'greenblatt', 'earnings yield', 'return on capital', 'value'], rules: 'Return on capital above 25%, earnings yield (profit as a share of the price paid) above 15%, positive book value', needs: 'company accounts' },
  { id: 'piotroski', name: 'Piotroski F-Score', idea: 'A checklist of 9 yes-or-no questions on profits, debt and efficiency, scored 0 to 9.', why: 'It separates cheap companies that are improving from those that are cheap for a good reason.', struggles: 'Expensive, fast-growing companies rarely score 9. It was made for cheap ones.', read: 'It measures whether the accounts are improving, not how strong the company is.', tags: ['piotroski', 'f score', 'fundamentals', 'checklist', 'improving'], rules: 'A score of 7 or more. Common public screens use 5 to 7', needs: 'company accounts' },
  { id: 'coffeecan', name: 'Coffee Can Investing', idea: 'Companies whose sales grew over 10% and whose return on capital (ROCE) was over 15% in every one of 10 years, then left alone.', why: 'Ten unbroken years are rare, and leaving the shares alone saves costs and tax.', struggles: 'Very few companies pass, and those that do are often expensive.', read: 'It tests every single year, not the average of ten.', tags: ['coffee can', 'consistent', 'long term', 'buy and hold', 'decade'], rules: 'Sales growth above 10% and ROCE above 15% in each of the last 10 years', needs: 'ten years of company accounts' },
  { id: 'debtfree', name: 'Debt-free businesses', idea: 'Companies that owe almost nothing and earn many times the interest they pay.', why: 'No lender can force their hand, and they can still spend when times are bad.', struggles: 'It leaves out healthy industries that need to borrow, and idle cash can hold returns down.', read: 'Look at whether the business brings in cash, as well as at its debt.', tags: ['debt free', 'no debt', 'balance sheet', 'leverage', 'interest coverage'], rules: 'Debt below 0.1 to 1 times equity, profit at least 3 times the interest', needs: 'balance sheets' },
  { id: 'dividend', name: 'Dividend yield', idea: 'Companies that pay steady, sizeable dividends out of the cash they really earn.', why: 'Having to pay out cash keeps a company careful, and the income softens bad years.', struggles: 'Yield traps: the yield looks high because the price fell, and then the dividend is cut.', read: 'Check what part of the profit is paid out and whether cash from the business covers it.', tags: ['dividend', 'yield', 'income', 'payout', 'cash returns'], rules: 'Dividend yield above 2 to 3%, less than 70 to 80% of profit paid out, cash coming in from the business', needs: 'cash flow and dividends paid' },
  { id: 'promoter', name: 'Promoter conviction', idea: 'Companies whose founders (promoters) hold a large stake, have not pledged it for loans, and are adding to it.', why: 'Owners with their own money in it gain and lose along with other shareholders. With no pledge, no lender can force a sale.', struggles: 'When promoters hold almost everything, few shares are left to trade.', read: 'A rising stake says more than a large one that stays the same.', tags: ['promoter', 'pledge', 'insider', 'founder', 'ownership'], rules: 'Promoters hold more than 50%, nothing pledged, stake rising', needs: 'quarterly shareholding filings' },
  { id: 'fiibuying', name: 'Institutional buying', idea: 'Companies in which foreign and Indian institutions (FIIs and DIIs) raised their stake over the latest quarter.', why: 'Institutions do their homework and buy over several quarters, which keeps up demand.', struggles: 'When they all leave at once in a scare.', read: 'Filings come out several weeks after the quarter ends.', tags: ['fii', 'dii', 'institutional', 'foreign investors', 'mutual funds buying'], rules: 'FII stake up more than 1 percentage point in the quarter, or FII and DII together rising', needs: 'quarterly shareholding filings' },
  { id: 'graham', name: 'Graham defensive value', idea: "Benjamin Graham's test for a margin of safety: a low price for the profit and for the assets, with little debt.", why: 'A low price leaves less room to fall.', struggles: 'Value traps, which stay cheap for years. It also skips good companies that own few assets.', read: 'Always find out why the market priced the company so low.', tags: ['graham', 'value', 'margin of safety', 'price to book', 'cheap'], rules: 'P/E times price-to-book below 22.5, P/E below 15, current assets more than twice what is due within a year', needs: 'balance sheets and profits' },
  { id: 'turnaround', name: 'Earnings turnaround', idea: 'Companies whose quarterly profit jumped against a year earlier, after weak years.', why: 'Markets take time to believe a recovery, so the price can adjust over several quarters.', struggles: 'A one-time gain that only looks like a recovery.', read: 'Separate profit from the business itself from other income.', tags: ['turnaround', 'recovery', 'quarterly results', 'earnings surprise', 'profit growth'], rules: 'Quarterly profit up more than 15 to 25% on a year earlier, and above zero', needs: 'quarterly results' },
];

const ALIASES: Record<string, string> = {
  meanrev: 'reversal',
  meanreversion: 'reversal',
  'mean-reversion': 'reversal',
  defensive: 'lowvol',
  compounders: 'sharpe',
  magic: 'magicformula',
  fscore: 'trend',
};

/** In many strategies and many questions alike, so a match on one of them says nothing. */
const ORDINARY = new Set('stock share year month week day make market price good best top today tomorrow will would much many how what which when who why where up down go get give money india indian nse bse company trade trading buy sell one two my your the and for with are is it in on of to do does can should'.split(' '));

function words(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => w.replace(/s$/, '')).filter((w) => w.length > 1);
}

export function searchPlaybook(query: string, limit = 5): PlaybookEntry[] {
  const qClean = query.trim().toLowerCase();
  if (!qClean) return PLAYBOOK_ENTRIES;
  const exact = PLAYBOOK_ENTRIES.find((e) => e.id === (ALIASES[qClean] || qClean));
  if (exact) return [exact];

  const qTerms = Array.from(new Set(words(qClean))).filter((w) => !ORDINARY.has(w));

  const docs = PLAYBOOK_ENTRIES.map((e) => ({
    e,
    w: words([e.name, e.name, e.idea, e.why, e.struggles, e.read, e.rules || '', ...e.tags, ...e.tags].join(' ')),
  }));
  const avg = docs.reduce((s, d) => s + d.w.length, 0) / docs.length;
  const n = docs.length;

  return docs
    .map(({ e, w }) => {
      const tf = new Map<string, number>();
      for (const x of w) tf.set(x, (tf.get(x) || 0) + 1);
      let score = 0;
      for (const t of qTerms) {
        const f = tf.get(t) || 0;
        if (!f) continue;
        const df = docs.filter((d) => d.w.includes(t)).length;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * w.length) / avg));
      }
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.e);
}

const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The strategy at the start of typed text, by id, other name or full name, and the words after it. Null when none is named. */
export function strategyNamed(text: string): { entry: PlaybookEntry; rest: string } | null {
  const typed = text.trim().split(/\s+/);
  for (let n = typed.length; n > 0; n--) {
    const phrase = typed.slice(0, n).join(' ').toLowerCase();
    const joined = phrase.replace(/[\s-]/g, '');
    const byTag = PLAYBOOK_ENTRIES.filter((e) => e.tags.some((t) => nameKey(t) === nameKey(phrase)));
    const entry = PLAYBOOK_ENTRIES.find((e) => e.id === (ALIASES[joined] || joined) || nameKey(e.name) === nameKey(phrase)) || (byTag.length === 1 && byTag[0]);
    if (entry) return { entry, rest: typed.slice(n).join(' ') };
  }
  return null;
}
