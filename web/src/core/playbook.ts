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
  { id: 'momentum', name: '12-1 month momentum', idea: 'Buy what has risen most over the past year, skipping the latest month, and rebalance monthly.', why: 'Trends persist: investors under-react to news, and institutions add to winners gradually. One of the most studied effects worldwide, including India.', struggles: "Sharp reversals when last year's losers suddenly rally after a crash bottoms. Turnover is high so costs & STCG matter.", read: 'Describes stocks that already rose strongly; says nothing about single-company intrinsic value.', tags: ['trend', 'winners', 'relative strength', 'rising', 'breakout'] },
  { id: 'highs', name: 'Near 52-week high', idea: 'Hold stocks trading close to their 52-week high, above their 200-day average.', why: 'Investors anchor to the old high and hesitate to buy near it, so good news gets priced in gradually.', struggles: 'Choppy, range-bound markets where breakouts repeatedly fail and reverse.', read: 'Near a 52W high describes price position, not whether valuation is expensive.', tags: ['52-week', 'breakout', 'high', 'strength', 'new highs'] },
  { id: 'lowvol', name: 'Low volatility', idea: 'Hold the steadiest stocks: lowest daily swings over the last three months.', why: 'Calmer stocks have historically delivered market-like returns with much smaller drawdowns.', struggles: 'Risk-on speculative rallies where high-beta stocks lead.', read: 'Past calm swings are not a guarantee of future downside protection.', tags: ['defensive', 'safe', 'stable', 'low risk', 'calm', 'drawdown'] },
  { id: 'trend', name: 'Trend following', idea: 'Hold stocks in confirmed uptrends — 50-DMA above 200-DMA and price above both — ranked by 3M return.', why: 'Keeps you out of prolonged bear trends and inside sustained institutional advances (golden cross).', struggles: 'Whipsaws in sideways markets trigger repeated losing entries and exits.', read: 'A stock leaving the list means its price trend broke, not necessarily its business.', tags: ['golden cross', 'moving average', 'uptrend', 'trend', '200 day', '50 day'] },
  { id: 'reversal', name: 'Pullback in an uptrend', idea: 'Buy stocks in long-term uptrends (above 200-DMA) that fell the most over the last month.', why: 'Short-term overreactions in healthy trends tend to mean-revert.', struggles: 'Genuine fundamental deterioration — a sharp dip can mark the start of a downtrend.', read: 'Entry condition is a sharp 1M drop; always inspect why each stock fell.', tags: ['dip', 'mean reversion', 'meanrev', 'oversold', 'pullback', 'contrarian'] },
  { id: 'breakout', name: 'Breakout on volume', idea: 'Hold stocks closing at a 50-day high on at least 2× normal volume.', why: 'Heavy volume on a fresh high signals large institutional accumulation.', struggles: 'False breakouts in weak market breadth where price slips right back under resistance.', read: 'High turnover list — each stock just made a loud move.', tags: ['breakout', 'volume', 'new high', '50 day high', 'surge'] },
  { id: 'mom6', name: '6-month momentum', idea: 'Hold stocks that rose most over six months, skipping the latest week.', why: 'Catches emerging leadership faster than 12-month momentum.', struggles: 'Choppy markets where 6M leaders churn rapidly.', read: 'Higher turnover and faster regime sensitivity than 12-1 momentum.', tags: ['momentum', '6 month', 'medium term', 'winners'] },
  { id: 'sharpe', name: 'Steady compounders', idea: 'Hold stocks with the highest 1-year return per unit of volatility taken.', why: 'Smooth compounders attract sticky long-term ownership over erratic spikes.', struggles: 'Sharp sector rotations when steady leaders de-rate simultaneously.', read: 'Past risk-adjusted return does not guarantee next year’s smoothness.', tags: ['quality', 'steady', 'compounder', 'risk adjusted', 'sharpe', 'consistent'] },
  { id: 'lowbeta', name: 'Low beta', idea: 'Hold stocks that moved least with the broad market over six months.', why: 'Betting-against-beta effect: smoother equity compounding with smaller market drawdowns.', struggles: 'Broad bull surges where high-beta cyclicals sprint ahead.', read: 'Beta is measured against the liquid NSE panel.', tags: ['beta', 'market sensitivity', 'less risky'] },
  { id: 'accumulation', name: 'Accumulation', idea: 'Hold stocks up over 3 months whose traded volume has been steadily rising.', why: 'Rising price on expanding volume signals institutional position building.', struggles: 'Crowded consensus trades unwind violently on earnings misses.', read: 'Price-and-volume footprint only; verify the underlying filings.', tags: ['accumulation', 'institutional buying', 'demand', 'on balance volume'] },
  { id: 'rsi', name: 'RSI pullback', idea: 'Hold stocks above 200-DMA whose 14-day RSI is lowest.', why: 'Oversold pockets inside durable uptrends frequently rebound.', struggles: 'Trend breaks where low RSI precedes a breakdown below 200-DMA.', read: 'Computed on daily NSE closes.', tags: ['rsi', 'relative strength index', 'short term weakness'] },
  { id: 'nolottery', name: 'No lottery tickets', idea: 'Avoid stocks with extreme single-day spikes; hold those with the smallest max 1-day jump last month.', why: 'Stocks with lottery-like jumps often become overpriced and underperform afterward (MAX effect).', struggles: 'Speculative retail momentum rallies.', read: 'Favors calm stocks and overlaps naturally with low volatility.', tags: ['lottery', 'max effect', 'speculative', 'jumps'] },
  { id: 'largecap', name: 'Largest traded', idea: 'Hold the 30 most actively traded NSE stocks equally weighted.', why: 'Simple liquid blue-chip core proxy.', struggles: 'Mid- and small-cap breadth cycles.', read: 'Traded turnover proxy, not official Nifty 50 weights.', tags: ['large cap', 'index', 'blue chip', 'nifty', 'core'] },
  { id: 'weekrev', name: 'Weekly reversal', idea: 'Hold stocks that fell most over the past week expecting a short-term liquidity bounce.', why: 'Short-term forced selling often overshoots equilibrium.', struggles: 'News-driven selloffs that continue sliding for weeks.', read: 'Short-term statistical study, not a passive buy-and-hold rule.', tags: ['bounce', 'losers', 'weekly', 'short term'] },
  { id: 'quality', name: 'Quality compounders', idea: 'Companies earning high returns on capital with low debt and durable profit growth.', why: 'High ROCE enables self-funded compounding; low leverage protects through recessions.', struggles: 'Expensive multiples — quality leaders can suffer sharp P/E de-rating.', read: 'Finds great businesses, not automatically cheap prices.', tags: ['quality', 'roce', 'roe', 'return on capital', 'compounder', 'moat'], rules: 'ROCE > 20%, ROE > 15–17%, Debt/Equity < 1, 3–5Y profit growth > 15%', needs: 'company financials (results & balance sheet)' },
  { id: 'garp', name: 'Growth at a reasonable price (GARP)', idea: 'Growing businesses whose valuation multiple stays modest relative to earnings growth.', why: 'PEG ratio links valuation to growth so you avoid overpaying.', struggles: 'When growth unexpectedly slows, a modest P/E turns expensive fast.', read: 'Check whether historical growth is repeatable.', tags: ['garp', 'peg', 'growth', 'valuation', 'reasonable price'], rules: 'PEG < 1, P/E < 20–25, 3Y profit growth > 15%', needs: 'company financials' },
  { id: 'magicformula', name: 'Magic Formula (Greenblatt)', idea: 'Rank businesses jointly by Return on Capital and Earnings Yield; hold top combined ranks.', why: 'Combines business quality and cheap valuation in one mechanical rule.', struggles: 'Multi-year underperformance stretches that test investor discipline; excludes financials.', read: 'Edge comes from systematic patience across cycles.', tags: ['magic formula', 'greenblatt', 'earnings yield', 'return on capital', 'value'], rules: 'ROCE > 25%, Earnings Yield > 15%, positive book value', needs: 'company financials' },
  { id: 'piotroski', name: 'Piotroski F-Score', idea: 'A 0–9 checklist of improving profitability, leverage, and operating efficiency.', why: 'Separates genuine value turnarounds from value traps.', struggles: 'Expensive growth leaders rarely score 9/9; designed for value baskets.', read: 'Measures financial momentum, not absolute moat size.', tags: ['piotroski', 'f score', 'fundamentals', 'checklist', 'improving'], rules: 'F-Score ≥ 7 (common public screens use 5–7+)', needs: 'company financials' },
  { id: 'coffeecan', name: 'Coffee Can Investing', idea: 'Businesses growing revenue >10% and ROCE >15% every single year for 10 years, left untouched.', why: 'Decade-long unbroken consistency is rare and minimizes churn/tax drag.', struggles: 'Very few qualifiers and often rich entry multiples.', read: 'Tests every single year, not just the 10-year average.', tags: ['coffee can', 'consistent', 'long term', 'buy and hold', 'decade'], rules: 'Revenue growth > 10% and ROCE > 15% in each of last 10 years', needs: '10Y company financials' },
  { id: 'debtfree', name: 'Debt-free businesses', idea: 'Companies carrying near-zero borrowing and ample interest coverage.', why: 'Eliminates lender stress and gives dry powder during downturns.', struggles: 'Excludes healthy capital-intensive industries; idle cash can dilute ROE.', read: 'Check cash generation alongside low debt.', tags: ['debt free', 'no debt', 'balance sheet', 'leverage', 'interest coverage'], rules: 'Debt/Equity < 0.1–1.0, Interest Coverage > 3×', needs: 'balance sheet data' },
  { id: 'dividend', name: 'Dividend yield', idea: 'Companies distributing steady, meaningful dividends backed by free cash flow.', why: 'Cash payouts enforce capital discipline and cushion volatility.', struggles: 'Yield traps where high yield reflects a collapsing stock price before a dividend cut.', read: 'Verify payout ratio and operating cash flow.', tags: ['dividend', 'yield', 'income', 'payout', 'cash returns'], rules: 'Dividend Yield > 2–3%, Payout < 70–80%, positive CFO', needs: 'cash flow & payout data' },
  { id: 'promoter', name: 'Promoter conviction', idea: 'Companies where founders hold a large, unpledged stake and are increasing it.', why: 'Strong skin-in-the-game aligns management with minority shareholders; zero pledge avoids forced margin liquidations.', struggles: 'Very high promoter stakes reduce free-float liquidity.', read: 'Rising stake matters more than static high ownership.', tags: ['promoter', 'pledge', 'insider', 'founder', 'ownership'], rules: 'Promoter holding > 50%, Pledge = 0%, rising promoter stake', needs: 'quarterly shareholding filings' },
  { id: 'fiibuying', name: 'Institutional buying', idea: 'Companies where FIIs and DIIs increased ownership over the recent quarter.', why: 'Institutional research and multi-quarter accumulation create persistent demand.', struggles: 'Crowded institutional exits during risk-off shocks.', read: 'Quarterly filings lag by several weeks.', tags: ['fii', 'dii', 'institutional', 'foreign investors', 'mutual funds buying'], rules: 'Quarterly FII change > +1% or FII+DII rising', needs: 'quarterly shareholding filings' },
  { id: 'graham', name: 'Graham defensive value', idea: 'Benjamin Graham’s margin-of-safety test: low P/E × P/B with strong balance sheet.', why: 'Deep valuation cushions downside risk.', struggles: 'Value traps that stay cheap for years; skips high-ROE asset-light compounders.', read: 'Always verify why the market priced the business cheaply.', tags: ['graham', 'value', 'margin of safety', 'price to book', 'cheap'], rules: 'P/E × P/B < 22.5, P/E < 15, Current Ratio > 2', needs: 'balance sheet & earnings' },
  { id: 'turnaround', name: 'Earnings turnaround', idea: 'Companies whose quarterly profits jumped sharply YoY after lean years.', why: 'Markets are slow to trust a fundamental inflection, creating multi-quarter re-rating.', struggles: 'One-off exceptional gains masquerading as operational turnarounds.', read: 'Separate core operating profit from other income.', tags: ['turnaround', 'recovery', 'quarterly results', 'earnings surprise', 'profit growth'], rules: 'YoY quarterly profit growth > 15–25%, positive net profit', needs: 'quarterly P&L results' },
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

const nameKey = (text: string) => words(text).join(' ');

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
