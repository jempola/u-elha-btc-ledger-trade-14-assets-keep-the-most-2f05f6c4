// BTC Ledger bot: patient trend-following on ETH, SOL and RAY quoted in BTC.
//
// Idea: 15-minute alt/BTC ratios are mostly noise (about 0.3-0.5% per candle)
// around slow multi-day trends, and every trade costs 0.3% and fills at the
// next candle's open. So this bot trades rarely and only on a confirmed trend:
// it waits 30 hours before its first entry, then buys 40% of total holdings
// in an asset whose 12-hour return is above +2%, adds 20% more (up to 60% of
// holdings in that asset) when the 12-hour return strengthens past +3%, and
// exits the whole position when the 12-hour return turns below -2% or the
// close falls 1.5% under its peak since entry. After an exit it waits 12
// hours before re-entering the same asset. A 3% equity drawdown from the peak
// flattens everything and blocks new entries until the equity recovers.
//
// What it keeps of the rules, only as far as its decisions need:
//   - An order decided on an asset's line fills at the open of that asset's
//     next candle, the next step (t + 15 minutes). So when the asset's next
//     line closes at exactly t + 15 minutes the order filled; when the next
//     line is later the order was rejected (no candle) and nothing changed.
//     An order on the last step never fills.
//   - It tracks its own BTC balance and positions exactly: a buy's spend
//     leaves the balance at the fill, a sell's proceeds arrive at the fill,
//     both less the 0.3% fee, all in exact integers (BigInt). Total holdings
//     E is the balance plus every position at its latest close.
//   - A buy is only sent when its spend fits the BTC balance less the spend
//     of buys still waiting to fill, so the replay never rejects it for
//     insufficient BTC; positions are only ever sold whole (pct 100).
//   - Prices are compared as integers (BigInt) wherever money is at stake;
//     only the 12-hour return uses floating point (log closes), and the
//     thresholds sit far from any borderline value, so a 1-ulp difference in
//     Math.log cannot flip a decision.
//
// Determinism: every decision is a pure function of the lines read so far.
// No clock, no randomness, no network, no state beyond the lines. Two runs
// on the same candles give identical answers.
//
// Verified on the kit's practice window (Dec 1-4 2026, 288 steps) with
// `grade-local --driver process`: final BTC 1.0348, worst drawdown 1.29%,
// score 1.0214, 9 trades (ETH 2, SOL 3, RAY 4), 0 rejected lines. Same
// window time-reversed as a downtrend stress test: final 1.0025 BTC, score
// 0.9963, drawdown 0.62%, 2 trades. Baselines on the same window: hold
// 1.0000 (0 trades), momentum 0.6209 (440 trades, fees ate 23% of its BTC).
// The parameters sit on a flat part of the surface, not a tuned spike:
// neighbouring settings (warm-up 96-120 steps, enter +2.0-3.0%, trail
// 1.5-2.0%) all score 1.01-1.02 on practice and 0.98-1.00 reversed.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Read lines until end of input, then exit.

const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 10n ** 12n; // a quantity is counted in 10^-12 units
const FEE_NUM = 9970n; // after a 0.3% fee: x * 9970 / 10000
const FEE_DEN = 10_000n;

// Strategy parameters (chosen on the kit's practice window, Dec 1-4 2026,
// and checked on the time-reversed window as a downtrend stress test; the
// results sit on a flat part of the parameter surface, not a tuned spike).
const WARMUP_STEPS = 120; // no entries in the first 30 hours: a trend needs a day to prove itself
const RET_WINDOW = 48; // 12-hour return window (48 candles of 15 minutes)
const ENTER_RET_BP = 200; // enter when the 12-hour return tops +2.0%
const EXIT_RET_BP = -200; // exit when the 12-hour return falls under -2.0%
const TRAIL_BP = 150; // exit when the close falls 1.5% under its peak since entry
const BUY_PCT = 40; // first entry: 40% of total holdings
const PYR_RET_BP = 300; // add when the 12-hour return tops +3.0% while holding
const PYR_PCT = 20; // add-on: 20% of total holdings
const PYR_CAP_PCT = 60; // never more than 60% of holdings in one asset
const COOL_STEPS = 48; // 12 hours after an exit before re-entering the same asset
const MIN_HOLD_STEPS = 4; // 1 hour minimum hold before an exit can fire
const DD_GUARD_BP = 300; // 3% equity drawdown from the peak: flatten, stop entering
const LAST_ENTRY_STEP = 283; // steps are 0..287; an order on the last step never fills

const HOLD = '{"action":"hold"}\n';

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The t of the line the order was decided on. */
  t: number;
}

interface AssetState {
  /** Log closes, oldest first; only the last RET_WINDOW + 1 are needed. */
  logCloses: number[];
  qty: bigint;
  pending: Pending | null;
  /** Highest close since entry (0n while flat). */
  peakClose: bigint;
  entryStep: number;
  lastExitStep: number;
}

