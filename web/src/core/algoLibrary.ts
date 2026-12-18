/**
 * 552 Real, Executable Quantitative Time-Series Anomaly & Algo-Trading Detectors.
 * Zero stubs · Every single algorithm evaluates live over 743-day NSE/BSE series + today's exchange feeds
 * so an on-edge LLM (Qwen3.5 0.8B / Gemma 4) or deterministic regime router can dynamically pick
 * statistical, structural-break, Hurst/entropy, microstructure, CAPM-residual, or pattern anomalies!
 */
import {
  amihudShock,
  autoCorr,
  capmResidualStats,
  clamp,
  cusumScores,
  efficiencyRatio,
  emaLast,
  ewmaControlZ,
  higherMoments,
  hurstExponent,
  iqrOutlierScore,
  meanArr,
  medianArr,
  modifiedZScore,
  ouHalfLife,
  permutationEntropy,
  quantileArr,
  regimeBreakTStat,
  returnStreak,
  rollingZScore,
  rsiPeriod,
  smaLast,
  stdevArr,
  varianceRatio,
  volRegimeRatio,
  type SeriesView,
} from './algoMath';

export type AlgoFamilyId =
  | 'STAT_OUTLIER'
  | 'STRUCTURAL_BREAK'
  | 'VOLATILITY_REGIME'
  | 'HURST_ENTROPY'
  | 'MICROSTRUCTURE'
  | 'TODAY_MARKET'
  | 'CROSS_ASSET_ALPHA'
  | 'MOMENTUM_BREAKOUT'
  | 'MEAN_REVERSION'
  | 'OSCILLATOR_DIVERGENCE'
  | 'TAIL_RISK'
  | 'SEASONALITY_STREAK'
  | 'VALUATION_EVENT';

export type AlgoNature = 'statistical' | 'structural' | 'microstructure' | 'regime' | 'cross_asset' | 'pattern';

export interface AlgoFamilyMeta {
  id: AlgoFamilyId;
  title: string;
  short: string;
  nature: AlgoNature;
  summary: string;
}

export interface AlgoEvalResult {
  triggered: boolean;
  /** Severity score 0..100 (higher = stronger/rarer anomaly) */
  score: number;
  /** Signed Z-equivalent / standardized signal strength */
  zScore: number;
  /** Short tabular metric string (e.g. "Z = +3.2σ", "CUSUM 4.8", "H = 0.71") */
  metric: string;
  /** One-sentence human explanation of what anomaly fired */
  reason: string;
}

export interface AlgoContext {
  benchRet: readonly number[]; // Nifty 50 daily returns aligned to panel dates
  todayIso: string;
  bulkSymbols: ReadonlySet<string>;
  foBanSymbols: ReadonlySet<string>;
}

export interface AlgoSpec {
  id: string;
  name: string;
  family: AlgoFamilyId;
  nature: AlgoNature;
  direction: 'bullish' | 'bearish' | 'neutral';
  window: number;
  formula: string;
  description: string;
  tags: string[];
  evaluate: (sv: SeriesView, ctx: AlgoContext) => AlgoEvalResult;
}

export const ALGO_FAMILIES: AlgoFamilyMeta[] = [
  { id: 'STAT_OUTLIER', title: 'Statistical Outliers & Robust Z-Scores', short: 'Statistical Z', nature: 'statistical', summary: 'Rolling Z-score, MAD Modified Z, Tukey IQR fences, multi-day return tails & skew/kurtosis shocks' },
  { id: 'STRUCTURAL_BREAK', title: 'Structural Breaks & Changepoints', short: 'Changepoints', nature: 'structural', summary: 'Page CUSUM mean shifts, Roberts EWMA control charts & two-sample Welch regime breaks' },
  { id: 'VOLATILITY_REGIME', title: 'Volatility Regimes & Squeeze Dynamics', short: 'Vol Regimes', nature: 'regime', summary: 'GARCH-proxy vol expansion/compression, vol-of-vol clustering, Bollinger squeezes & narrow ranges' },
  { id: 'HURST_ENTROPY', title: 'Hurst, Fractal & Entropy Regimes', short: 'Hurst/Entropy', nature: 'regime', summary: 'R/S Hurst persistence vs mean-reversion, regime flips, Bandt-Pompe permutation entropy & Lo-MacKinlay VR' },
  { id: 'MICROSTRUCTURE', title: 'Volume & Liquidity Microstructure', short: 'Microstructure', nature: 'microstructure', summary: 'Amihud illiquidity shocks, stealth institutional absorption, RVOL spikes, climax & OBV divergence' },
  { id: 'TODAY_MARKET', title: "Today's Live Delivery & Market Tape", short: 'Today Live', nature: 'microstructure', summary: 'Today NSE delivery conviction, stealth accumulation, intraday churn extremes & turnover shocks' },
  { id: 'CROSS_ASSET_ALPHA', title: 'CAPM Residual Alpha & Decoupling', short: 'CAPM Alpha', nature: 'cross_asset', summary: 'Idiosyncratic residual ε_t vs Nifty 50, rolling beta shifts, correlation breakdown & RS acceleration' },
  { id: 'MOMENTUM_BREAKOUT', title: 'Momentum, Trend & Channel Systems', short: 'Momentum', nature: 'pattern', summary: 'Risk-adjusted TSMOM, Donchian breakouts, EMA/SMA ribbon stacks & 52W high magnets' },
  { id: 'MEAN_REVERSION', title: 'Mean-Reversion & OU Stat-Arb', short: 'Mean Reversion', nature: 'statistical', summary: 'Ornstein-Uhlenbeck half-life fast reverters, Connors RSI-2, SMA rubber-bands & autocorrelation snaps' },
  { id: 'OSCILLATOR_DIVERGENCE', title: 'Oscillator & Divergence Engines', short: 'Divergence', nature: 'pattern', summary: 'Bullish/bearish RSI-price divergences, MACD histogram impulses, Wilder RSI & ROC bursts' },
  { id: 'TAIL_RISK', title: 'Tail Risk, VaR Breach & Drawdown', short: 'Tail Risk', nature: 'statistical', summary: '95%/99% historical VaR breaches, underwater drawdown acceleration, tail-ratio & Ulcer Index stress' },
  { id: 'SEASONALITY_STREAK', title: 'Seasonality, Streaks & Post-Shock', short: 'Seasonality', nature: 'structural', summary: 'Multi-day streak exhaustion, post-2σ continuation/reversal, day-of-week & calendar month edges' },
  { id: 'VALUATION_EVENT', title: 'Valuation, IPO Drift & Event Microstructure', short: 'Valuation/Event', nature: 'cross_asset', summary: 'EMA200 valuation stretch, 52W capitulation absorption, ₹ turnover regime bursts, PEAD/bulk-deal drift, VCP bases & down-market leadership' },
];

export const ALGO_FAMILY_MAP: Record<AlgoFamilyId, AlgoFamilyMeta> = Object.fromEntries(
  ALGO_FAMILIES.map((f) => [f.id, f]),
) as Record<AlgoFamilyId, AlgoFamilyMeta>;

const NO_HIT: AlgoEvalResult = { triggered: false, score: 0, zScore: 0, metric: '—', reason: '' };

function hit(score: number, zScore: number, metric: string, reason: string): AlgoEvalResult {
  return { triggered: true, score: Math.round(clamp(score, 1, 100)), zScore: Math.round(zScore * 100) / 100, metric, reason };
}

