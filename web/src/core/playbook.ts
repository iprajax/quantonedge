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
  { id: 'momentum', name: '12-1 month momentum', idea: 'Hold what has risen most over the past year, skipping the latest month, and choose again every month.', why: 'Trends tend to last: investors react slowly to news, and large funds add to winners bit by bit. One of the most studied effects in the world, India included.', struggles: "Sharp reversals when last year's losers suddenly rally after a crash bottoms. Many stocks are replaced each month, so costs and short-term tax matter.", read: 'Shows stocks that have already risen a lot. It says nothing about what the company is worth.', tags: ['trend', 'winners', 'relative strength', 'rising', 'breakout'] },
  { id: 'highs', name: 'Near 52-week high', idea: 'Hold stocks trading close to their 52-week high, above their 200-day average.', why: 'Many investors hesitate to buy near an old high, so good news takes time to show in the price.', struggles: 'Sideways markets, where prices reach a high and fall back again and again.', read: 'Near its high describes the price only. It does not say whether the stock is expensive.', tags: ['52-week', '52 week high', 'breakout', 'high', 'strength', 'new highs'] },
  { id: 'lowvol', name: 'Low volatility', idea: 'Hold the steadiest stocks: lowest daily swings over the last three months.', why: 'Calm stocks have often returned about as much as the market, with much smaller falls on the way.', struggles: 'Fast rallies, led by the stocks that swing most.', read: 'Calm in the past does not promise calm in the future.', tags: ['defensive', 'safe', 'stable', 'low risk', 'calm', 'drawdown'] },
  { id: 'trend', name: 'Trend following', idea: 'Hold stocks in a confirmed uptrend: the 50-day average above the 200-day and the price above both, those with the best 3-month return first.', why: 'Stays out of long falls and inside long rises. The 50-day average rising above the 200-day is known as a golden cross.', struggles: 'Sideways markets, where the averages cross back and forth and each signal comes too late.', read: 'A stock leaving the list means its rise has broken. It does not mean the business has.', tags: ['golden cross', 'moving average', 'uptrend', 'trend', '200 day', '50 day'] },
  { id: 'reversal', name: 'Pullback in an uptrend', idea: 'Hold stocks in long-term uptrends (above their 200-day average) that fell the most over the last month.', why: 'Short falls in a healthy trend are often overdone and made up again.', struggles: 'Companies that really have got worse: a sharp fall can be the start of a long one.', read: 'Every stock here fell hard in a month. Look for the reason before anything else.', tags: ['dip', 'mean reversion', 'meanrev', 'oversold', 'pullback', 'contrarian'] },
  { id: 'breakout', name: 'Breakout on volume', idea: 'Hold stocks closing at a 50-day high on at least twice their normal volume.', why: 'Heavy volume on a fresh high shows that many buyers took part, not just a few.', struggles: 'Weak markets, where a new high does not hold and the price falls back.', read: 'The list changes a lot, as each stock has just made a big move.', tags: ['breakout', 'volume', 'new high', '50 day high', 'surge'] },
  { id: 'mom6', name: '6-month momentum', idea: 'Hold stocks that rose most over six months, skipping the latest week.', why: 'Finds new leaders sooner than looking back 12 months.', struggles: 'Choppy markets, where the leaders change every few weeks.', read: 'More stocks are replaced each month than in 12-1 momentum, so it costs more to follow.', tags: ['momentum', '6 month', 'medium term', 'winners'] },
  { id: 'sharpe', name: 'Steady compounders', idea: 'Hold stocks with the highest 1-year return for each unit of price swing (volatility).', why: 'Steady risers keep their shareholders for longer than stocks that jump about.', struggles: 'Months when money moves to other sectors and the steady leaders fall together.', read: 'A smooth past year does not promise a smooth next one.', tags: ['quality', 'steady', 'compounder', 'risk adjusted', 'sharpe', 'consistent'] },
  { id: 'lowbeta', name: 'Low beta', idea: 'Hold stocks that moved least with the Nifty 50 over six months.', why: 'Stocks that move less than the market have often returned more than their risk would suggest, with smaller falls.', struggles: 'Strong market rises, which these stocks follow only in part.', read: 'Beta is measured against the Nifty 50. Below 1 means the stock moved less than the index.', tags: ['beta', 'market sensitivity', 'less risky'] },
  { id: 'accumulation', name: 'Accumulation', idea: 'Hold stocks up over 3 months whose traded volume has been steadily rising.', why: 'A rising price on growing volume shows that demand is spreading. It does not show who is buying.', struggles: 'Popular stocks that disappoint: everyone tries to leave at once.', read: 'Based on price and volume only. Company filings show who really owns the shares.', tags: ['accumulation', 'institutional buying', 'demand', 'on balance volume'] },
  { id: 'rsi', name: 'RSI pullback', idea: 'Hold stocks above their 200-day average whose 14-day RSI, a gauge of recent rises against falls, is lowest.', why: 'Short spells of heavy selling inside a long rise are often followed by a rebound.', struggles: 'The end of a long rise: a low RSI then comes just before a fall below the 200-day average.', read: 'Worked out from daily NSE closing prices.', tags: ['rsi', 'relative strength index', 'short term weakness'] },
  { id: 'nolottery', name: 'No lottery tickets', idea: 'Leave out stocks with extreme one-day jumps; hold those whose biggest one-day rise of the last month was the smallest.', why: 'Stocks that jump like lottery tickets often become too expensive and do worse afterwards (the MAX effect).', struggles: 'Speculative rallies, when the jumpiest stocks lead.', read: 'Prefers calm stocks, so it shares many names with low volatility.', tags: ['lottery', 'max effect', 'speculative', 'jumps'] },
  { id: 'largecap', name: 'Largest traded', idea: 'Hold the 30 most traded NSE stocks in equal parts.', why: 'A simple way to own the largest and most easily traded companies.', struggles: 'Years when mid-size and small companies lead.', read: 'Chosen by the value traded, not by the Nifty 50 list.', tags: ['large cap', 'index', 'blue chip', 'nifty', 'core'] },
  { id: 'weekrev', name: 'Weekly reversal', idea: 'Hold stocks that fell most over the past week, expecting part of the fall to be made up.', why: 'Sellers in a hurry often push a price lower than they need to.', struggles: 'Falls caused by real news, which can go on for weeks.', read: 'A pattern over days, not a list to buy and keep.', tags: ['bounce', 'losers', 'weekly', 'short term'] },
  { id: 'quality', name: 'Quality compounders', idea: 'Companies earning high returns on capital with low debt and durable profit growth.', why: 'A company that earns a lot on its capital (ROCE) can grow from its own money, and low debt protects it in bad years.', struggles: 'Shares that are already expensive: even a fine company can fall if its price ran ahead of its profit.', read: 'Finds good businesses, which are not always cheap.', tags: ['quality', 'roce', 'roe', 'return on capital', 'compounder', 'moat'], rules: 'ROCE > 20%, ROE > 15–17%, Debt/Equity < 1, 3–5Y profit growth > 15%', needs: 'company financials (results & balance sheet)' },
  { id: 'garp', name: 'Growth at a reasonable price (GARP)', idea: 'Growing companies whose price is still modest for that growth.', why: 'The PEG ratio sets the price against the growth, so you avoid paying too much for it.', struggles: 'Slowing growth: a price that looked modest then suddenly looks high.', read: 'Check whether the past growth can be repeated.', tags: ['garp', 'peg', 'growth', 'valuation', 'reasonable price'], rules: 'PEG < 1, P/E < 20–25, 3Y profit growth > 15%', needs: 'company financials' },
  { id: 'magicformula', name: 'Magic Formula (Greenblatt)', idea: 'Ranks companies by return on capital and by earnings yield together, and holds the best combined ranks.', why: 'One simple rule for both a good business and a low price.', struggles: 'Stretches of several years behind the market. It leaves out banks and other lenders.', read: 'It has worked only for those who kept to it through the bad years.', tags: ['magic formula', 'greenblatt', 'earnings yield', 'return on capital', 'value'], rules: 'ROCE > 25%, Earnings Yield > 15%, positive book value', needs: 'company financials' },
  { id: 'piotroski', name: 'Piotroski F-Score', idea: 'A checklist from 0 to 9: is the company earning more, owing less and running better than a year ago?', why: 'Tells cheap companies that are getting better from cheap ones that are getting worse.', struggles: 'Fast-growing leaders rarely score 9. It was made for cheap stocks.', read: 'Measures whether the accounts are improving, not how strong the company is.', tags: ['piotroski', 'f score', 'fundamentals', 'checklist', 'improving'], rules: 'F-Score ≥ 7 (common public screens use 5–7+)', needs: 'company financials' },
  { id: 'coffeecan', name: 'Coffee Can Investing', idea: 'Companies that grew sales by more than 10% and earned over 15% on capital in every one of 10 years, bought once and left alone.', why: 'Ten good years in a row are rare, and holding on saves costs and tax.', struggles: 'Very few companies qualify, and they are often expensive.', read: 'Tests every single year, not only the average of ten.', tags: ['coffee can', 'consistent', 'long term', 'buy and hold', 'decade'], rules: 'Revenue growth > 10% and ROCE > 15% in each of last 10 years', needs: '10Y company financials' },
  { id: 'debtfree', name: 'Debt-free businesses', idea: 'Companies with almost no borrowing, whose profit covers their interest many times over.', why: 'No lender can force their hand, and they can invest when others cannot.', struggles: 'Leaves out healthy industries that need loans, and idle cash can lower returns.', read: 'Look at the cash the business makes as well as the low debt.', tags: ['debt free', 'no debt', 'balance sheet', 'leverage', 'interest coverage'], rules: 'Debt/Equity < 0.1–1.0, Interest Coverage > 3×', needs: 'balance sheet data' },
  { id: 'dividend', name: 'Dividend yield', idea: 'Companies that pay steady dividends out of the cash they make.', why: 'Paying out cash keeps managers careful, and the income softens falls in the price.', struggles: 'A high yield can come from a price that has collapsed just before the dividend is cut.', read: 'Check what share of the profit is paid out, and the cash behind it.', tags: ['dividend', 'yield', 'income', 'payout', 'cash returns'], rules: 'Dividend Yield > 2–3%, Payout < 70–80%, positive CFO', needs: 'cash flow & payout data' },
  { id: 'promoter', name: 'Promoter conviction', idea: 'Companies whose founders own a large share, have not pledged it for loans and are adding to it.', why: 'Founders who own a lot gain and lose with the other shareholders. With nothing pledged, a lender cannot force a sale.', struggles: 'With a very high stake, few shares are left to trade.', read: 'A rising stake says more than a high one that stays the same.', tags: ['promoter', 'pledge', 'insider', 'founder', 'ownership'], rules: 'Promoter holding > 50%, Pledge = 0%, rising promoter stake', needs: 'quarterly shareholding filings' },
  { id: 'fiibuying', name: 'Institutional buying', idea: 'Companies where foreign and Indian institutions (FIIs and DIIs) own more than a quarter ago.', why: 'Large funds research well and buy over several quarters, which keeps demand going.', struggles: 'Crowded stocks, which many funds own and then leave together.', read: 'The filings come out some weeks after the quarter ends.', tags: ['fii', 'dii', 'institutional', 'foreign investors', 'mutual funds buying'], rules: 'Quarterly FII change > +1% or FII+DII rising', needs: 'quarterly shareholding filings' },
  { id: 'graham', name: 'Graham defensive value', idea: "Benjamin Graham's test: a low price against both earnings and assets, and a strong balance sheet.", why: 'Paying little leaves room for mistakes.', struggles: 'Cheap stocks can stay cheap for years, and it passes over good companies that need few assets.', read: 'Always ask why the market has priced the company so low.', tags: ['graham', 'value', 'margin of safety', 'price to book', 'cheap'], rules: 'P/E × P/B < 22.5, P/E < 15, Current Ratio > 2', needs: 'balance sheet & earnings' },
  { id: 'turnaround', name: 'Earnings turnaround', idea: 'Companies whose quarterly profits jumped sharply YoY after lean years.', why: 'Investors are slow to believe a recovery, so the price can take several quarters to catch up.', struggles: 'One-time gains that only look like a recovery.', read: 'Separate the profit of the main business from other income.', tags: ['turnaround', 'recovery', 'quarterly results', 'earnings surprise', 'profit growth'], rules: 'YoY quarterly profit growth > 15–25%, positive net profit', needs: 'quarterly P&L results' },
];

const ALIASES: Record<string, string> = {
  meanrev: 'reversal',
  meanreversion: 'reversal',
  'mean-reversion': 'reversal',
  defensive: 'lowvol',
  compounders: 'sharpe',
  magic: 'magicformula',
  fscore: 'piotroski',
};

function words(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => w.replace(/s$/, '')).filter((w) => w.length > 1);
}

export function searchPlaybook(query: string, limit = 5): PlaybookEntry[] {
  const qClean = query.trim().toLowerCase();
  if (!qClean) return PLAYBOOK_ENTRIES;
  const exact = PLAYBOOK_ENTRIES.find((e) => e.id === (ALIASES[qClean] || qClean));
  if (exact) return [exact];

  const qTerms = Array.from(new Set(words(qClean)));
  if (!qTerms.length) return PLAYBOOK_ENTRIES.slice(0, limit);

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