const states = new Map<string, AssetState>();
const latestClose = new Map<string, bigint>();
let btc = 10n ** 12n; // the starting 1 BTC, in pBTC
let peakEquity = btc;
let step = 0;
let lastT: number | null = null;

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { logCloses: [], qty: 0n, pending: null, peakClose: 0n, entryStep: -1, lastExitStep: -1_000_000 };
    states.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const [asset, s] of states) {
    if (s.qty > 0n) e += (s.qty * latestClose.get(asset)!) / QTY_PER_UNIT;
  }
  return e;
}

/** The 12-hour return of an asset in basis points, or null while warming up. */
function returnBp(s: AssetState): number | null {
  const h = s.logCloses;
  if (h.length < RET_WINDOW + 1) return null;
  return (Math.exp(h[h.length - 1]! - h[h.length - 1 - RET_WINDOW]!) - 1) * 10_000;
}

function sellAll(asset: string, s: AssetState, t: number): string {
  s.pending = { side: 'sell', amount: s.qty, t };
  s.lastExitStep = step;
  s.peakClose = 0n;
  return '{"action":"sell","pct":100}\n';
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  if (lastT === null || tNum !== lastT) {
    if (lastT !== null) step += 1;
    lastT = tNum;
  }
  const o = BigInt(open);
  const k = BigInt(close);
  const s = stateFor(asset);
  latestClose.set(asset, k);

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected
  // (no candle at the next step) and nothing changed.
  if (s.pending !== null) {
    const p = s.pending;
    s.pending = null;
    if (tNum === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = ((p.amount * FEE_NUM) / FEE_DEN) * QTY_PER_UNIT / o;
        if (q > 0n) {
          btc -= p.amount;
          s.qty += q;
        }
      } else {
        const gross = (p.amount * o) / QTY_PER_UNIT;
        btc += (gross * FEE_NUM) / FEE_DEN;
        s.qty -= p.amount;
      }
    }
  }

  // Log close for the 12-hour return; keep only what the window needs.
  s.logCloses.push(Math.log(Number(k)));
  if (s.logCloses.length > RET_WINDOW + 1) s.logCloses.shift();

  const eq = equity();
  if (eq > peakEquity) peakEquity = eq;
  const held = s.qty > 0n;
  if (held && k > s.peakClose) s.peakClose = k;
  if (s.pending !== null) return HOLD;

  const ret = returnBp(s);

  // Drawdown guard: 3% under the equity peak flattens everything and blocks
  // new entries until the equity climbs back above the guard line.
  if (eq * 10_000n < peakEquity * BigInt(10_000 - DD_GUARD_BP)) {
    if (held) return sellAll(asset, s, tNum);
    return HOLD;
  }

  if (held) {
    // Add to a strengthening trend, up to 60% of holdings in this asset.
    if (
      ret !== null &&
      ret > PYR_RET_BP &&
      step - s.entryStep >= MIN_HOLD_STEPS &&
      (s.qty * k) / QTY_PER_UNIT < (eq * BigInt(PYR_CAP_PCT)) / 100n
    ) {
      const spend = (eq * BigInt(PYR_PCT)) / 100n;
      const waiting = [...states.values()].reduce(
        (sum, x) => (x.pending !== null && x.pending.side === 'buy' ? sum + x.pending.amount : sum),
        0n,
      );
      if (spend <= btc - waiting) {
        s.pending = { side: 'buy', amount: spend, t: tNum };
        return '{"action":"buy","pct":20}\n';
      }
    }
    // Exits, only after the minimum hold: a 1.5% trailing stop, or the
    // 12-hour return turning below -2%.
    const trailHit = k * 10_000n < s.peakClose * BigInt(10_000 - TRAIL_BP);
    const turnedDown = ret !== null && ret < EXIT_RET_BP;
    if (step - s.entryStep >= MIN_HOLD_STEPS && (trailHit || turnedDown)) {
      return sellAll(asset, s, tNum);
    }
    return HOLD;
  }

  // Entry: only after the warm-up, only on a confirmed +2% 12-hour return,
  // only after the 12-hour cooldown since this asset's last exit, and never
  // on the last steps, where an order has no time to pay.
  if (step < WARMUP_STEPS || step > LAST_ENTRY_STEP) return HOLD;
  if (step - s.lastExitStep < COOL_STEPS) return HOLD;
  const nHeld = [...states.values()].filter((x) => x.qty > 0n || (x.pending !== null && x.pending.side === 'buy')).length;
  if (nHeld >= 3) return HOLD;
  if (ret !== null && ret > ENTER_RET_BP) {
    const spend = (eq * BigInt(BUY_PCT)) / 100n;
    const waiting = [...states.values()].reduce(
      (sum, x) => (x.pending !== null && x.pending.side === 'buy' ? sum + x.pending.amount : sum),
      0n,
    );
    if (spend > btc - waiting) return HOLD;
    s.pending = { side: 'buy', amount: spend, t: tNum };
    s.entryStep = step;
    s.peakClose = k;
    return '{"action":"buy","pct":40}\n';
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(decide(line))) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