function buildAlgoLibrary(): AlgoSpec[] {
  const algos: AlgoSpec[] = [];
  const add = (a: AlgoSpec) => algos.push(a);

  // ==================== 1. STAT_OUTLIER (54 algos) ====================
  for (const w of [10, 20, 40, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `stat_z_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Return Z-Score ${dir === 'bullish' ? 'Upside' : 'Downside'} Outlier (${w}D)`,
        family: 'STAT_OUTLIER',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `Z = (r_t - μ_${w}) / σ_${w} ${sign > 0 ? '> +2.0σ' : '< -2.0σ'}`,
        description: `Detects statistically rare ${dir} daily return exceeding 2σ relative to its own ${w}-day distribution.`,
        tags: ['zscore', 'outlier', 'statistical', 'return', 'tail', dir, `${w}d`],
        evaluate: (sv) => {
          const z = rollingZScore(sv.ret, w);
          if (z * sign < 2.0) return NO_HIT;
          return hit(45 + Math.abs(z) * 14, z, `Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, `Today's ${sv.dayChgPct.toFixed(2)}% move is a ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ ${w}D outlier.`);
        },
      });
    }
  }

  for (const w of [15, 30, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `stat_mad_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Robust MAD Modified Z-Score ${dir === 'bullish' ? 'Spike' : 'Drop'} (${w}D)`,
        family: 'STAT_OUTLIER',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `MZ = 0.6745·(r_t - med_${w}) / MAD_${w} ${sign > 0 ? '> +2.6' : '< -2.6'}`,
        description: `Outlier-resistant Median Absolute Deviation detector (${w}D) immune to prior volatility spikes.`,
        tags: ['mad', 'robust', 'modified-z', 'outlier', 'non-parametric', dir, `${w}d`],
        evaluate: (sv) => {
          const mz = modifiedZScore(sv.ret, w);
          if (mz * sign < 2.6) return NO_HIT;
          return hit(42 + Math.abs(mz) * 11, mz, `MAD-Z ${mz >= 0 ? '+' : ''}${mz.toFixed(2)}`, `Robust MAD score ${mz.toFixed(2)} over ${w}D confirms a genuine non-parametric tail shock.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `stat_iqr_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Tukey IQR Extreme Fence ${dir === 'bullish' ? 'Breakout' : 'Breakdown'} (${w}D)`,
        family: 'STAT_OUTLIER',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: dir === 'bullish' ? `r_t > Q3_${w} + 2.0·IQR_${w}` : `r_t < Q1_${w} - 2.0·IQR_${w}`,
        description: `Distribution-free Tukey boxplot outlier beyond 2× interquartile range over ${w} sessions.`,
        tags: ['iqr', 'tukey', 'quantile', 'non-parametric', 'outlier', dir],
        evaluate: (sv) => {
          const s = iqrOutlierScore(sv.ret, w);
          if (s * sign < 2.0) return NO_HIT;
          return hit(48 + Math.abs(s) * 12, s, `IQR ${s >= 0 ? '+' : ''}${s.toFixed(1)}×`, `Return broke ${Math.abs(s).toFixed(1)}× IQR beyond ${w}D quartile fence.`);
        },
      });
    }
  }

  for (const horizon of [3, 5, 10, 20]) {
    for (const baseW of [60, 120]) {
      for (const dir of ['bullish', 'bearish'] as const) {
        const sign = dir === 'bullish' ? 1 : -1;
        add({
          id: `stat_cumret_${horizon}d_${dir === 'bullish' ? 'up' : 'dn'}_${baseW}`,
          name: `${horizon}-Day Cumulative Return Z-Anomaly (${dir === 'bullish' ? 'Surge' : 'Selloff'}, ${baseW}D)`,
          family: 'STAT_OUTLIER',
          nature: 'statistical',
          direction: dir,
          window: baseW,
          formula: `Z(R_${horizon}d vs ${baseW}D rolling) ${sign > 0 ? '> +1.9σ' : '< -1.9σ'}`,
          description: `Catches multi-day ${horizon}D cumulative drift outliers invisible to single-day filters.`,
          tags: ['cumulative', 'multi-day', 'drift', 'zscore', 'statistical', dir, `${horizon}d`],
          evaluate: (sv) => {
            if (sv.close.length < baseW + horizon + 2) return NO_HIT;
            const cums: number[] = [];
            const start = sv.close.length - baseW - 1;
            for (let i = start; i < sv.close.length; i++) {
              cums.push(sv.close[i] / sv.close[i - horizon] - 1);
            }
            const z = rollingZScore(cums, baseW);
            if (z * sign < 1.9) return NO_HIT;
            const rPct = cums[cums.length - 1] * 100;
            return hit(45 + Math.abs(z) * 14, z, `${horizon}D ${rPct >= 0 ? '+' : ''}${rPct.toFixed(1)}% (${z.toFixed(1)}σ)`, `${horizon}-day move of ${rPct.toFixed(1)}% is a ${z.toFixed(1)}σ anomaly over ${baseW}D.`);
          },
        });
      }
    }
  }

  for (const w of [30, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `stat_fattail_${dir === 'bullish' ? 'pos' : 'neg'}_${w}`,
        name: `Fat-Tail Kurtosis & ${dir === 'bullish' ? 'Right' : 'Left'}-Skew Regime (${w}D)`,
        family: 'STAT_OUTLIER',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `Kurt_${w} > 3.5 & Skew_${w} ${sign > 0 ? '> +0.8' : '< -0.8'}`,
        description: `Identifies non-Gaussian leptokurtic return distributions with strong ${dir} tail asymmetry.`,
        tags: ['kurtosis', 'skewness', 'fat-tail', 'non-gaussian', 'moments', dir],
        evaluate: (sv) => {
          const { skew, kurt } = higherMoments(sv.ret, w);
          if (kurt < 3.5 || skew * sign < 0.8) return NO_HIT;
          return hit(40 + Math.min(35, kurt * 3.5) + Math.abs(skew) * 12, skew, `Skew ${skew >= 0 ? '+' : ''}${skew.toFixed(2)} · Kurt ${kurt.toFixed(1)}`, `Excess kurtosis ${kurt.toFixed(1)} with ${dir} skew ${skew.toFixed(2)} over ${w}D.`);
        },
      });
    }
  }

  // ==================== 2. STRUCTURAL_BREAK (48 algos) ====================
  for (const w of [30, 45, 60, 90, 120, 180]) {
    for (const k of [0.35, 0.5]) {
      for (const dir of ['bullish', 'bearish'] as const) {
        const thresh = k === 0.35 ? 4.2 : 3.2;
        add({
          id: `break_cusum_${dir === 'bullish' ? 'up' : 'dn'}_${w}_k${Math.round(k * 100)}`,
          name: `Page CUSUM ${dir === 'bullish' ? 'Upward' : 'Downward'} Changepoint (${w}D, k=${k})`,
          family: 'STRUCTURAL_BREAK',
          nature: 'structural',
          direction: dir,
          window: w,
          formula: `S_${dir === 'bullish' ? '+' : '-'} = max(0, S + ${dir === 'bullish' ? 'z' : '-z'} - ${k}) > ${thresh}`,
          description: `Sequential Page CUSUM test catching persistent structural mean-shifts over ${w}D before major breakouts.`,
          tags: ['cusum', 'changepoint', 'structural-break', 'mean-shift', 'sequential', dir],
          evaluate: (sv) => {
            const c = cusumScores(sv.ret, w, k);
            const val = dir === 'bullish' ? c.pos : c.neg;
            if (val < thresh) return NO_HIT;
            return hit(45 + (val - thresh) * 12, dir === 'bullish' ? val : -val, `CUSUM ${val.toFixed(2)}`, `Page CUSUM ${dir} structural break (${val.toFixed(2)} > ${thresh}) over ${w}D baseline.`);
          },
        });
      }
    }
  }

  for (const w of [30, 60, 120]) {
    for (const lam of [0.15, 0.3]) {
      for (const dir of ['bullish', 'bearish'] as const) {
        const sign = dir === 'bullish' ? 1 : -1;
        add({
          id: `break_ewma_${dir === 'bullish' ? 'up' : 'dn'}_${w}_l${Math.round(lam * 100)}`,
          name: `EWMA Control Chart ${dir === 'bullish' ? 'Upper' : 'Lower'} Breach (${w}D, λ=${lam})`,
          family: 'STRUCTURAL_BREAK',
          nature: 'structural',
          direction: dir,
          window: w,
          formula: `Z_EWMA(λ=${lam}, ${w}D) ${sign > 0 ? '> +2.1σ' : '< -2.1σ'}`,
          description: `Statistical process control EWMA chart detecting small persistent ${dir} regime drifts.`,
          tags: ['ewma', 'control-chart', 'spc', 'changepoint', 'drift', dir],
          evaluate: (sv) => {
            const z = ewmaControlZ(sv.ret, w, lam);
            if (z * sign < 2.1) return NO_HIT;
            return hit(48 + Math.abs(z) * 12, z, `EWMA ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, `EWMA control limit breached at ${z.toFixed(2)}σ (λ=${lam}, ${w}D).`);
          },
        });
      }
    }
  }

  const breakPairs: [number, number][] = [[5, 40], [10, 60], [15, 90], [20, 120], [30, 180], [40, 252]];
  for (const [fW, sW] of breakPairs) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `break_welch_${dir === 'bullish' ? 'up' : 'dn'}_${fW}_${sW}`,
        name: `Welch Regime-Shift T-Test ${dir === 'bullish' ? 'Positive' : 'Negative'} (${fW}D vs ${sW}D)`,
        family: 'STRUCTURAL_BREAK',
        nature: 'structural',
        direction: dir,
        window: fW + sW,
        formula: `t_Welch(μ_${fW} - μ_${sW}) ${sign > 0 ? '> +2.0' : '< -2.0'}`,
        description: `Two-sample unequal-variance T-test verifying whether the recent ${fW}D return regime broke away from the prior ${sW}D.`,
        tags: ['welch', 't-stat', 'regime-shift', 'hypothesis-test', 'changepoint', dir],
        evaluate: (sv) => {
          const t = regimeBreakTStat(sv.ret, fW, sW);
          if (t * sign < 2.0) return NO_HIT;
          return hit(48 + Math.abs(t) * 13, t, `t = ${t >= 0 ? '+' : ''}${t.toFixed(2)}`, `Recent ${fW}D regime statistically diverged from prior ${sW}D (Welch t=${t.toFixed(2)}).`);
        },
      });
    }
  }

  // ==================== 3. VOLATILITY_REGIME (48 algos) ====================
  const volPairs: [number, number][] = [[5, 30], [5, 60], [10, 60], [10, 120], [20, 120], [20, 252]];
  for (const [fW, sW] of volPairs) {
    add({
      id: `vol_expand_${fW}_${sW}`,
      name: `Volatility Expansion Shock (${fW}D vs ${sW}D)`,
      family: 'VOLATILITY_REGIME',
      nature: 'regime',
      direction: 'neutral',
      window: sW,
      formula: `σ_${fW} / σ_${sW} > 1.75`,
      description: `Detects sudden GARCH-like realized volatility breakout (${fW}D vol > 1.75× ${sW}D baseline).`,
      tags: ['volatility', 'garch', 'expansion', 'regime', 'breakout'],
      evaluate: (sv) => {
        const vr = volRegimeRatio(sv.ret, fW, sW);
        if (vr < 1.75) return NO_HIT;
        return hit(42 + (vr - 1) * 28, vr, `Vol ${vr.toFixed(2)}×`, `${fW}D realized volatility jumped to ${vr.toFixed(2)}× its ${sW}D baseline.`);
      },
    });
    add({
      id: `vol_compress_${fW}_${sW}`,
      name: `Volatility Coiling / Squeeze (${fW}D vs ${sW}D)`,
      family: 'VOLATILITY_REGIME',
      nature: 'regime',
      direction: 'bullish',
      window: sW,
      formula: `σ_${fW} / σ_${sW} < 0.48`,
      description: `Identifies coiled springs where short-term ${fW}D volatility compressed below 48% of ${sW}D normal — pre-breakout setup.`,
      tags: ['volatility', 'compression', 'squeeze', 'coil', 'vcp', 'pre-breakout'],
      evaluate: (sv) => {
        const vr = volRegimeRatio(sv.ret, fW, sW);
        if (vr <= 0 || vr > 0.48) return NO_HIT;
        return hit(50 + (0.5 - vr) * 110, 1 / Math.max(0.1, vr), `Vol ${vr.toFixed(2)}× (Coiled)`, `${fW}D volatility compressed to ${(vr * 100).toFixed(0)}% of ${sW}D normal — coiled energy.`);
      },
    });
  }

  for (const w of [20, 40, 60, 120]) {
    for (const mode of ['spike', 'calm'] as const) {
      add({
        id: `vol_vov_${mode}_${w}`,
        name: `Volatility-of-Volatility ${mode === 'spike' ? 'Cluster Spike' : 'Calm Regime'} (${w}D)`,
        family: 'VOLATILITY_REGIME',
        nature: 'regime',
        direction: mode === 'spike' ? 'bearish' : 'bullish',
        window: w,
        formula: mode === 'spike' ? `Z(5D rolling vol, ${w}D) > +2.0σ` : `Z(5D rolling vol, ${w}D) < -1.3σ`,
        description: `Tracks second-order volatility instability (vol-of-vol) across ${w} trading sessions.`,
        tags: ['vol-of-vol', 'vov', 'clustering', 'garch', 'regime'],
        evaluate: (sv) => {
          if (sv.ret.length < w + 8) return NO_HIT;
          const vols: number[] = [];
          for (let i = sv.ret.length - w; i <= sv.ret.length; i++) {
            vols.push(stdevArr(sv.ret.slice(i - 5, i)));
          }
          const z = rollingZScore(vols, vols.length);
          if (mode === 'spike' && z < 2.0) return NO_HIT;
          if (mode === 'calm' && z > -1.3) return NO_HIT;
          return hit(45 + Math.abs(z) * 16, z, `VoV Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, `Vol-of-vol regime at ${z.toFixed(2)}σ over ${w}D.`);
        },
      });
    }
  }

  for (const w of [10, 20, 30, 50]) {
    add({
      id: `vol_bb_squeeze_${w}`,
      name: `Bollinger Bandwidth Historical Squeeze (${w}D)`,
      family: 'VOLATILITY_REGIME',
      nature: 'pattern',
      direction: 'neutral',
      window: w,
      formula: `BBWidth(${w}) in bottom 8th percentile of 120D`,
      description: `Bollinger band width compressed to multi-month low — high-probability directional expansion ahead.`,
      tags: ['bollinger', 'squeeze', 'bandwidth', 'volatility', 'breakout'],
      evaluate: (sv) => {
        if (sv.close.length < w + 80) return NO_HIT;
        const bws: number[] = [];
        for (let i = sv.close.length - 80; i <= sv.close.length; i++) {
          const seg = sv.close.slice(i - w, i);
          const m = meanArr(seg);
          const sd = stdevArr(seg, m);
          bws.push(m > 0 ? (4 * sd) / m : 0);
        }
        const cur = bws[bws.length - 1];
        const p08 = quantileArr(bws.slice(0, -1), 0.08);
        if (cur > p08 || p08 <= 0) return NO_HIT;
        return hit(62 + (1 - cur / p08) * 30, 2.2, `BBW ${(cur * 100).toFixed(1)}%`, `${w}D Bollinger bandwidth squeezed into bottom 8% of 80-session history.`);
      },
    });
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `vol_bb_walk_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Bollinger ${dir === 'bullish' ? 'Upper' : 'Lower'} Band-Walk Impulse (${w}D)`,
        family: 'VOLATILITY_REGIME',
        nature: 'pattern',
        direction: dir,
        window: w,
        formula: `Close ${sign > 0 ? '> SMA + 2σ' : '< SMA - 2σ'} (${w}D)`,
        description: `Price pierced the 2σ ${w}-day Bollinger envelope signaling extreme trend impulse or stretch.`,
        tags: ['bollinger', 'band-walk', 'envelope', 'volatility', dir],
        evaluate: (sv) => {
          const z = rollingZScore(sv.close, w);
          if (z * sign < 2.05) return NO_HIT;
          return hit(48 + Math.abs(z) * 14, z, `BB Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, `Price closed ${Math.abs(z).toFixed(2)}σ outside its ${w}D Bollinger mean.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120]) {
    for (const dir of ['bearish', 'bullish'] as const) {
      add({
        id: `vol_semidev_${dir === 'bearish' ? 'panic' : 'asymm'}_${w}`,
        name: `${dir === 'bearish' ? 'Downside' : 'Upside'} Semi-Deviation Asymmetry (${w}D)`,
        family: 'VOLATILITY_REGIME',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: dir === 'bearish' ? `σ_down(${w}) / σ_up(${w}) > 1.65` : `σ_up(${w}) / σ_down(${w}) > 1.65`,
        description: `Measures asymmetric realized volatility where ${dir === 'bearish' ? 'selloffs' : 'rallies'} carry >1.65× the volatility of opposite days.`,
        tags: ['semi-deviation', 'asymmetry', 'sortino', 'volatility', dir],
        evaluate: (sv) => {
          if (sv.ret.length < w) return NO_HIT;
          const sub = sv.ret.slice(-w);
          const up = sub.filter((r) => r > 0);
          const dn = sub.filter((r) => r < 0);
          if (up.length < 4 || dn.length < 4) return NO_HIT;
          const sUp = Math.sqrt(meanArr(up.map((r) => r * r)));
          const sDn = Math.sqrt(meanArr(dn.map((r) => r * r)));
          const ratio = dir === 'bearish' ? sDn / Math.max(1e-6, sUp) : sUp / Math.max(1e-6, sDn);
          if (ratio < 1.65) return NO_HIT;
          return hit(45 + (ratio - 1) * 28, dir === 'bullish' ? ratio : -ratio, `Semi-Vol ${ratio.toFixed(2)}×`, `${dir === 'bearish' ? 'Downside' : 'Upside'} semi-deviation is ${ratio.toFixed(2)}× opposite sessions (${w}D).`);
        },
      });
    }
  }

  for (const nr of [5, 7, 10, 14]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `vol_nr_spring_${nr}_${dir === 'bullish' ? 'up' : 'dn'}`,
        name: `NR${nr} Compression Release (${dir === 'bullish' ? 'Up' : 'Down'})`,
        family: 'VOLATILITY_REGIME',
        nature: 'pattern',
        direction: dir,
        window: nr + 10,
        formula: `Prior ${nr}D range compressed & today |r_t| > 2× prior median`,
        description: `Toby Crabel narrow-range contraction followed by an explosive ${dir} expansion bar today.`,
        tags: ['nr7', 'nr4', 'narrow-range', 'spring', 'expansion', dir],
        evaluate: (sv) => {
          if (sv.ret.length < nr + 10) return NO_HIT;
          const prevAbs = sv.ret.slice(-(nr + 1), -1).map(Math.abs);
          const medPrev = medianArr(prevAbs);
          const today = sv.ret[sv.ret.length - 1];
          if (today * sign <= 0 || medPrev <= 1e-6) return NO_HIT;
          const ratio = Math.abs(today) / medPrev;
          if (ratio < 2.8 || medPrev > 0.014) return NO_HIT;
          return hit(52 + Math.min(40, ratio * 7), sign * ratio, `NR${nr} ${ratio.toFixed(1)}× release`, `Quiet ${nr}D range (med ${(medPrev * 100).toFixed(2)}%) broke ${dir} by ${sv.dayChgPct.toFixed(2)}% (${ratio.toFixed(1)}×).`);
        },
      });
    }
  }

  // ==================== 4. HURST_ENTROPY (44 algos) ====================
  for (const w of [48, 64, 96, 128, 192, 252]) {
    add({
      id: `hurst_trend_${w}`,
      name: `Hurst Persistent Trending Regime (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'bullish',
      window: w,
      formula: `H_RS(${w}D) > 0.63`,
      description: `Rescaled-Range Hurst exponent > 0.63 proves long-memory trend persistence (momentum systems favored).`,
      tags: ['hurst', 'fractal', 'long-memory', 'trending', 'persistence', 'regime'],
      evaluate: (sv) => {
        const h = hurstExponent(sv.ret, w);
        if (h < 0.63) return NO_HIT;
        return hit(48 + (h - 0.55) * 160, (h - 0.5) * 10, `H = ${h.toFixed(3)}`, `Hurst exponent ${h.toFixed(3)} (${w}D) indicates persistent long-memory trend regime.`);
      },
    });
    add({
      id: `hurst_revert_${w}`,
      name: `Hurst Anti-Persistent Mean-Reverting Regime (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'neutral',
      window: w,
      formula: `H_RS(${w}D) < 0.38`,
      description: `Rescaled-Range Hurst exponent < 0.38 signals strong mean-reversion (fade extremes, avoid trend chases).`,
      tags: ['hurst', 'fractal', 'anti-persistent', 'mean-reversion', 'regime'],
      evaluate: (sv) => {
        const h = hurstExponent(sv.ret, w);
        if (h > 0.38) return NO_HIT;
        return hit(48 + (0.45 - h) * 160, (h - 0.5) * 10, `H = ${h.toFixed(3)}`, `Hurst exponent ${h.toFixed(3)} (${w}D) flags statistically anti-persistent mean-reversion.`);
      },
    });
  }

  for (const [fW, sW] of [[48, 192], [64, 252], [48, 128], [64, 192]] as [number, number][]) {
    add({
      id: `hurst_flip_trend_${fW}_${sW}`,
      name: `Hurst Regime Flip → Trending (${fW}D vs ${sW}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'bullish',
      window: sW,
      formula: `H(${fW}) - H(${sW}) > +0.12 & H(${fW}) > 0.58`,
      description: `Detects stocks transitioning FROM random/mean-reverting INTO persistent directional trend.`,
      tags: ['hurst', 'regime-flip', 'transition', 'breakout', 'non-static'],
      evaluate: (sv) => {
        const hf = hurstExponent(sv.ret, fW);
        const hs = hurstExponent(sv.ret, sW);
        const d = hf - hs;
        if (d < 0.12 || hf < 0.58) return NO_HIT;
        return hit(55 + d * 180, d * 15, `ΔH +${d.toFixed(2)} (${hf.toFixed(2)})`, `Hurst flipped +${d.toFixed(2)} from ${hs.toFixed(2)} (${sW}D) to ${hf.toFixed(2)} (${fW}D) — trend birth.`);
      },
    });
    add({
      id: `hurst_flip_revert_${fW}_${sW}`,
      name: `Hurst Regime Flip → Mean-Reverting (${fW}D vs ${sW}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'neutral',
      window: sW,
      formula: `H(${fW}) - H(${sW}) < -0.12 & H(${fW}) < 0.44`,
      description: `Detects trend exhaustion where Hurst memory collapses from trending to choppy/mean-reverting.`,
      tags: ['hurst', 'regime-flip', 'exhaustion', 'mean-reversion', 'non-static'],
      evaluate: (sv) => {
        const hf = hurstExponent(sv.ret, fW);
        const hs = hurstExponent(sv.ret, sW);
        const d = hf - hs;
        if (d > -0.12 || hf > 0.44) return NO_HIT;
        return hit(55 + Math.abs(d) * 180, d * 15, `ΔH ${d.toFixed(2)} (${hf.toFixed(2)})`, `Hurst dropped ${d.toFixed(2)} to ${hf.toFixed(2)} (${fW}D) — trend fading to mean-reversion.`);
      },
    });
  }

  for (const w of [20, 30, 45, 60, 90, 120]) {
    add({
      id: `entropy_low_${w}`,
      name: `Low Permutation Entropy Orderly Flow (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'bullish',
      window: w,
      formula: `PE_3(${w}D) < 0.78`,
      description: `Bandt-Pompe permutation entropy fell below 0.78 — abnormally structured/institutional order flow rather than noise.`,
      tags: ['entropy', 'permutation-entropy', 'information-theory', 'order-flow', 'structured'],
      evaluate: (sv) => {
        const pe = permutationEntropy(sv.close, w);
        if (pe > 0.78) return NO_HIT;
        return hit(52 + (0.85 - pe) * 160, (0.95 - pe) * 8, `Entropy ${pe.toFixed(3)}`, `Low permutation entropy (${pe.toFixed(3)} over ${w}D) flags structured non-random trend flow.`);
      },
    });
    add({
      id: `entropy_chaos_${w}`,
      name: `Maximum Entropy / Pure Noise Regime (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'neutral',
      window: w,
      formula: `PE_3(${w}D) > 0.992`,
      description: `Near-maximum permutation entropy (>0.992) warns trend signals are indistinguishable from white noise.`,
      tags: ['entropy', 'noise', 'chaos', 'filter', 'information-theory'],
      evaluate: (sv) => {
        const pe = permutationEntropy(sv.close, w);
        if (pe < 0.992) return NO_HIT;
        return hit(45 + (pe - 0.99) * 3000, -1.8, `Entropy ${pe.toFixed(4)}`, `Near-maximal entropy (${pe.toFixed(4)} over ${w}D) — chaotic/unpredictable tape.`);
      },
    });
  }

  for (const w of [10, 20, 40, 60]) {
    add({
      id: `kaufman_er_high_${w}`,
      name: `Kaufman High-Efficiency Clean Trend (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'bullish',
      window: w,
      formula: `ER(${w}D) = |ΔP| / Σ|Δp_i| > 0.58`,
      description: `Price travelled in a remarkably straight institutional line with minimal noise over ${w} sessions.`,
      tags: ['kaufman', 'efficiency-ratio', 'clean-trend', 'fractal', 'regime'],
      evaluate: (sv) => {
        const er = efficiencyRatio(sv.close, w);
        if (er < 0.58) return NO_HIT;
        const up = sv.close[sv.close.length - 1] >= sv.close[sv.close.length - 1 - w];
        return hit(48 + er * 45, up ? er * 4 : -er * 4, `ER ${(er * 100).toFixed(0)}%`, `${w}D Kaufman Efficiency Ratio ${(er * 100).toFixed(0)}% (${up ? 'clean uptrend' : 'clean downtrend'}).`);
      },
    });
    add({
      id: `kaufman_er_chop_${w}`,
      name: `Kaufman Extreme Choppiness / Consolidation (${w}D)`,
      family: 'HURST_ENTROPY',
      nature: 'regime',
      direction: 'neutral',
      window: w,
      formula: `ER(${w}D) < 0.06`,
      description: `Near-zero net displacement despite active daily bars — tight accumulation/distribution box.`,
      tags: ['kaufman', 'chop', 'consolidation', 'range-bound', 'coiling'],
      evaluate: (sv) => {
        const er = efficiencyRatio(sv.close, w);
        if (er > 0.06) return NO_HIT;
        return hit(46 + (0.08 - er) * 400, 1.5, `ER ${(er * 100).toFixed(1)}% (Box)`, `${w}D Efficiency Ratio at ${(er * 100).toFixed(1)}% — tight sideways range.`);
      },
    });
  }

  for (const q of [2, 5]) {
    for (const w of [60, 120]) {
      add({
        id: `lomackinlay_vr_q${q}_${w}`,
        name: `Lo-MacKinlay Variance Ratio Anomaly (q=${q}, ${w}D)`,
        family: 'HURST_ENTROPY',
        nature: 'statistical',
        direction: 'neutral',
        window: w,
        formula: `|VR(${q}, ${w}D) - 1| > 0.35`,
        description: `Tests random-walk hypothesis: VR > 1.35 signals positive serial momentum; VR < 0.65 signals mean-reversion.`,
        tags: ['variance-ratio', 'lo-mackinlay', 'random-walk', 'autocorrelation', 'statistical'],
        evaluate: (sv) => {
          const vr = varianceRatio(sv.logRet, w, q);
          const dev = Math.abs(vr - 1);
          if (dev < 0.35) return NO_HIT;
          return hit(45 + dev * 65, (vr - 1) * 4, `VR(${q}) = ${vr.toFixed(2)}`, `Lo-MacKinlay VR(${q})=${vr.toFixed(2)} (${w}D) rejects random walk (${vr > 1 ? 'serial momentum' : 'mean-reversion'}).`);
        },
      });
    }
  }

  // ==================== 5. MICROSTRUCTURE (52 algos) ====================
  for (const w of [20, 40, 60, 120]) {
    add({
      id: `micro_amihud_shock_${w}`,
      name: `Amihud Illiquidity Vacuum Shock (${w}D)`,
      family: 'MICROSTRUCTURE',
      nature: 'microstructure',
      direction: 'neutral',
      window: w,
      formula: `(|r_t|/ValCr_t) / med_${w} > 3.5×`,
      description: `Price moved violently on thin rupee liquidity (Amihud illiquidity > 3.5× ${w}D median) — order-book air pocket.`,
      tags: ['amihud', 'illiquidity', 'microstructure', 'air-pocket', 'order-book'],
      evaluate: (sv) => {
        if (sv.lastValCr < 1) return NO_HIT;
        const sh = amihudShock(sv.ret, sv.valCr, w);
        if (sh < 3.5) return NO_HIT;
        return hit(48 + Math.min(45, sh * 6), sh, `Amihud ${sh.toFixed(1)}×`, `Price impact per ₹Cr spiked ${sh.toFixed(1)}× above ${w}D median — thin order book.`);
      },
    });
    add({
      id: `micro_amihud_absorb_${w}`,
      name: `Amihud Heavy Liquidity Absorption (${w}D)`,
      family: 'MICROSTRUCTURE',
      nature: 'microstructure',
      direction: 'bullish',
      window: w,
      formula: `(|r_t|/ValCr_t) / med_${w} < 0.22 & RVOL > 1.5`,
      description: `Massive rupee turnover barely moved price — classic institutional iceberg accumulation/absorption!`,
      tags: ['amihud', 'absorption', 'iceberg', 'stealth', 'institutional', 'microstructure'],
      evaluate: (sv) => {
        if (sv.lastValCr < 5 || sv.vol.length < w) return NO_HIT;
        const sh = amihudShock(sv.ret, sv.valCr, w);
        const avgV = meanArr(sv.vol.slice(-w, -1));
        const rvol = avgV > 0 ? sv.vol[sv.vol.length - 1] / avgV : 0;
        if (sh > 0.22 || rvol < 1.5) return NO_HIT;
        return hit(58 + rvol * 10, rvol, `Absorb ${rvol.toFixed(1)}× vol / ${sv.dayChgPct.toFixed(1)}%`, `${rvol.toFixed(1)}× volume absorbed with Amihud impact ${sh.toFixed(2)}× — stealth institutional wall.`);
      },
    });
  }

  for (const w of [10, 20, 40, 60, 120]) {
    add({
      id: `micro_rvol_spike_${w}`,
      name: `Relative Volume (RVOL) Explosion (${w}D)`,
      family: 'MICROSTRUCTURE',
      nature: 'microstructure',
      direction: 'neutral',
      window: w,
      formula: `Vol_t / SMA(Vol, ${w}) > 2.8×`,
      description: `Abnormal institutional participation surge exceeding 2.8× ${w}-day average volume.`,
      tags: ['rvol', 'volume-spike', 'participation', 'microstructure', `${w}d`],
      evaluate: (sv) => {
        if (sv.vol.length < w + 2) return NO_HIT;
        const avg = meanArr(sv.vol.slice(-w, -1));
        const rvol = avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 0;
        if (rvol < 2.8) return NO_HIT;
        return hit(48 + Math.min(48, (rvol - 2) * 14), sv.dayChgPct >= 0 ? rvol : -rvol, `RVOL ${rvol.toFixed(1)}×`, `Today's volume hit ${rvol.toFixed(1)}× ${w}D average (${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(1)}% move).`);
      },
    });
    add({
      id: `micro_rvol_dryup_${w}`,
      name: `Volume Dry-Up / Seller Exhaustion (${w}D)`,
      family: 'MICROSTRUCTURE',
      nature: 'microstructure',
      direction: 'bullish',
      window: w,
      formula: `Vol_t / SMA(Vol, ${w}) < 0.30 & Price > 50-DMA`,
      description: `Volume evaporated below 30% of ${w}D norm inside an uptrend — classic VCP supply exhaustion.`,
      tags: ['volume-dryup', 'vcp', 'exhaustion', 'supply', 'microstructure'],
      evaluate: (sv) => {
        if (sv.vol.length < Math.max(55, w + 2)) return NO_HIT;
        const avg = meanArr(sv.vol.slice(-w, -1));
        const rvol = avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 1;
        if (rvol > 0.3 || rvol <= 0 || sv.lastClose < smaLast(sv.close, 50)) return NO_HIT;
        return hit(52 + (0.35 - rvol) * 120, 1.8, `RVOL ${rvol.toFixed(2)}× (Dry)`, `Supply dried up to ${(rvol * 100).toFixed(0)}% of ${w}D average volume above 50-DMA.`);
      },
    });
  }

  for (const w of [20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `micro_stealth_${dir === 'bullish' ? 'accum' : 'dist'}_${w}`,
        name: `Stealth ${dir === 'bullish' ? 'Accumulation' : 'Distribution'} Divergence (${w}D)`,
        family: 'MICROSTRUCTURE',
        nature: 'microstructure',
        direction: dir,
        window: w,
        formula: `Vol Z(${w}D) > +1.8σ & |r_t| < 1.3% (${dir === 'bullish' ? 'r>=0' : 'r<0'})`,
        description: `High abnormal volume paired with tiny price displacement — institutional ${dir === 'bullish' ? 'stealth buying' : 'quiet distribution'}.`,
        tags: ['stealth', 'accumulation', 'distribution', 'volume-price-divergence', 'institutional', dir],
        evaluate: (sv) => {
          const vz = rollingZScore(sv.vol, w);
          if (vz < 1.8 || Math.abs(sv.dayChgPct) > 1.3) return NO_HIT;
          if (dir === 'bullish' && sv.dayChgPct < -0.1) return NO_HIT;
          if (dir === 'bearish' && sv.dayChgPct >= 0) return NO_HIT;
          return hit(55 + vz * 10, dir === 'bullish' ? vz : -vz, `Vol +${vz.toFixed(1)}σ · ${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(2)}%`, `Stealth ${dir === 'bullish' ? 'accumulation' : 'distribution'}: +${vz.toFixed(1)}σ volume with only ${sv.dayChgPct.toFixed(2)}% price move.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `micro_climax_${dir === 'bullish' ? 'buy' : 'sell'}_${w}`,
        name: `Volume Climax ${dir === 'bullish' ? 'Buying Thrust' : 'Selling Capitulation'} (${w}D)`,
        family: 'MICROSTRUCTURE',
        nature: 'microstructure',
        direction: dir,
        window: w,
        formula: `Vol Z(${w}) > +2.5σ & Return Z(${w}) ${sign > 0 ? '> +2.0σ' : '< -2.0σ'}`,
        description: `Simultaneous extreme volume + extreme return shock signaling institutional thrust or capitulation.`,
        tags: ['climax', 'capitulation', 'volume-thrust', 'microstructure', dir],
        evaluate: (sv) => {
          const vz = rollingZScore(sv.vol, w);
          const rz = rollingZScore(sv.ret, w);
          if (vz < 2.5 || rz * sign < 2.0) return NO_HIT;
          return hit(58 + (vz + Math.abs(rz)) * 6, rz, `Vol +${vz.toFixed(1)}σ · Ret ${rz >= 0 ? '+' : ''}${rz.toFixed(1)}σ`, `Joint climax: +${vz.toFixed(1)}σ volume + ${rz.toFixed(1)}σ return (${w}D).`);
        },
      });
    }
  }

  for (const w of [10, 20, 60, 120]) {
    for (const mode of ['surge', 'collapse'] as const) {
      add({
        id: `micro_turnover_${mode}_${w}`,
        name: `Rupee Turnover ${mode === 'surge' ? 'Surge' : 'Collapse'} Z-Score (${w}D)`,
        family: 'MICROSTRUCTURE',
        nature: 'microstructure',
        direction: mode === 'surge' ? 'bullish' : 'neutral',
        window: w,
        formula: mode === 'surge' ? `Z(ValCr, ${w}D) > +2.2σ` : `Z(ValCr, ${w}D) < -1.4σ`,
        description: `Measures abnormal rupee value traded (₹ Cr) vs ${w}-day norm to spot institutional capital rotation.`,
        tags: ['turnover', 'rupee-flow', 'capital-rotation', 'liquidity', mode],
        evaluate: (sv) => {
          const tz = rollingZScore(sv.valCr, w);
          if (mode === 'surge' && (tz < 2.2 || sv.lastValCr < 20)) return NO_HIT;
          if (mode === 'collapse' && tz > -1.4) return NO_HIT;
          return hit(45 + Math.abs(tz) * 12, tz, `₹${sv.lastValCr.toFixed(0)}Cr (${tz >= 0 ? '+' : ''}${tz.toFixed(1)}σ)`, `Turnover ₹${sv.lastValCr.toFixed(1)} Cr is ${tz >= 0 ? '+' : ''}${tz.toFixed(1)}σ vs ${w}D average.`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 60, 90]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `micro_obv_div_${dir === 'bullish' ? 'bull' : 'bear'}_${w}`,
        name: `OBV vs Price ${dir === 'bullish' ? 'Bullish' : 'Bearish'} Divergence (${w}D)`,
        family: 'MICROSTRUCTURE',
        nature: 'microstructure',
        direction: dir,
        window: w,
        formula: dir === 'bullish' ? `Price ${w}D < -2% while OBV rising` : `Price ${w}D > +3% while OBV falling`,
        description: `On-Balance Volume disagrees with price direction over ${w} sessions — smart-money divergence.`,
        tags: ['obv', 'divergence', 'smart-money', 'volume', 'microstructure', dir],
        evaluate: (sv) => {
          if (sv.close.length < w + 5) return NO_HIT;
          const pChg = (sv.close[sv.close.length - 1] / sv.close[sv.close.length - 1 - w] - 1) * 100;
          let obvDelta = 0;
          let totVol = 0;
          for (let i = sv.close.length - w; i < sv.close.length; i++) {
            const v = sv.vol[i] || 0;
            totVol += v;
            if (sv.close[i] > sv.close[i - 1]) obvDelta += v;
            else if (sv.close[i] < sv.close[i - 1]) obvDelta -= v;
          }
          const obvNorm = totVol > 0 ? obvDelta / totVol : 0;
          if (dir === 'bullish' && (pChg > -2 || obvNorm < 0.18)) return NO_HIT;
          if (dir === 'bearish' && (pChg < 3 || obvNorm > -0.18)) return NO_HIT;
          return hit(52 + Math.abs(obvNorm) * 80, sign * Math.abs(obvNorm) * 6, `Price ${pChg >= 0 ? '+' : ''}${pChg.toFixed(1)}% · OBV ${obvNorm >= 0 ? '+' : ''}${(obvNorm * 100).toFixed(0)}%`, `${w}D ${dir} OBV divergence: price ${pChg.toFixed(1)}% while net volume flow is ${(obvNorm * 100).toFixed(0)}%.`);
        },
      });
    }
  }

  // ==================== 6. TODAY_MARKET (44 algos) ====================
  for (const dMin of [55, 65, 75]) {
    for (const rvolMin of [1.0, 1.5, 2.2]) {
      for (const dir of ['bullish', 'bearish'] as const) {
        add({
          id: `today_deliv_${dir === 'bullish' ? 'accum' : 'dist'}_d${dMin}_v${Math.round(rvolMin * 10)}`,
          name: `Today NSE Delivery ${dir === 'bullish' ? 'Accumulation' : 'Distribution'} (≥${dMin}%, RVOL≥${rvolMin}×)`,
          family: 'TODAY_MARKET',
          nature: 'microstructure',
          direction: dir,
          window: 20,
          formula: `Deliv% ≥ ${dMin}% & RVOL(20D) ≥ ${rvolMin}× & DayChg ${dir === 'bullish' ? '> 0%' : '< 0%'}`,
          description: `Live NSE EOD delivery conviction ≥${dMin}% backed by ${rvolMin}× volume on ${dir === 'bullish' ? 'green' : 'red'} close.`,
          tags: ['today', 'delivery', 'nse-delivery', 'accumulation', 'distribution', 'institutional', dir],
          evaluate: (sv) => {
            if (!sv.delivPct || sv.delivPct < dMin || sv.vol.length < 22) return NO_HIT;
            if (dir === 'bullish' && sv.dayChgPct <= 0) return NO_HIT;
            if (dir === 'bearish' && sv.dayChgPct >= 0) return NO_HIT;
            const avg = meanArr(sv.vol.slice(-21, -1));
            const rvol = avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 0;
            if (rvol < rvolMin) return NO_HIT;
            return hit(50 + (sv.delivPct - 50) * 0.9 + rvol * 8, dir === 'bullish' ? rvol : -rvol, `Deliv ${sv.delivPct.toFixed(1)}% · ${rvol.toFixed(1)}× vol`, `Today's settled delivery ${sv.delivPct.toFixed(1)}% on ${rvol.toFixed(1)}× vol (${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(2)}%).`);
          },
        });
      }
    }
  }

  for (const rvolMin of [1.2, 1.6, 2.2]) {
    for (const dMin of [55, 65]) {
      add({
        id: `today_stealth_deliv_d${dMin}_v${Math.round(rvolMin * 10)}`,
        name: `Today Quiet Delivery Stealth Buying (Deliv≥${dMin}%, |Move|<1.5%, RVOL≥${rvolMin}×)`,
        family: 'TODAY_MARKET',
        nature: 'microstructure',
        direction: 'bullish',
        window: 20,
        formula: `Deliv% ≥ ${dMin}% & |DayChg| < 1.5% & RVOL ≥ ${rvolMin}×`,
        description: `Heavy institutional delivery today while price stayed quiet (<1.5% move) — textbook stealth accumulation.`,
        tags: ['today', 'stealth', 'delivery', 'quiet-accumulation', 'institutional'],
        evaluate: (sv) => {
          if (!sv.delivPct || sv.delivPct < dMin || Math.abs(sv.dayChgPct) >= 1.5 || sv.vol.length < 22) return NO_HIT;
          const avg = meanArr(sv.vol.slice(-21, -1));
          const rvol = avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 0;
          if (rvol < rvolMin) return NO_HIT;
          return hit(60 + (sv.delivPct - 50) * 0.8 + rvol * 9, rvol + 1, `Stealth ${sv.delivPct.toFixed(0)}% deliv · ${rvol.toFixed(1)}×`, `Stealth institutional delivery (${sv.delivPct.toFixed(1)}%, ${rvol.toFixed(1)}× vol) with only ${sv.dayChgPct.toFixed(2)}% price change.`);
        },
      });
    }
  }

  for (const dMax of [25, 30, 35]) {
    for (const rvolMin of [1.4, 2.2]) {
      for (const dir of ['bullish', 'bearish'] as const) {
        add({
          id: `today_churn_d${dMax}_v${Math.round(rvolMin * 10)}_${dir === 'bullish' ? 'up' : 'dn'}`,
          name: `Today Speculative Intraday Churn (Deliv≤${dMax}%, RVOL≥${rvolMin}×, ${dir === 'bullish' ? 'Up' : 'Down'})`,
          family: 'TODAY_MARKET',
          nature: 'microstructure',
          direction: dir,
          window: 20,
          formula: `Deliv% ≤ ${dMax}% & RVOL ≥ ${rvolMin}× & ${dir === 'bullish' ? 'Green' : 'Red'}`,
          description: `High-volume intraday trading with tiny settled delivery (≤${dMax}%) — day-trader / algo churn warning.`,
          tags: ['today', 'churn', 'intraday', 'low-delivery', 'speculative', dir],
          evaluate: (sv) => {
            if (!sv.delivPct || sv.delivPct <= 0 || sv.delivPct > dMax || sv.vol.length < 22) return NO_HIT;
            if (dir === 'bullish' && sv.dayChgPct <= 0) return NO_HIT;
            if (dir === 'bearish' && sv.dayChgPct >= 0) return NO_HIT;
            const avg = meanArr(sv.vol.slice(-21, -1));
            const rvol = avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 0;
            if (rvol < rvolMin) return NO_HIT;
            return hit(50 + (40 - sv.delivPct) + rvol * 7, dir === 'bullish' ? rvol : -rvol, `Deliv ${sv.delivPct.toFixed(1)}% · ${rvol.toFixed(1)}× churn`, `Heavy intraday churn: only ${sv.delivPct.toFixed(1)}% settled delivery on ${rvol.toFixed(1)}× volume.`);
          },
        });
      }
    }
  }

  for (const thresh of [3, 5, 7, 10]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `today_move_${dir === 'bullish' ? 'up' : 'dn'}_${thresh}pct`,
        name: `Today Live Price Shock (${dir === 'bullish' ? '+' : '-'}${thresh}%+)`,
        family: 'TODAY_MARKET',
        nature: 'statistical',
        direction: dir,
        window: 20,
        formula: `Today Chg ${sign > 0 ? `≥ +${thresh}%` : `≤ -${thresh}%`}`,
        description: `Real-time EOD session mover exceeding ${sign > 0 ? '+' : '-'}${thresh}% on today's NSE/BSE close.`,
        tags: ['today', 'mover', 'shock', 'big-move', 'live', dir],
        evaluate: (sv) => {
          if (sv.dayChgPct * sign < thresh) return NO_HIT;
          return hit(45 + Math.abs(sv.dayChgPct) * 5, sv.dayChgPct / 2, `${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(2)}% today`, `Closed ${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(2)}% today on ₹${sv.lastValCr.toFixed(0)} Cr turnover.`);
        },
      });
    }
  }

  // ==================== 7. CROSS_ASSET_ALPHA (48 algos) ====================
  for (const w of [20, 40, 60, 90, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `capm_resid_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `CAPM Idiosyncratic Alpha Residual ${dir === 'bullish' ? 'Spike' : 'Drop'} (${w}D vs Nifty 50)`,
        family: 'CROSS_ASSET_ALPHA',
        nature: 'cross_asset',
        direction: dir,
        window: w,
        formula: `Z(ε_t = r_i - α - β·r_Nifty, ${w}D) ${sign > 0 ? '> +2.0σ' : '< -2.0σ'}`,
        description: `Strips out Nifty 50 market beta to isolate pure company-specific ${dir} anomaly shocks.`,
        tags: ['capm', 'idiosyncratic', 'residual', 'alpha', 'market-neutral', 'nifty', dir],
        evaluate: (sv, ctx) => {
          const st = capmResidualStats(sv.ret, ctx.benchRet, w);
          if (st.residZ * sign < 2.0) return NO_HIT;
          return hit(52 + Math.abs(st.residZ) * 13, st.residZ, `ε = ${st.residZ >= 0 ? '+' : ''}${st.residZ.toFixed(2)}σ (β=${st.beta.toFixed(2)})`, `Pure market-neutral residual ${st.residZ >= 0 ? '+' : ''}${st.residZ.toFixed(2)}σ after stripping Nifty 50 beta (${st.beta.toFixed(2)}).`);
        },
      });
    }
  }

  for (const w of [30, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `capm_alpha_${dir === 'bullish' ? 'top' : 'bot'}_${w}`,
        name: `Rolling Annualized Jensen Alpha ${dir === 'bullish' ? 'Leader' : 'Laggard'} (${w}D)`,
        family: 'CROSS_ASSET_ALPHA',
        nature: 'cross_asset',
        direction: dir,
        window: w,
        formula: `α_ann(${w}D vs Nifty 50) ${sign > 0 ? '> +35%/yr' : '< -35%/yr'}`,
        description: `Sustained risk-adjusted Jensen alpha generation/decay relative to Nifty 50 over ${w} sessions.`,
        tags: ['jensen-alpha', 'capm', 'outperformer', 'factor', dir],
        evaluate: (sv, ctx) => {
          const st = capmResidualStats(sv.ret, ctx.benchRet, w);
          if (st.alphaAnn * sign < 35) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(st.alphaAnn) * 0.5), st.alphaAnn / 20, `α ${st.alphaAnn >= 0 ? '+' : ''}${st.alphaAnn.toFixed(0)}%/yr`, `${w}D annualized Jensen alpha ${st.alphaAnn >= 0 ? '+' : ''}${st.alphaAnn.toFixed(1)}%/yr (β=${st.beta.toFixed(2)}).`);
        },
      });
    }
  }

  for (const w of [30, 60, 120, 252]) {
    for (const mode of ['high', 'low'] as const) {
      add({
        id: `capm_beta_${mode}_${w}`,
        name: `Rolling Market Beta ${mode === 'high' ? 'High-Beta Surge' : 'Defensive Low-Beta'} (${w}D)`,
        family: 'CROSS_ASSET_ALPHA',
        nature: 'cross_asset',
        direction: mode === 'high' ? 'neutral' : 'bullish',
        window: w,
        formula: mode === 'high' ? `β(${w}D vs Nifty) > 1.55` : `β(${w}D vs Nifty) < 0.35`,
        description: `Identifies extreme market sensitivity (β>1.55) or defensive non-correlated havens (β<0.35).`,
        tags: ['beta', 'capm', 'defensive', 'low-beta', 'high-beta'],
        evaluate: (sv, ctx) => {
          const st = capmResidualStats(sv.ret, ctx.benchRet, w);
          if (mode === 'high' && st.beta < 1.55) return NO_HIT;
          if (mode === 'low' && st.beta > 0.35) return NO_HIT;
          return hit(45 + Math.abs(st.beta - 1) * 40, st.beta, `β = ${st.beta.toFixed(2)}`, `${w}D rolling beta vs Nifty 50 at ${st.beta.toFixed(2)} (r=${st.corr.toFixed(2)}).`);
        },
      });
    }
  }

  for (const [fW, sW] of [[15, 90], [20, 120], [30, 180], [40, 252]] as [number, number][]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `corr_decouple_${dir === 'bullish' ? 'up' : 'dn'}_${fW}_${sW}`,
        name: `Nifty 50 Correlation Breakdown & ${dir === 'bullish' ? 'Bullish' : 'Bearish'} Decoupling (${fW}D vs ${sW}D)`,
        family: 'CROSS_ASSET_ALPHA',
        nature: 'cross_asset',
        direction: dir,
        window: sW,
        formula: `Corr_${fW} - Corr_${sW} < -0.35 & ${fW}D Return ${dir === 'bullish' ? '> +3%' : '< -3%'}`,
        description: `Stock broke its normal correlation to Nifty 50 and moved independently — classic idiosyncratic catalyst!`,
        tags: ['decoupling', 'correlation-breakdown', 'catalyst', 'nifty', 'non-static', dir],
        evaluate: (sv, ctx) => {
          const f = capmResidualStats(sv.ret, ctx.benchRet, fW);
          const s = capmResidualStats(sv.ret, ctx.benchRet, sW);
          const dc = f.corr - s.corr;
          if (dc > -0.35 || sv.close.length <= fW) return NO_HIT;
          const rF = (sv.close[sv.close.length - 1] / sv.close[sv.close.length - 1 - fW] - 1) * 100;
          if (dir === 'bullish' && rF < 3) return NO_HIT;
          if (dir === 'bearish' && rF > -3) return NO_HIT;
          return hit(58 + Math.abs(dc) * 60, dir === 'bullish' ? Math.abs(dc) * 5 : -Math.abs(dc) * 5, `Δr ${dc.toFixed(2)} · ${rF >= 0 ? '+' : ''}${rF.toFixed(1)}%`, `Nifty correlation dropped from ${s.corr.toFixed(2)} to ${f.corr.toFixed(2)} while stock moved ${rF.toFixed(1)}%.`);
        },
      });
    }
  }

  for (const w of [5, 10, 20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      const spreadMin = w <= 10 ? 6 : w <= 40 ? 12 : 22;
      add({
        id: `rs_nifty_${dir === 'bullish' ? 'lead' : 'lag'}_${w}`,
        name: `Relative Strength ${dir === 'bullish' ? 'Outperformance' : 'Underperformance'} vs Nifty (${w}D)`,
        family: 'CROSS_ASSET_ALPHA',
        nature: 'cross_asset',
        direction: dir,
        window: w,
        formula: `R_stock(${w}D) - R_Nifty(${w}D) ${sign > 0 ? `> +${spreadMin}%` : `< -${spreadMin}%`}`,
        description: `Strong relative strength spread vs Nifty 50 benchmark over ${w} sessions.`,
        tags: ['relative-strength', 'rs', 'benchmark', 'nifty', 'leadership', dir],
        evaluate: (sv, ctx) => {
          if (sv.ret.length < w || ctx.benchRet.length < w) return NO_HIT;
          const sRet = sv.ret.slice(-w).reduce((a, r) => a * (1 + r), 1) - 1;
          const bRet = ctx.benchRet.slice(-w).reduce((a, r) => a * (1 + r), 1) - 1;
          const sp = (sRet - bRet) * 100;
          if (sp * sign < spreadMin) return NO_HIT;
          return hit(45 + Math.min(50, Math.abs(sp) * 1.4), sp / 5, `RS ${sp >= 0 ? '+' : ''}${sp.toFixed(1)}%`, `${w}D spread vs Nifty 50 is ${sp >= 0 ? '+' : ''}${sp.toFixed(1)}% (${(sRet * 100).toFixed(1)}% vs ${(bRet * 100).toFixed(1)}%).`);
        },
      });
    }
  }

  // ==================== 8. MOMENTUM_BREAKOUT (48 algos) ====================
  for (const w of [10, 20, 40, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `mom_tsmom_${dir === 'bullish' ? 'long' : 'short'}_${w}`,
        name: `Risk-Adjusted Time-Series Momentum TSMOM (${dir === 'bullish' ? 'Long' : 'Short'}, ${w}D)`,
        family: 'MOMENTUM_BREAKOUT',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `Sharpe_TSMOM(${w}D) = R_${w} / (σ_${w}·√${w}) ${sign > 0 ? '> +1.5' : '< -1.5'}`,
        description: `Moskowitz-Ooi-Pedersen volatility-scaled time-series momentum score over ${w} sessions.`,
        tags: ['tsmom', 'momentum', 'sharpe', 'risk-adjusted', 'trend-following', dir],
        evaluate: (sv) => {
          if (sv.close.length <= w || sv.ret.length < w) return NO_HIT;
          const r = sv.close[sv.close.length - 1] / sv.close[sv.close.length - 1 - w] - 1;
          const sd = stdevArr(sv.ret.slice(-w)) * Math.sqrt(w);
          const score = sd > 1e-6 ? r / sd : 0;
          if (score * sign < 1.5) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(score) * 16), score, `TSMOM ${score >= 0 ? '+' : ''}${score.toFixed(2)}`, `${w}D vol-scaled momentum ${score.toFixed(2)} (${(r * 100).toFixed(1)}% return).`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 55, 120, 252]) {
    add({
      id: `mom_donchian_up_${w}`,
      name: `Donchian ${w}-Day Channel Breakout (New High)`,
      family: 'MOMENTUM_BREAKOUT',
      nature: 'pattern',
      direction: 'bullish',
      window: w,
      formula: `Close_t ≥ max(Close_{t-${w}..t-1})`,
      description: `Turtle-trading Donchian ${w}-session high breakout.`,
      tags: ['donchian', 'breakout', 'turtle', 'channel', 'new-high', 'bullish'],
      evaluate: (sv) => {
        if (sv.close.length <= w) return NO_HIT;
        const hi = Math.max(...sv.close.slice(-(w + 1), -1));
        if (sv.lastClose < hi) return NO_HIT;
        const pctAbove = (sv.lastClose / hi - 1) * 100;
        return hit(54 + Math.min(40, Math.log2(w) * 5 + pctAbove * 4), 2.2 + pctAbove / 2, `${w}D High (+${pctAbove.toFixed(1)}%)`, `Broke above ${w}-day Donchian ceiling ₹${hi.toFixed(1)}.`);
      },
    });
    add({
      id: `mom_donchian_dn_${w}`,
      name: `Donchian ${w}-Day Channel Breakdown (New Low)`,
      family: 'MOMENTUM_BREAKOUT',
      nature: 'pattern',
      direction: 'bearish',
      window: w,
      formula: `Close_t ≤ min(Close_{t-${w}..t-1})`,
      description: `Turtle-trading Donchian ${w}-session floor breakdown.`,
      tags: ['donchian', 'breakdown', 'turtle', 'channel', 'new-low', 'bearish'],
      evaluate: (sv) => {
        if (sv.close.length <= w) return NO_HIT;
        const lo = Math.min(...sv.close.slice(-(w + 1), -1));
        if (sv.lastClose > lo) return NO_HIT;
        const pctBelow = (sv.lastClose / lo - 1) * 100;
        return hit(54 + Math.min(40, Math.log2(w) * 5 + Math.abs(pctBelow) * 4), -2.2 + pctBelow / 2, `${w}D Low (${pctBelow.toFixed(1)}%)`, `Broke below ${w}-day Donchian floor ₹${lo.toFixed(1)}.`);
      },
    });
  }

  for (const [f, s] of [[5, 20], [10, 50], [20, 50], [20, 100], [50, 200], [10, 200]] as [number, number][]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `mom_cross_${dir === 'bullish' ? 'gold' : 'death'}_${f}_${s}`,
        name: `EMA ${f}/${s} Fresh ${dir === 'bullish' ? 'Golden Cross' : 'Death Cross'}`,
        family: 'MOMENTUM_BREAKOUT',
        nature: 'pattern',
        direction: dir,
        window: s,
        formula: `EMA(${f}) crossed ${dir === 'bullish' ? 'above' : 'below'} EMA(${s}) in last 3 sessions`,
        description: `Fresh moving-average trend crossover (${f}/${s}) triggering within the past 3 sessions.`,
        tags: ['ema', 'crossover', 'golden-cross', 'death-cross', 'trend', dir],
        evaluate: (sv) => {
          if (sv.close.length < s + 5) return NO_HIT;
          const curF = emaLast(sv.close, f);
          const curS = emaLast(sv.close, s);
          const prevF = emaLast(sv.close.slice(0, -3), f);
          const prevS = emaLast(sv.close.slice(0, -3), s);
          const crossed = dir === 'bullish' ? prevF <= prevS && curF > curS : prevF >= prevS && curF < curS;
          if (!crossed) return NO_HIT;
          const gap = ((curF / curS) - 1) * 100;
          return hit(64 + Math.min(30, Math.abs(gap) * 10), dir === 'bullish' ? 2.4 : -2.4, `EMA ${f}/${s} (${gap >= 0 ? '+' : ''}${gap.toFixed(2)}%)`, `Fresh ${dir} EMA(${f}/${s}) crossover within last 3 sessions.`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `mom_accel_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Momentum Second-Derivative Acceleration (${dir === 'bullish' ? 'Up' : 'Down'}, ${w}D)`,
        family: 'MOMENTUM_BREAKOUT',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `R_recent(${Math.max(3, Math.floor(w / 4))}D) accelerating vs R_${w}D pace`,
        description: `Detects second-derivative trend acceleration where recent velocity surges beyond ${w}D trend slope.`,
        tags: ['acceleration', 'velocity', 'second-derivative', 'momentum', dir],
        evaluate: (sv) => {
          const fast = Math.max(3, Math.floor(w / 4));
          if (sv.close.length <= w) return NO_HIT;
          const rFast = (sv.close[sv.close.length - 1] / sv.close[sv.close.length - 1 - fast] - 1) / fast;
          const rSlow = (sv.close[sv.close.length - 1] / sv.close[sv.close.length - 1 - w] - 1) / w;
          const acc = (rFast - rSlow) * 252 * 100;
          if (acc * sign < 90 || rFast * sign <= 0) return NO_HIT;
          return hit(45 + Math.min(48, Math.abs(acc) * 0.25), acc / 50, `Accel ${acc >= 0 ? '+' : ''}${acc.toFixed(0)}%/yr`, `Short-term ${fast}D velocity accelerated ${acc >= 0 ? '+' : ''}${acc.toFixed(0)}%/yr ahead of ${w}D slope.`);
        },
      });
    }
  }

  // ==================== 9. MEAN_REVERSION (44 algos) ====================
  for (const w of [40, 60, 90, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? -1 : 1; // bullish reversion fires when price is stretched DOWN!
      add({
        id: `mr_ou_${dir === 'bullish' ? 'oversold' : 'overbought'}_${w}`,
        name: `Ornstein-Uhlenbeck Fast Mean-Reverter (${dir === 'bullish' ? 'Oversold' : 'Overbought'}, ${w}D)`,
        family: 'MEAN_REVERSION',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `OU Half-Life(${w}D) ≤ 14d & Price Z ${sign < 0 ? '< -1.6σ' : '> +1.6σ'}`,
        description: `Mathematically verifies stationary Ornstein-Uhlenbeck pull-back (half-life ≤ 14 sessions) stretched >1.6σ.`,
        tags: ['ornstein-uhlenbeck', 'half-life', 'stationary', 'mean-reversion', 'stat-arb', dir],
        evaluate: (sv) => {
          const hl = ouHalfLife(sv.close, w);
          if (hl > 14) return NO_HIT;
          const z = rollingZScore(sv.close, w);
          if (z * sign < 1.6) return NO_HIT;
          return hit(58 + Math.min(35, (15 - hl) * 2 + Math.abs(z) * 8), -z, `HL ${hl.toFixed(1)}d · Z ${z >= 0 ? '+' : ''}${z.toFixed(1)}σ`, `Fast OU mean-reverter (half-life ${hl.toFixed(1)}d) stretched to ${z.toFixed(2)}σ over ${w}D.`);
        },
      });
    }
  }

  for (const p of [2, 3, 4, 5]) {
    add({
      id: `mr_connors_rsi${p}_os`,
      name: `Connors RSI(${p}) Deep Oversold Snapback (<10 in Uptrend)`,
      family: 'MEAN_REVERSION',
      nature: 'pattern',
      direction: 'bullish',
      window: 200,
      formula: `RSI(${p}) < 10 & Close > 200-DMA`,
      description: `Larry Connors short-period RSI(${p}) flush inside primary 200-DMA uptrend.`,
      tags: ['connors', 'rsi2', 'oversold', 'pullback', 'mean-reversion', 'bullish'],
      evaluate: (sv) => {
        if (sv.close.length < 205) return NO_HIT;
        const r = rsiPeriod(sv.close, p);
        if (r > 10 || sv.lastClose < smaLast(sv.close, 200)) return NO_HIT;
        return hit(62 + (10 - r) * 3.5, 2.5, `RSI(${p}) = ${r.toFixed(1)}`, `Deep RSI(${p})=${r.toFixed(1)} pullback while still above 200-DMA.`);
      },
    });
    add({
      id: `mr_connors_rsi${p}_ob`,
      name: `Connors RSI(${p}) Extreme Overbought Stretch (>92)`,
      family: 'MEAN_REVERSION',
      nature: 'pattern',
      direction: 'bearish',
      window: 50,
      formula: `RSI(${p}) > 92`,
      description: `Short-horizon RSI(${p}) parabolic stretch above 92 — mean-reversion pullback risk.`,
      tags: ['connors', 'rsi2', 'overbought', 'stretch', 'mean-reversion', 'bearish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        if (r < 92) return NO_HIT;
        return hit(54 + (r - 90) * 4, -2.2, `RSI(${p}) = ${r.toFixed(1)}`, `Short-term RSI(${p}) overheated at ${r.toFixed(1)}.`);
      },
    });
  }

  for (const w of [10, 20, 50, 100, 200]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? -1 : 1;
      const pctCut = w <= 20 ? 9 : w <= 100 ? 16 : 24;
      add({
        id: `mr_rubberband_${dir === 'bullish' ? 'dn' : 'up'}_${w}`,
        name: `SMA-${w} Rubber-Band Stretch (${dir === 'bullish' ? 'Below' : 'Above'} ${pctCut}%)`,
        family: 'MEAN_REVERSION',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `(Close / SMA_${w} - 1) ${sign < 0 ? `< -${pctCut}%` : `> +${pctCut}%`}`,
        description: `Extreme distance from ${w}-day moving average suggesting rubber-band mean-reversion tension.`,
        tags: ['rubber-band', 'sma-distance', 'mean-reversion', 'stretched', dir],
        evaluate: (sv) => {
          if (sv.close.length < w) return NO_HIT;
          const m = smaLast(sv.close, w);
          const dist = (sv.lastClose / m - 1) * 100;
          if (dist * sign < pctCut) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(dist) * 1.3), -dist / 8, `${dist >= 0 ? '+' : ''}${dist.toFixed(1)}% vs ${w}DMA`, `Price is stretched ${dist >= 0 ? '+' : ''}${dist.toFixed(1)}% from its ${w}-DMA.`);
        },
      });
    }
  }

  for (const w of [30, 60, 90, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `mr_autocorr_${dir === 'bullish' ? 'dip' : 'pop'}_${w}`,
        name: `Negative Autocorrelation Reversal Setup (${dir === 'bullish' ? 'Buy Dip' : 'Fade Pop'}, ${w}D)`,
        family: 'MEAN_REVERSION',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `ρ_1(${w}D) < -0.22 & Today ${dir === 'bullish' ? '< -1.5%' : '> +1.5%'}`,
        description: `Stock exhibits statistically negative lag-1 autocorrelation (reversals after spikes) and just printed a sharp move.`,
        tags: ['autocorrelation', 'lag-1', 'reversal', 'stat-arb', 'statistical', dir],
        evaluate: (sv) => {
          const ac = autoCorr(sv.ret, w, 1);
          if (ac > -0.22) return NO_HIT;
          if (dir === 'bullish' && sv.dayChgPct > -1.5) return NO_HIT;
          if (dir === 'bearish' && sv.dayChgPct < 1.5) return NO_HIT;
          return hit(55 + Math.abs(ac) * 70, dir === 'bullish' ? 2.2 : -2.2, `ρ₁=${ac.toFixed(2)} · ${sv.dayChgPct.toFixed(1)}%`, `Negative lag-1 autocorr (${ac.toFixed(2)}) with today's ${sv.dayChgPct.toFixed(1)}% move favors snapback.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `mr_range_extreme_${dir === 'bullish' ? 'low' : 'high'}_${w}`,
        name: `${w}-Day Percentile Range ${dir === 'bullish' ? 'Bottom 5% Value' : 'Top 97% Exhaustion'}`,
        family: 'MEAN_REVERSION',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: dir === 'bullish' ? `Rank(Close, ${w}D) ≤ 5% & Today > 0%` : `Rank(Close, ${w}D) ≥ 97% & Today < 0%`,
        description: `Non-parametric rank-order extreme in ${w}D window printing an initial reversal bar today.`,
        tags: ['percentile', 'rank', 'reversal', 'non-parametric', dir],
        evaluate: (sv) => {
          if (sv.close.length < w) return NO_HIT;
          const sub = sv.close.slice(-w);
          const rank = sub.filter((v) => v <= sv.lastClose).length / sub.length;
          if (dir === 'bullish' && (rank > 0.06 || sv.dayChgPct <= 0)) return NO_HIT;
          if (dir === 'bearish' && (rank < 0.96 || sv.dayChgPct >= 0)) return NO_HIT;
          return hit(52 + Math.abs(sv.dayChgPct) * 8, dir === 'bullish' ? 2.0 : -2.0, `P${Math.round(rank * 100)} (${w}D) · ${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(1)}%`, `At ${Math.round(rank * 100)}th percentile of ${w}D range with turning bar today.`);
        },
      });
    }
  }

  // ==================== 10. OSCILLATOR_DIVERGENCE (42 algos) ====================
  for (const p of [7, 9, 14, 21, 28]) {
    add({
      id: `osc_rsi_os_${p}`,
      name: `Wilder RSI(${p}) Oversold Zone (<28)`,
      family: 'OSCILLATOR_DIVERGENCE',
      nature: 'pattern',
      direction: 'bullish',
      window: p * 3,
      formula: `RSI(${p}) < 28`,
      description: `Classic Wilder RSI(${p}) compressed below 28 indicating deeply oversold momentum.`,
      tags: ['rsi', 'oversold', 'oscillator', 'bullish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        if (r >= 28) return NO_HIT;
        return hit(48 + (28 - r) * 2.2, (30 - r) / 8, `RSI(${p}) = ${r.toFixed(1)}`, `RSI(${p}) dropped to ${r.toFixed(1)} (oversold).`);
      },
    });
    add({
      id: `osc_rsi_ob_${p}`,
      name: `Wilder RSI(${p}) Overbought Zone (>74)`,
      family: 'OSCILLATOR_DIVERGENCE',
      nature: 'pattern',
      direction: 'bearish',
      window: p * 3,
      formula: `RSI(${p}) > 74`,
      description: `Wilder RSI(${p}) stretched above 74 indicating overbought momentum.`,
      tags: ['rsi', 'overbought', 'oscillator', 'bearish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        if (r <= 74) return NO_HIT;
        return hit(48 + (r - 74) * 2.4, -(r - 70) / 8, `RSI(${p}) = ${r.toFixed(1)}`, `RSI(${p}) stretched to ${r.toFixed(1)} (overbought).`);
      },
    });
  }

  for (const w of [10, 15, 20, 30, 45, 60]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `osc_rsi_div_${dir === 'bullish' ? 'bull' : 'bear'}_${w}`,
        name: `RSI-Price ${dir === 'bullish' ? 'Bullish' : 'Bearish'} Divergence (${w}D)`,
        family: 'OSCILLATOR_DIVERGENCE',
        nature: 'pattern',
        direction: dir,
        window: w + 20,
        formula: dir === 'bullish' ? `Price lower vs ${w}D ago while RSI(14) higher by +5` : `Price higher vs ${w}D ago while RSI(14) lower by -5`,
        description: `Detects momentum divergence between price and Wilder RSI(14) across ${w} trading sessions.`,
        tags: ['divergence', 'rsi-divergence', 'reversal', 'oscillator', dir],
        evaluate: (sv) => {
          if (sv.close.length < w + 25) return NO_HIT;
          const rNow = rsiPeriod(sv.close, 14);
          const rPrev = rsiPeriod(sv.close.slice(0, -w), 14);
          const pChg = (sv.lastClose / sv.close[sv.close.length - 1 - w] - 1) * 100;
          const dRsi = rNow - rPrev;
          if (dir === 'bullish' && (pChg > -2 || dRsi < 6)) return NO_HIT;
          if (dir === 'bearish' && (pChg < 3 || dRsi > -6)) return NO_HIT;
          return hit(54 + Math.abs(dRsi) * 2.2, dir === 'bullish' ? dRsi / 4 : dRsi / 4, `Price ${pChg >= 0 ? '+' : ''}${pChg.toFixed(1)}% · ΔRSI ${dRsi >= 0 ? '+' : ''}${dRsi.toFixed(1)}`, `${w}D ${dir} RSI divergence: price ${pChg.toFixed(1)}% while RSI shifted ${dRsi >= 0 ? '+' : ''}${dRsi.toFixed(1)}.`);
        },
      });
    }
  }

  for (const [f, s] of [[8, 17], [12, 26], [16, 35], [5, 35]] as [number, number][]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `osc_macd_${dir === 'bullish' ? 'bull' : 'bear'}_${f}_${s}`,
        name: `MACD(${f},${s}) Zero-Line ${dir === 'bullish' ? 'Bullish' : 'Bearish'} Flip`,
        family: 'OSCILLATOR_DIVERGENCE',
        nature: 'pattern',
        direction: dir,
        window: s + 10,
        formula: `MACD(${f},${s}) crossed 0 ${dir === 'bullish' ? 'upward' : 'downward'} in last 2 sessions`,
        description: `MACD trend oscillator crossed zero centerline cleanly over the last 2 sessions.`,
        tags: ['macd', 'oscillator', 'crossover', 'impulse', dir],
        evaluate: (sv) => {
          if (sv.close.length < s + 10) return NO_HIT;
          const mNow = emaLast(sv.close, f) - emaLast(sv.close, s);
          const mPrev = emaLast(sv.close.slice(0, -2), f) - emaLast(sv.close.slice(0, -2), s);
          const flipped = dir === 'bullish' ? mPrev <= 0 && mNow > 0 : mPrev >= 0 && mNow < 0;
          if (!flipped) return NO_HIT;
          const pctM = (mNow / sv.lastClose) * 100;
          return hit(58 + Math.min(30, Math.abs(pctM) * 40), dir === 'bullish' ? 2.1 : -2.1, `MACD ${pctM >= 0 ? '+' : ''}${pctM.toFixed(2)}%`, `MACD(${f},${s}) flipped ${dir} across zero.`);
        },
      });
    }
  }

  for (const w of [5, 10, 20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      const minRoc = w <= 10 ? 8 : w <= 40 ? 15 : 28;
      add({
        id: `osc_roc_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `ROC(${w}D) Extreme ${dir === 'bullish' ? 'Impulse Surge' : 'Plunge'}`,
        family: 'OSCILLATOR_DIVERGENCE',
        nature: 'pattern',
        direction: dir,
        window: w,
        formula: `ROC(${w}D) ${sign > 0 ? `> +${minRoc}%` : `< -${minRoc}%`}`,
        description: `Extreme ${w}-day Rate-of-Change velocity breakout.`,
        tags: ['roc', 'rate-of-change', 'velocity', 'oscillator', dir],
        evaluate: (sv) => {
          if (sv.close.length <= w) return NO_HIT;
          const roc = (sv.lastClose / sv.close[sv.close.length - 1 - w] - 1) * 100;
          if (roc * sign < minRoc) return NO_HIT;
          return hit(46 + Math.min(50, Math.abs(roc) * 1.1), roc / 8, `ROC(${w}) ${roc >= 0 ? '+' : ''}${roc.toFixed(1)}%`, `${w}D Rate-of-Change hit ${roc >= 0 ? '+' : ''}${roc.toFixed(1)}%.`);
        },
      });
    }
  }

  // ==================== 11. TAIL_RISK (40 algos) ====================
  for (const w of [60, 120, 180, 252, 500]) {
    add({
      id: `tail_var99_breach_${w}`,
      name: `99% Historical VaR Downside Tail Breach (${w}D)`,
      family: 'TAIL_RISK',
      nature: 'statistical',
      direction: 'bearish',
      window: w,
      formula: `r_t < Quantile_1%(r, ${w}D)`,
      description: `Today's loss breached the worst 1% historical Value-at-Risk threshold over ${w} sessions.`,
      tags: ['var', 'tail-risk', 'crash', 'black-swan', 'risk', 'bearish'],
      evaluate: (sv) => {
        if (sv.ret.length < Math.min(w, 60) + 2) return NO_HIT;
        const win = Math.min(w, sv.ret.length - 1);
        const q01 = quantileArr(sv.ret.slice(-(win + 1), -1), 0.01);
        const cur = sv.ret[sv.ret.length - 1];
        if (cur >= q01 || cur >= -0.02) return NO_HIT;
        const mult = cur / Math.min(-1e-6, q01);
        return hit(65 + Math.min(35, mult * 15), -3.0 * mult, `VaR99 Breach (${sv.dayChgPct.toFixed(1)}%)`, `Today's ${sv.dayChgPct.toFixed(2)}% loss breached 99% VaR (${(q01 * 100).toFixed(2)}%, ${win}D).`);
      },
    });
    add({
      id: `tail_right99_breach_${w}`,
      name: `99% Right-Tail Explosive Upside Breakout (${w}D)`,
      family: 'TAIL_RISK',
      nature: 'statistical',
      direction: 'bullish',
      window: w,
      formula: `r_t > Quantile_99%(r, ${w}D)`,
      description: `Today's gain breached the top 1% historical return tail over ${w} sessions — extreme upside catalyst.`,
      tags: ['right-tail', 'var', 'explosive', 'catalyst', 'statistical', 'bullish'],
      evaluate: (sv) => {
        if (sv.ret.length < Math.min(w, 60) + 2) return NO_HIT;
        const win = Math.min(w, sv.ret.length - 1);
        const q99 = quantileArr(sv.ret.slice(-(win + 1), -1), 0.99);
        const cur = sv.ret[sv.ret.length - 1];
        if (cur <= q99 || cur <= 0.02) return NO_HIT;
        const mult = cur / Math.max(1e-6, q99);
        return hit(65 + Math.min(35, mult * 15), 3.0 * mult, `Top 1% Tail (+${sv.dayChgPct.toFixed(1)}%)`, `Today's +${sv.dayChgPct.toFixed(2)}% surge broke the 99th percentile (${(q99 * 100).toFixed(2)}%, ${win}D).`);
      },
    });
  }

  for (const w of [20, 60, 120, 252, 500]) {
    add({
      id: `tail_dd_deep_${w}`,
      name: `Deep Underwater Drawdown Stress (${w}D)`,
      family: 'TAIL_RISK',
      nature: 'statistical',
      direction: 'bearish',
      window: w,
      formula: `Drawdown from ${w}D peak < -${w <= 60 ? 15 : 28}%`,
      description: `Tracks severe peak-to-trough underwater capital drawdown across ${w} sessions.`,
      tags: ['drawdown', 'underwater', 'stress', 'risk', 'bearish'],
      evaluate: (sv) => {
        const win = Math.min(w, sv.close.length);
        const pk = Math.max(...sv.close.slice(-win));
        const dd = (sv.lastClose / pk - 1) * 100;
        const cut = w <= 60 ? -15 : -28;
        if (dd > cut) return NO_HIT;
        return hit(45 + Math.min(50, Math.abs(dd) * 1.2), dd / 10, `DD ${dd.toFixed(1)}% (${win}D)`, `Trading ${dd.toFixed(1)}% below its ${win}-day peak ₹${pk.toFixed(1)}.`);
      },
    });
    add({
      id: `tail_dd_recovery_${w}`,
      name: `Rapid Drawdown Recovery Velocity (${w}D)`,
      family: 'TAIL_RISK',
      nature: 'statistical',
      direction: 'bullish',
      window: w,
      formula: `Rebounded > +18% off ${w}D trough & within 12% of peak`,
      description: `V-shaped institutional recovery reclaiming peak after a sharp drawdown.`,
      tags: ['recovery', 'v-bottom', 'drawdown', 'resilience', 'bullish'],
      evaluate: (sv) => {
        const win = Math.min(w, sv.close.length);
        const sub = sv.close.slice(-win);
        const lo = Math.min(...sub);
        const hi = Math.max(...sub);
        const reb = (sv.lastClose / lo - 1) * 100;
        const offHi = (sv.lastClose / hi - 1) * 100;
        if (reb < 18 || offHi < -12) return NO_HIT;
        return hit(50 + Math.min(45, reb * 0.9), reb / 10, `+${reb.toFixed(0)}% off low`, `Rebounded +${reb.toFixed(1)}% from ${win}D trough, now within ${Math.abs(offHi).toFixed(1)}% of peak.`);
      },
    });
  }

  for (const w of [30, 60, 120, 252, 500]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `tail_ratio_${dir === 'bullish' ? 'pos' : 'neg'}_${w}`,
        name: `Tail-Ratio ${dir === 'bullish' ? 'Positive Convexity' : 'Left-Tail Danger'} (${w}D)`,
        family: 'TAIL_RISK',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: dir === 'bullish' ? `|P95| / |P05| > 1.55 (${w}D)` : `|P05| / |P95| > 1.55 (${w}D)`,
        description: `Compares 95th-percentile upside tails to 5th-percentile downside tails over ${w} sessions.`,
        tags: ['tail-ratio', 'convexity', 'asymmetry', 'risk', dir],
        evaluate: (sv) => {
          const win = Math.min(w, sv.ret.length);
          const sub = sv.ret.slice(-win);
          const p95 = Math.max(1e-5, Math.abs(quantileArr(sub, 0.95)));
          const p05 = Math.max(1e-5, Math.abs(quantileArr(sub, 0.05)));
          const ratio = dir === 'bullish' ? p95 / p05 : p05 / p95;
          if (ratio < 1.55) return NO_HIT;
          return hit(45 + (ratio - 1) * 32, dir === 'bullish' ? ratio : -ratio, `Tail ${ratio.toFixed(2)}×`, `${dir === 'bullish' ? 'Upside' : 'Downside'} 5% tail is ${ratio.toFixed(2)}× larger than opposite tail (${win}D).`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120, 252]) {
    for (const mode of ['stress', 'calm'] as const) {
      add({
        id: `tail_ulcer_${mode}_${w}`,
        name: `Ulcer Index ${mode === 'stress' ? 'High Pain Stress' : 'Ultra-Smooth Compounder'} (${w}D)`,
        family: 'TAIL_RISK',
        nature: 'statistical',
        direction: mode === 'stress' ? 'bearish' : 'bullish',
        window: w,
        formula: mode === 'stress' ? `UI(${w}D) > 12%` : `UI(${w}D) < 2.2% & R_${w}D > +4%`,
        description: `Peter Martin Ulcer Index measuring depth and duration of underwater drawdowns (${w}D).`,
        tags: ['ulcer-index', 'smooth', 'drawdown-pain', 'compounder', mode],
        evaluate: (sv) => {
          const win = Math.min(w, sv.close.length);
          const sub = sv.close.slice(-win);
          let pk = sub[0];
          let sq = 0;
          for (let i = 0; i < sub.length; i++) {
            if (sub[i] > pk) pk = sub[i];
            const ddPct = ((sub[i] / pk) - 1) * 100;
            sq += ddPct * ddPct;
          }
          const ui = Math.sqrt(sq / sub.length);
          const tot = (sub[sub.length - 1] / sub[0] - 1) * 100;
          if (mode === 'stress' && ui < 12) return NO_HIT;
          if (mode === 'calm' && (ui > 2.2 || tot < 4)) return NO_HIT;
          return hit(48 + (mode === 'stress' ? ui * 2 : (3 - ui) * 18 + tot * 0.6), mode === 'calm' ? 2.1 : -ui / 5, `Ulcer ${ui.toFixed(1)}%`, `${win}D Ulcer Index ${ui.toFixed(1)}% (${mode === 'calm' ? `smooth +${tot.toFixed(1)}% climb` : 'prolonged drawdown pain'}).`);
        },
      });
    }
  }

  // ==================== 12. SEASONALITY_STREAK (40 algos) ====================
  for (const n of [3, 4, 5, 6, 7]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `seas_streak_${dir === 'bullish' ? 'up' : 'dn'}_${n}d`,
        name: `${n}+ Consecutive ${dir === 'bullish' ? 'Green' : 'Red'} Sessions Streak`,
        family: 'SEASONALITY_STREAK',
        nature: 'structural',
        direction: dir,
        window: n + 5,
        formula: `Consecutive ${dir === 'bullish' ? 'up' : 'down'} closes ≥ ${n} days`,
        description: `Rare ${n}-day uninterrupted directional run signaling either institutional sweep or imminent mean-reversion.`,
        tags: ['streak', 'consecutive', 'exhaustion', 'momentum', dir],
        evaluate: (sv) => {
          const st = returnStreak(sv.ret);
          if (st * sign < n) return NO_HIT;
          return hit(46 + Math.abs(st) * 8, st * 0.6, `${Math.abs(st)}d ${dir === 'bullish' ? 'green' : 'red'} streak`, `${Math.abs(st)} consecutive ${dir === 'bullish' ? 'advancing' : 'declining'} sessions in a row.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120]) {
    for (const mode of ['cont', 'rev'] as const) {
      add({
        id: `seas_postshock_${mode}_${w}`,
        name: `Post-2σ Shock Day ${mode === 'cont' ? 'Continuation' : 'Snap-Reversal'} (${w}D)`,
        family: 'SEASONALITY_STREAK',
        nature: 'structural',
        direction: mode === 'cont' ? 'bullish' : 'neutral',
        window: w,
        formula: `Yesterday |Z_${w}| > 2σ & Today ${mode === 'cont' ? 'continued >1%' : 'reversed >1.5%'}`,
        description: `Tracks Day+1 follow-through vs immediate rejection after a >2σ shock session.`,
        tags: ['post-shock', 'continuation', 'reversal', 'event-study', mode],
        evaluate: (sv) => {
          if (sv.ret.length < w + 2) return NO_HIT;
          const zPrev = rollingZScore(sv.ret.slice(0, -1), w);
          if (Math.abs(zPrev) < 2.0) return NO_HIT;
          const cur = sv.dayChgPct;
          const same = zPrev * cur > 0;
          if (mode === 'cont' && (!same || Math.abs(cur) < 1.0)) return NO_HIT;
          if (mode === 'rev' && (same || Math.abs(cur) < 1.5)) return NO_HIT;
          return hit(55 + Math.abs(zPrev) * 8 + Math.abs(cur) * 3, cur / 2, `T-1 ${zPrev.toFixed(1)}σ → T0 ${cur >= 0 ? '+' : ''}${cur.toFixed(1)}%`, `After ${zPrev.toFixed(1)}σ shock yesterday, stock ${mode === 'cont' ? 'extended' : 'snapped back'} ${cur.toFixed(1)}% today.`);
        },
      });
    }
  }

  const dows = [
    { idx: 1, name: 'Monday' },
    { idx: 2, name: 'Tuesday' },
    { idx: 3, name: 'Wednesday' },
    { idx: 4, name: 'Thursday' },
    { idx: 5, name: 'Friday' },
  ];
  for (const d of dows) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `seas_dow_${d.name.toLowerCase()}_${dir === 'bullish' ? 'up' : 'dn'}`,
        name: `${d.name} Day-of-Week ${dir === 'bullish' ? 'Positive' : 'Negative'} Statistical Edge (3Y)`,
        family: 'SEASONALITY_STREAK',
        nature: 'statistical',
        direction: dir,
        window: 252,
        formula: `3Y mean return on ${d.name}s ${sign > 0 ? '> +0.28%' : '< -0.22%'} (t > 1.7)`,
        description: `Historical 3-year weekday seasonality anomaly specifically on ${d.name} sessions.`,
        tags: ['seasonality', 'day-of-week', d.name.toLowerCase(), 'calendar', dir],
        evaluate: (sv) => {
          const vals: number[] = [];
          for (let i = 1; i < sv.dates.length; i++) {
            const dow = new Date(`${sv.dates[i]}T00:00:00Z`).getUTCDay();
            if (dow === d.idx) vals.push(sv.ret[i - 1]);
          }
          if (vals.length < 30) return NO_HIT;
          const m = meanArr(vals);
          const sd = stdevArr(vals, m);
          const t = sd > 1e-9 ? (m / (sd / Math.sqrt(vals.length))) : 0;
          if (t * sign < 1.85) return NO_HIT;
          return hit(44 + Math.abs(t) * 14, t, `${d.name} ${(m * 100).toFixed(2)}% (t=${t.toFixed(1)})`, `3Y ${d.name} mean return ${(m * 100).toFixed(2)}% (t=${t.toFixed(2)}, n=${vals.length}).`);
        },
      });
    }
  }

  const calWindows = [
    { id: 'cur_month', label: 'Current Calendar Month', filter: (d: string, curM: string) => d.slice(5, 7) === curM },
    { id: 'tom', label: 'Turn-of-Month (Days 28–3)', filter: (d: string) => { const day = Number(d.slice(8, 10)); return day >= 28 || day <= 3; } },
    { id: 'mid_month', label: 'Mid-Month Window (Days 12–18)', filter: (d: string) => { const day = Number(d.slice(8, 10)); return day >= 12 && day <= 18; } },
    { id: 'q4_dec', label: 'Year-End December Drift', filter: (d: string) => d.slice(5, 7) === '12' },
    { id: 'expiry_week', label: 'Monthly Expiry Week (Days 22–28)', filter: (d: string) => { const day = Number(d.slice(8, 10)); return day >= 22 && day <= 28; } },
    { id: 'first_week', label: 'New-Month SIP Inflow Window (Days 1–7)', filter: (d: string) => Number(d.slice(8, 10)) <= 7 },
  ];
  for (const cw of calWindows) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `seas_cal_${cw.id}_${dir === 'bullish' ? 'up' : 'dn'}`,
        name: `${cw.label} ${dir === 'bullish' ? 'Tailwind' : 'Headwind'} Anomaly (3Y)`,
        family: 'SEASONALITY_STREAK',
        nature: 'statistical',
        direction: dir,
        window: 740,
        formula: `3Y ${cw.label} daily mean vs rest-of-year (t ${sign > 0 ? '> +1.8' : '< -1.8'})`,
        description: `Tests 3-year calendar liquidity / SIP / expiry seasonality in ${cw.label}.`,
        tags: ['seasonality', 'calendar', cw.id, 'liquidity-cycle', dir],
        evaluate: (sv) => {
          const curM = sv.dates[sv.dates.length - 1]?.slice(5, 7) || '12';
          const inWin: number[] = [];
          const outWin: number[] = [];
          for (let i = 1; i < sv.dates.length; i++) {
            if (cw.filter(sv.dates[i], curM)) inWin.push(sv.ret[i - 1]);
            else outWin.push(sv.ret[i - 1]);
          }
          if (inWin.length < 20 || outWin.length < 40) return NO_HIT;
          const m1 = meanArr(inWin);
          const m2 = meanArr(outWin);
          const v1 = Math.pow(stdevArr(inWin, m1), 2);
          const v2 = Math.pow(stdevArr(outWin, m2), 2);
          const se = Math.sqrt(v1 / inWin.length + v2 / outWin.length);
          const t = se > 1e-9 ? (m1 - m2) / se : 0;
          if (t * sign < 1.85) return NO_HIT;
          return hit(45 + Math.abs(t) * 14, t, `${cw.id} ${(m1 * 100).toFixed(2)}%/d (t=${t.toFixed(1)})`, `${cw.label} averages ${(m1 * 100).toFixed(2)}%/day vs ${(m2 * 100).toFixed(2)}% rest of year (t=${t.toFixed(2)}).`);
        },
      });
    }
  }

  // ==================== 13. VALUATION_EVENT (+100 new high-signal detectors -> 652 total!) ====================
  // 13A. Valuation Stretch, Equilibrium Dislocation & Capitulation Absorption (24 algos)
  for (const pctStretch of [15, 25, 35, 50]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_ema200_stretch_${dir === 'bullish' ? 'up' : 'dn'}_${pctStretch}`,
        name: `Long-Term Valuation ${dir === 'bullish' ? 'Premium Stretch' : 'Deep Discount'} vs 200-EMA (${sign > 0 ? '+' : '-'}${pctStretch}%)`,
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        direction: dir === 'bullish' ? 'neutral' : 'bullish',
        window: 200,
        formula: `(Close / EMA200 - 1) ${sign > 0 ? `> +${pctStretch}%` : `< -${pctStretch}%`}`,
        description: `Flags stocks trading ${pctStretch}%+ ${dir === 'bullish' ? 'above (valuation stretch)' : 'below (mean-reversion discount)'} their 200-session exponential equilibrium.`,
        tags: ['valuation', 'ema200', 'discount', 'stretch', 'mean-reversion', dir],
        evaluate: (sv) => {
          if (sv.close.length < 205) return NO_HIT;
          const e200 = emaLast(sv.close, 200);
          if (e200 <= 0) return NO_HIT;
          const diff = (sv.lastClose / e200 - 1) * 100;
          if (diff * sign < pctStretch) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(diff) * 0.9), diff / 15, `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}% vs 200-EMA`, `Trades ${diff >= 0 ? '+' : ''}${diff.toFixed(1)}% vs 200-EMA (₹${e200.toFixed(0)}).`);
        },
      });
    }
  }

  for (const ddThresh of [20, 30, 40, 50]) {
    add({
      id: `val_52w_discount_accum_${ddThresh}`,
      name: `Deep 52W Value Discount + High Delivery Accumulation (≥${ddThresh}% off high)`,
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      direction: 'bullish',
      window: 252,
      formula: `Drawdown(52W) ≤ -${ddThresh}% & Deliv% ≥ 55% & DayChg ≥ 0%`,
      description: `Identifies beaten-down stocks (${ddThresh}%+ below 52W peak) showing fresh institutional delivery absorption.`,
      tags: ['valuation', 'value', '52w-discount', 'delivery', 'capitulation', 'accumulation'],
      evaluate: (sv) => {
        if (sv.close.length < 180 || !sv.delivPct || sv.delivPct < 55 || sv.dayChgPct < 0) return NO_HIT;
        const hi = Math.max(...sv.close.slice(-252));
        const dd = hi > 0 ? (sv.lastClose / hi - 1) * 100 : 0;
        if (dd > -ddThresh) return NO_HIT;
        return hit(56 + Math.abs(dd) * 0.5 + (sv.delivPct - 50) * 0.6, Math.abs(dd) / 12, `${dd.toFixed(0)}% off 52W · ${sv.delivPct.toFixed(0)}% deliv`, `Trades ${dd.toFixed(1)}% off 52W high with strong ${sv.delivPct.toFixed(1)}% delivery on a positive close.`);
      },
    });
  }

  for (const w of [60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_price_median_z_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Robust Median Valuation Dislocation (${w}D ${dir === 'bullish' ? 'Breakout' : 'Compression'})`,
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `Z_MAD(Close vs ${w}D Median) ${sign > 0 ? '> +2.2σ' : '< -2.2σ'}`,
        description: `Measures price dislocation relative to ${w}-session robust median price using MAD dispersion.`,
        tags: ['valuation', 'median', 'mad', 'dislocation', dir],
        evaluate: (sv) => {
          if (sv.close.length < w) return NO_HIT;
          const sl = sv.close.slice(-w);
          const med = medianArr(sl);
          const absDev = sl.map((v) => Math.abs(v - med));
          const mad = medianArr(absDev) * 1.4826;
          if (mad <= 1e-9) return NO_HIT;
          const z = (sv.lastClose - med) / mad;
          if (z * sign < 2.2) return NO_HIT;
          return hit(50 + Math.abs(z) * 11, z, `Val Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, `Price sits ${z >= 0 ? '+' : ''}${z.toFixed(2)} robust σ from ${w}D median ₹${med.toFixed(0)}.`);
        },
      });
    }
  }

  for (const w of [60, 120, 252]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_cagr_vol_asym_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Return-to-Drawdown Valuation Asymmetry (${w}D ${dir === 'bullish' ? 'Compounder' : 'Value Trap'})`,
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `CalmarProxy(${w}D) ${sign > 0 ? '> +2.8' : '< -1.8'}`,
        description: `Compares ${w}-session cumulative return against worst intra-window drawdown to isolate clean compounders vs deteriorating traps.`,
        tags: ['valuation', 'calmar', 'compounder', 'quality', 'drawdown', dir],
        evaluate: (sv) => {
          if (sv.close.length < w + 1) return NO_HIT;
          const sl = sv.close.slice(-w);
          const retPct = sl[0] > 0 ? (sl[sl.length - 1] / sl[0] - 1) * 100 : 0;
          let peak = sl[0];
          let maxDd = 1;
          for (const c of sl) {
            if (c > peak) peak = c;
            const dd = peak > 0 ? (1 - c / peak) * 100 : 0;
            if (dd > maxDd) maxDd = dd;
          }
          const ratio = retPct / maxDd;
          const thresh = sign > 0 ? 2.8 : 1.8;
          if (ratio * sign < thresh) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(ratio) * 9), ratio, `Ret/DD ${ratio >= 0 ? '+' : ''}${ratio.toFixed(2)}×`, `${w}D return ${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}% vs max drawdown -${maxDd.toFixed(1)}% (ratio ${ratio.toFixed(2)}×).`);
        },
      });
    }
  }

  // 13B. Rupee Turnover Regime & Liquidity Burst Detectors (24 algos)
  for (const w of [20, 40, 60, 120]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `val_turnover_z_${dir === 'bullish' ? 'up' : 'dn'}_${w}`,
        name: `Rupee Turnover Shock Z-Score (${w}D · ${dir === 'bullish' ? 'Buying' : 'Selling'})`,
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        direction: dir,
        window: w,
        formula: `Z(₹ Turnover, ${w}D) > +2.2σ & DayChg ${dir === 'bullish' ? '> 0%' : '< 0%'}`,
        description: `Detects institutional rupee-value turnover surges over ${w}-day baseline on ${dir} sessions.`,
        tags: ['turnover', 'liquidity', 'rupee-flow', 'institutional', dir],
        evaluate: (sv) => {
          if (sv.valCr.length < w + 2) return NO_HIT;
          if (dir === 'bullish' && sv.dayChgPct <= 0) return NO_HIT;
          if (dir === 'bearish' && sv.dayChgPct >= 0) return NO_HIT;
          const base = sv.valCr.slice(-(w + 1), -1);
          const m = meanArr(base);
          const sd = stdevArr(base, m);
          if (sd <= 1e-6) return NO_HIT;
          const z = (sv.lastValCr - m) / sd;
          if (z < 2.2) return NO_HIT;
          return hit(52 + Math.min(44, z * 11), dir === 'bullish' ? z : -z, `₹${sv.lastValCr.toFixed(0)} Cr (Z=${z.toFixed(1)}σ)`, `Today's ₹${sv.lastValCr.toFixed(1)} Cr turnover spiked +${z.toFixed(1)}σ above ${w}D average ₹${m.toFixed(1)} Cr.`);
        },
      });
    }
  }

  for (const w of [20, 60, 120]) {
    for (const mult of [2.5, 4.0, 6.0]) {
      add({
        id: `val_dollar_vol_brk_${w}_${Math.round(mult * 10)}x`,
        name: `Institutional Rupee-Value Breakout (≥${mult}× ${w}D Avg)`,
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        direction: 'bullish',
        window: w,
        formula: `₹ Turnover ≥ ${mult}× Avg(${w}D) & Close > Prev Close`,
        description: `Massive rupee-value expansion ≥${mult}× normal ${w}D turnover confirming institutional participation.`,
        tags: ['turnover', 'breakout', 'institutional', 'liquidity', 'rupee-value'],
        evaluate: (sv) => {
          if (sv.valCr.length < w + 2 || sv.dayChgPct <= 0) return NO_HIT;
          const avg = meanArr(sv.valCr.slice(-(w + 1), -1));
          if (avg <= 0.1) return NO_HIT;
          const ratio = sv.lastValCr / avg;
          if (ratio < mult) return NO_HIT;
          return hit(54 + Math.min(44, ratio * 7), ratio, `${ratio.toFixed(1)}× ₹ turnover`, `₹${sv.lastValCr.toFixed(1)} Cr traded (${ratio.toFixed(1)}× its ${w}D ₹${avg.toFixed(1)} Cr mean).`);
        },
      });
    }
  }

  for (const w of [10, 20, 30, 45]) {
    add({
      id: `val_quiet_turnover_build_${w}`,
      name: `Quiet Rupee-Value Accumulation (${w}D · |Chg|<1.5%)`,
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      direction: 'bullish',
      window: w,
      formula: `₹ Turnover > 1.8× Avg(${w}D) & |DayChg| < 1.5%`,
      description: `Large rupee blocks changing hands without moving price — classic institutional accumulation footprint.`,
      tags: ['stealth', 'turnover', 'accumulation', 'quiet-buying'],
      evaluate: (sv) => {
        if (sv.valCr.length < w + 2 || Math.abs(sv.dayChgPct) >= 1.5) return NO_HIT;
        const avg = meanArr(sv.valCr.slice(-(w + 1), -1));
        if (avg <= 0.1) return NO_HIT;
        const ratio = sv.lastValCr / avg;
        if (ratio < 1.8) return NO_HIT;
        return hit(52 + Math.min(42, ratio * 11), ratio, `${ratio.toFixed(1)}× ₹ flow · flat`, `Quiet accumulation: ${ratio.toFixed(1)}× ${w}D rupee turnover with only ${sv.dayChgPct.toFixed(2)}% price move.`);
      },
    });
  }

  for (const w of [20, 40, 60]) {
    add({
      id: `val_amihud_liq_improve_${w}`,
      name: `Microstructure Liquidity Deepening (${w}D Amihud Drop)`,
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      direction: 'bullish',
      window: w,
      formula: `Amihud_5D < 0.45 × Amihud_${w}D & 5D Ret > 0%`,
      description: `Price impact per rupee traded fell sharply over ${w}D — order-book liquidity is deepening on rising price.`,
      tags: ['amihud', 'liquidity', 'depth', 'microstructure'],
      evaluate: (sv) => {
        if (sv.ret.length < w + 6 || sv.valCr.length < w + 6) return NO_HIT;
        const am = (len: number, offset = 0) => {
          let sum = 0;
          let cnt = 0;
          const end = sv.ret.length - offset;
          const start = Math.max(0, end - len);
          for (let i = start; i < end; i++) {
            const vc = sv.valCr[i + 1] || 0;
            if (vc > 0.05) {
              sum += Math.abs(sv.ret[i]) / vc;
              cnt++;
            }
          }
          return cnt > 0 ? sum / cnt : 0;
        };
        const recent = am(5, 0);
        const base = am(w, 5);
        if (base <= 1e-9 || recent <= 0) return NO_HIT;
        const ratio = recent / base;
        const ret5 = sv.close.length > 6 ? (sv.lastClose / sv.close[sv.close.length - 6] - 1) * 100 : 0;
        if (ratio > 0.45 || ret5 <= 0) return NO_HIT;
        return hit(50 + (1 - ratio) * 45, 1 / Math.max(0.1, ratio), `Amihud ${(ratio * 100).toFixed(0)}% of ${w}D`, `Order-book impact dropped to ${(ratio * 100).toFixed(0)}% of ${w}D norm while rising +${ret5.toFixed(1)}% in 5D.`);
      },
    });
  }

  // 13C. Event Drift (PEAD), Bulk-Deal Follow-Through & F&O Ban Squeeze (24 algos)
  for (const h of [3, 5, 10, 15]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_pead_drift_${dir === 'bullish' ? 'up' : 'dn'}_${h}d`,
        name: `Post-Event Abnormal Drift Impulse (${h}D ${dir === 'bullish' ? 'PEAD Up' : 'PEAD Down'})`,
        family: 'VALUATION_EVENT',
        nature: 'structural',
        direction: dir,
        window: 60,
        formula: `CumRet(${h}D) > 2.3σ(60D) & Trend Efficiency > 0.65`,
        description: `Detects clean, low-pullback ${h}-day post-event / post-earnings announcement drift without mean-reversion.`,
        tags: ['pead', 'earnings-drift', 'event', 'drift', 'post-ipo', dir],
        evaluate: (sv) => {
          if (sv.close.length < 65 || sv.ret.length < 62) return NO_HIT;
          const baseSd = stdevArr(sv.ret.slice(-60));
          if (baseSd <= 1e-6) return NO_HIT;
          const cum = sv.close[sv.close.length - 1 - h] > 0 ? sv.lastClose / sv.close[sv.close.length - 1 - h] - 1 : 0;
          const z = cum / (baseSd * Math.sqrt(h));
          const er = efficiencyRatio(sv.close, h);
          if (z * sign < 2.3 || er < 0.65) return NO_HIT;
          return hit(54 + Math.abs(z) * 11, z, `${h}D ${(cum * 100).toFixed(1)}% (ER=${er.toFixed(2)})`, `Clean ${h}D drift ${(cum * 100 >= 0 ? '+' : '')}${(cum * 100).toFixed(1)}% (${z.toFixed(1)}σ, efficiency ${er.toFixed(2)}).`);
        },
      });
    }
  }

  for (const h of [5, 10, 20]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_bulk_deal_follow_${dir === 'bullish' ? 'up' : 'dn'}_${h}d`,
        name: `NSE Bulk/Block Deal ${dir === 'bullish' ? 'Momentum' : 'Distribution'} Confirmation (${h}D)`,
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        direction: dir,
        window: h,
        formula: `In Today Bulk/Block Tape & ${h}D Return ${sign > 0 ? '> +2%' : '< -2%'}`,
        description: `Cross-checks today's official NSE bulk/block deal tape with ${h}-session directional follow-through.`,
        tags: ['bulk-deal', 'block-deal', 'event', 'institutional', dir],
        evaluate: (sv, ctx) => {
          if (!ctx.bulkSymbols.has(sv.sym) || sv.close.length < h + 2) return NO_HIT;
          const r = sv.close[sv.close.length - 1 - h] > 0 ? (sv.lastClose / sv.close[sv.close.length - 1 - h] - 1) * 100 : 0;
          if (r * sign < 2) return NO_HIT;
          return hit(64 + Math.min(34, Math.abs(r) * 2), r / 4, `Bulk Tape · ${r >= 0 ? '+' : ''}${r.toFixed(1)}% (${h}D)`, `Active on NSE Bulk/Block tape with ${r >= 0 ? '+' : ''}${r.toFixed(1)}% ${h}D confirmation.`);
        },
      });
    }
  }

  for (const h of [5, 10, 20]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_foban_squeeze_${dir === 'bullish' ? 'up' : 'dn'}_${h}d`,
        name: `NSE F&O Ban MWPL ${dir === 'bullish' ? 'Short-Squeeze' : 'Long-Unwind'} Alert (${h}D)`,
        family: 'VALUATION_EVENT',
        nature: 'cross_asset',
        direction: dir,
        window: h,
        formula: `In NSE F&O Ban (≥95% MWPL) & ${h}D Move ${sign > 0 ? '> +1%' : '< -1%'}`,
        description: `Tracks crowded derivatives underlyings in NSE's 95% MWPL ban list experiencing forced ${dir === 'bullish' ? 'short covering' : 'long liquidation'}.`,
        tags: ['foban', 'mwpl', 'squeeze', 'derivatives', 'event', dir],
        evaluate: (sv, ctx) => {
          if (!ctx.foBanSymbols.has(sv.sym) || sv.close.length < h + 2) return NO_HIT;
          const r = sv.close[sv.close.length - 1 - h] > 0 ? (sv.lastClose / sv.close[sv.close.length - 1 - h] - 1) * 100 : 0;
          if (r * sign < 1) return NO_HIT;
          return hit(66 + Math.min(32, Math.abs(r) * 2.5), r / 3, `F&O Ban · ${r >= 0 ? '+' : ''}${r.toFixed(1)}% (${h}D)`, `Restricted in NSE F&O Ban (≥95% MWPL) with ${r >= 0 ? '+' : ''}${r.toFixed(1)}% ${h}D forced-unwind move.`);
        },
      });
    }
  }

  for (const h of [10, 20]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_impulse_persist_${dir === 'bullish' ? 'up' : 'dn'}_${h}d`,
        name: `Multi-Week Impulse Follow-Through (${h}D ${dir === 'bullish' ? 'Continuation' : 'Breakdown'})`,
        family: 'VALUATION_EVENT',
        nature: 'structural',
        direction: dir,
        window: h,
        formula: `Ret(${h}D) ${sign > 0 ? '> +10%' : '< -10%'} & Today Same-Side`,
        description: `Flags sustained ${h}-session trend impulses continuing with fresh same-direction pressure today.`,
        tags: ['impulse', 'continuation', 'post-ipo', 'drift', dir],
        evaluate: (sv) => {
          if (sv.close.length < h + 2) return NO_HIT;
          const r = sv.close[sv.close.length - 1 - h] > 0 ? (sv.lastClose / sv.close[sv.close.length - 1 - h] - 1) * 100 : 0;
          if (r * sign < 10 || sv.dayChgPct * sign <= 0.5) return NO_HIT;
          return hit(52 + Math.min(44, Math.abs(r) * 1.5), r / 6, `${h}D ${r >= 0 ? '+' : ''}${r.toFixed(1)}% · today ${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(1)}%`, `Sustained ${h}D impulse (${r >= 0 ? '+' : ''}${r.toFixed(1)}%) extending ${sv.dayChgPct >= 0 ? '+' : ''}${sv.dayChgPct.toFixed(1)}% today.`);
        },
      });
    }
  }

  // 13D. Down-Market Leadership, VCP Tight Base, Up/Down Vol Ratio & Efficiency Birth (28 algos)
  for (const w of [5, 10, 20, 40]) {
    add({
      id: `val_down_mkt_leader_${w}d`,
      name: `Down-Market Relative Strength Leader (${w}D Counter-Trend)`,
      family: 'VALUATION_EVENT',
      nature: 'cross_asset',
      direction: 'bullish',
      window: w,
      formula: `Stock green on ≥70% of Nifty red days over ${w}D & Today > 0%`,
      description: `Spots resilient market leaders climbing consistently on days when Nifty 50 closes red.`,
      tags: ['leader', 'relative-strength', 'down-market', 'decoupling', 'bullish'],
      evaluate: (sv, ctx) => {
        const n = Math.min(sv.ret.length, ctx.benchRet.length);
        if (n < w || sv.dayChgPct <= 0) return NO_HIT;
        let redNifty = 0;
        let greenStock = 0;
        for (let i = n - w; i < n; i++) {
          if (ctx.benchRet[i] < -0.001) {
            redNifty++;
            if (sv.ret[i] > 0) greenStock++;
          }
        }
        if (redNifty < Math.max(2, Math.floor(w * 0.2))) return NO_HIT;
        const ratio = greenStock / redNifty;
        if (ratio < 0.7) return NO_HIT;
        return hit(56 + ratio * 38, ratio * 3, `${greenStock}/${redNifty} Nifty-red days green`, `Finished green on ${greenStock} of ${redNifty} Nifty down sessions over ${w}D (${Math.round(ratio * 100)}%).`);
      },
    });
  }

  for (const w of [10, 15, 20, 30]) {
    add({
      id: `val_vcp_tight_base_${w}d`,
      name: `VCP Tight Volatility Contraction Base (${w}D Near 52W High)`,
      family: 'VALUATION_EVENT',
      nature: 'regime',
      direction: 'bullish',
      window: w,
      formula: `Range(${w}D) < 8% & Within 10% of 52W High & Vol Ratio < 0.75`,
      description: `Mark Minervini-style VCP tight base near 52W highs where volatility contracts right before expansion.`,
      tags: ['vcp', 'minervini', 'base', 'tight', 'breakout', 'contraction'],
      evaluate: (sv) => {
        if (sv.close.length < 252) return NO_HIT;
        const sl = sv.close.slice(-w);
        const hiW = Math.max(...sl);
        const loW = Math.min(...sl);
        const rangePct = loW > 0 ? (hiW / loW - 1) * 100 : 100;
        const hi52 = Math.max(...sv.close.slice(-252));
        const fromHi = hi52 > 0 ? (sv.lastClose / hi52 - 1) * 100 : -100;
        const vr = volRegimeRatio(sv.ret, w, 90);
        if (rangePct > 8 || fromHi < -10 || vr > 0.75) return NO_HIT;
        return hit(58 + (8 - rangePct) * 4 + (0.8 - vr) * 20, 2.5 + (8 - rangePct) * 0.2, `Range ${rangePct.toFixed(1)}% · ${fromHi.toFixed(1)}% off 52W`, `Tight ${w}D VCP coil (${rangePct.toFixed(1)}% band, vol ${(vr * 100).toFixed(0)}% of 90D) just ${Math.abs(fromHi).toFixed(1)}% below 52W high.`);
      },
    });
  }

  for (const w of [10, 20, 40, 60]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      add({
        id: `val_up_down_vol_ratio_${dir === 'bullish' ? 'up' : 'dn'}_${w}d`,
        name: `Institutional Up/Down Volume Asymmetry (${w}D ${dir === 'bullish' ? 'Accumulation' : 'Distribution'})`,
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        direction: dir,
        window: w,
        formula: dir === 'bullish' ? `UpVol(${w}D) / DownVol(${w}D) > 2.2×` : `DownVol(${w}D) / UpVol(${w}D) > 2.2×`,
        description: `Compares total volume traded on green sessions vs red sessions over ${w} days to expose sustained institutional flow.`,
        tags: ['up-down-volume', 'accumulation', 'distribution', 'institutional', dir],
        evaluate: (sv) => {
          if (sv.ret.length < w || sv.vol.length < w + 1) return NO_HIT;
          let upV = 0;
          let dnV = 0;
          const n = sv.ret.length;
          for (let i = n - w; i < n; i++) {
            const v = sv.vol[i + 1] || 0;
            if (sv.ret[i] > 0) upV += v;
            else if (sv.ret[i] < 0) dnV += v;
          }
          if (upV <= 0 || dnV <= 0) return NO_HIT;
          const ratio = dir === 'bullish' ? upV / dnV : dnV / upV;
          if (ratio < 2.2) return NO_HIT;
          return hit(48 + Math.min(48, (ratio - 1) * 18), dir === 'bullish' ? ratio : -ratio, `${dir === 'bullish' ? 'Up/Dn' : 'Dn/Up'} Vol ${ratio.toFixed(2)}×`, `${w}D ${dir === 'bullish' ? 'up-day' : 'down-day'} volume dominates ${ratio.toFixed(2)}× over opposite days.`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 60]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_efficiency_birth_${dir === 'bullish' ? 'up' : 'dn'}_${w}d`,
        name: `Kaufman Efficiency Trend Emergence (${w}D ${dir === 'bullish' ? 'Uptrend' : 'Downtrend'})`,
        family: 'VALUATION_EVENT',
        nature: 'regime',
        direction: dir,
        window: w,
        formula: `ER(${w}D) > 0.62 & Directional Move ${sign > 0 ? '> 0' : '< 0'}`,
        description: `Measures straight-line signal-to-noise efficiency (>0.62) indicating clean institutional trend persistence.`,
        tags: ['kaufman', 'efficiency', 'trend-birth', 'regime', dir],
        evaluate: (sv) => {
          if (sv.close.length < w + 2) return NO_HIT;
          const er = efficiencyRatio(sv.close, w);
          const chg = sv.close[sv.close.length - 1 - w] > 0 ? (sv.lastClose / sv.close[sv.close.length - 1 - w] - 1) * 100 : 0;
          if (er < 0.62 || chg * sign <= 3) return NO_HIT;
          return hit(50 + (er - 0.5) * 90, sign * er * 4, `ER = ${er.toFixed(2)} (${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%)`, `High ${w}D trend efficiency (${er.toFixed(2)}) with clean ${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% directional path.`);
        },
      });
    }
  }

  for (const w of [30, 60]) {
    for (const dir of ['bullish', 'bearish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        id: `val_skew_convex_${dir === 'bullish' ? 'up' : 'dn'}_${w}d`,
        name: `Return Convexity & Skewness Regime (${w}D ${dir === 'bullish' ? 'Positive Skew' : 'Negative Skew'})`,
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        direction: dir,
        window: w,
        formula: `Skew(${w}D) ${sign > 0 ? '> +1.1' : '< -1.1'} & ExcessKurt > 1.5`,
        description: `Detects asymmetric ${dir === 'bullish' ? 'right-tail upside convexity' : 'left-tail crash skew'} over ${w} sessions.`,
        tags: ['skewness', 'convexity', 'kurtosis', 'tail', dir],
        evaluate: (sv) => {
          if (sv.ret.length < w) return NO_HIT;
          const hm = higherMoments(sv.ret, w);
          if (hm.skew * sign < 1.1 || hm.kurt < 1.5) return NO_HIT;
          return hit(48 + Math.min(48, Math.abs(hm.skew) * 18 + hm.kurt * 3), hm.skew, `Skew ${hm.skew >= 0 ? '+' : ''}${hm.skew.toFixed(2)} · K=${hm.kurt.toFixed(1)}`, `${w}D distribution shows strong ${dir === 'bullish' ? 'upside' : 'downside'} asymmetry (skew ${hm.skew.toFixed(2)}, kurtosis ${hm.kurt.toFixed(1)}).`);
        },
      });
    }
  }

  return algos;
}

export const ALGO_LIBRARY: AlgoSpec[] = buildAlgoLibrary();
export const ALGO_BY_ID: Map<string, AlgoSpec> = new Map(ALGO_LIBRARY.map((a) => [a.id, a]));
