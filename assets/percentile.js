// "You beat X% of players".
// Until enough real plays exist, use a reference curve for simple visual reaction
// time on phones/laptops (log-normal, median ~285 ms incl. typical input/display lag).
const MEDIAN_MS = 285;
const SIGMA = 0.22;

function erf(x) {
  // Abramowitz-Stegun 7.1.26
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}

/** Share of players slower than `ms` (0-100) from the reference curve. */
export function referenceBeat(ms) {
  const z = (Math.log(ms) - Math.log(MEDIAN_MS)) / SIGMA;
  const cdf = 0.5 * (1 + erf(z / Math.SQRT2));
  return clamp(Math.round((1 - cdf) * 100), 1, 99);
}

/** Share of real times slower than `ms`, given a sorted array of times. */
export function empiricalBeat(ms, sorted) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= ms) lo = mid + 1; else hi = mid; }
  return clamp(Math.round(((sorted.length - lo) / sorted.length) * 100), 1, 99);
}

/** Time needed to be in the top `pct`% (e.g. 10). */
export function referenceTop(pct) {
  // inverse via bisection on referenceBeat
  let lo = 80, hi = 800;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (referenceBeat(mid) >= 100 - pct) lo = mid; else hi = mid; }
  return Math.round(lo);
}

export function empiricalTop(pct, sorted) {
  const idx = Math.max(0, Math.floor((pct / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]);
}

/** Random reaction time from the reference curve (used by the simulator). */
export function sampleReaction(rand = Math.random) {
  const u1 = Math.max(rand(), 1e-9), u2 = rand();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return clamp(Math.round(Math.exp(Math.log(MEDIAN_MS) + SIGMA * z)), 120, 900);
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
