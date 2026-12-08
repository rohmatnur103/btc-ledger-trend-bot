// BTC Ledger trend bot: EMA-crossover trend following on 15-minute candles
// quoted in BTC, with a trailing stop and an equity drawdown guard.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. Deterministic: no randomness,
//     no clock, no network; the same lines always give the same answers.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Per asset, log-price EMAs: fast 10 candles (2.5 h), slow 36 (9 h).
//     Buy 50% of total holdings when the fast EMA is above the slow EMA and
//     the bot holds none of that asset; sell everything when the fast EMA
//     falls back below the slow EMA, or when the close falls 5% below the
//     highest close since entry (trailing stop).
//   - No new entries for the first 48 steps (12 h): the slow EMA needs time
//     to settle, and early crossovers are noise. No new entries from step 279
//     (an order decided on the last steps cannot fill, or fills into the
//     forced closing sale).
//   - Drawdown guard: if total holdings fall 3% below their peak, sell every
//     held asset on its line that step and take no new entries for 12 steps.
//     The score is final BTC times (1 - worst drawdown), so protecting the
//     peak is worth as much as gaining.
//   - A buy is only sent when the bot's own ledger mirror says the spend
//     fits the BTC balance after pending buys, and a sell only when the
//     mirror holds a position: orders the replay would reject are never sent.
//
// The ledger mirror: the bot never sees its balance, so it replays the
// market rules from the lines alone. Amounts are exact BigInts (pBTC);
// only log prices and EMAs are floats. A pending order is settled when the
// asset's next line arrives exactly one step later, at that candle's open;
// a later line means the order died (no candle) and nothing changed. This
// mirrors LedgerEngine: buy spend floor(E*pct/100), 0.3% fee, fill at the
// next open; sell quantity from floor(E*pct/100) at the latest close, or the
// whole position when that is as much or more.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9_970n; // afterFee(x) = x * 9970 / 10000
const FEE_DEN = 10_000n;
const HOLD = { action: 'hold' } as const;

// Strategy parameters (chosen on the kit's practice window; see STRATEGY.md).
const FAST_N = 10; // fast EMA, candles
const SLOW_N = 36; // slow EMA, candles
const BUY_PCT = 50; // percent of total holdings per entry
const STOP = 0.05; // trailing stop: 5% below the peak close since entry
const DD_GUARD = 3; // drawdown guard: 3% below peak equity
const DD_PAUSE = 12; // steps with no new entries after the guard fires
const COOLDOWN = 4; // steps after an exit before the same asset re-enters
const WARMUP = 48; // steps before the first entry (slow EMA settling)
const LAST_BUY_STEP = 279; // no new entries from this step (of 288)

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

type Pending = { side: 'buy' | 'sell'; amount: bigint; t: number };

/** The bot's mirror of its own ledger: balance, quantities, latest closes. */
class Mirror {
  btc: bigint = START_PBTC;
  qty = new Map<string, bigint>();
  latest = new Map<string, bigint>();
  pending = new Map<string, Pending>();
  held = new Map<string, boolean>();

  /** Settle this asset's pending order if it filled at this candle's open. */
  settle(asset: string, t: number, open: bigint): void {
    const p = this.pending.get(asset);
    if (p === undefined) return;
    this.pending.delete(asset);
    if (t !== p.t + STEP_MS) return; // died: no candle at the next step
    if (p.side === 'buy') {
      const q = (afterFee(p.amount) * PBTC) / open;
      if (q > 0n) {
        this.btc -= p.amount;
        this.qty.set(asset, (this.qty.get(asset) ?? 0n) + q);
        this.held.set(asset, true);
      }
    } else {
      this.btc += afterFee(value(p.amount, open));
      const left = (this.qty.get(asset) ?? 0n) - p.amount;
      this.qty.set(asset, left);
      this.held.set(asset, left > 0n);
    }
  }

  /** Total holdings: BTC plus every position at its latest close, no fee. */
  equity(): bigint {
    let e = this.btc;
    for (const [a, q] of this.qty) {
      if (q > 0n) e += value(q, this.latest.get(a) ?? 0n);
    }
    return e;
  }

  /** Record a buy if the spend fits the balance after pending buys. */
  tryBuy(asset: string, t: number, pct: number): object | null {
    const spend = (this.equity() * BigInt(pct)) / 100n;
    let waiting = 0n;
    for (const p of this.pending.values()) if (p.side === 'buy') waiting += p.amount;
    if (spend > this.btc - waiting) return null;
    this.pending.set(asset, { side: 'buy', amount: spend, t });
    return { action: 'buy', pct };
  }

  /** Record a sell of pct of holdings (or the whole position) if any is held. */
  trySell(asset: string, t: number, close: bigint, pct: number): object | null {
    const want = (this.equity() * BigInt(pct)) / 100n;
    const p = this.pending.get(asset);
    const selling = p !== undefined && p.side === 'sell' ? p.amount : 0n;
    const left = (this.qty.get(asset) ?? 0n) - selling;
    if (left <= 0n) return null;
    let q = (want * PBTC) / close;
    if (q === 0n) return null;
    if (q > left) q = left;
    this.pending.set(asset, { side: 'sell', amount: q, t });
    return { action: 'sell', pct };
  }
}

interface AssetState {
  emaFast: number | null;
  emaSlow: number | null;
  n: number;
  peakSinceEntry: number;
  lastExitStep: number;
}

const ema = (prev: number | null, x: number, n: number): number => {
  const k = 2 / (n + 1);
  return prev === null ? x : prev + k * (x - prev);
};

// ---- Bot state ---------------------------------------------------------------

const mirror = new Mirror();
const states = new Map<string, AssetState>();
let peakEquity = START_PBTC;
let flatUntil = -1;
let liquidateStep = -1;
let lastT: number | null = null;
let step = -1;

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { emaFast: null, emaSlow: null, n: 0, peakSinceEntry: 0, lastExitStep: -1e9 };
    states.set(asset, s);
  }
  return s;
}

/**
 * The decision for one candle line. A line that cannot be read (never sent by
 * the replay: not JSON, a price that is not a U64 decimal of at most 20
 * digits) is answered hold, so the bot stays in lockstep whatever comes.
 */
function decide(line: string): object {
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
  const a = asset as string;
  const tt = t as number;
  if (lastT === null || tt !== lastT) {
    step += 1;
    lastT = tt;
  }
  const o = BigInt(open);
  const k = BigInt(close);
  const st = stateFor(a);
  mirror.latest.set(a, k);
  mirror.settle(a, tt, o);
  const e = mirror.equity();
  if (e > peakEquity) peakEquity = e;

  // Drawdown guard: 3% below peak equity -> sell every held asset on its
  // line this step, then no new entries for DD_PAUSE steps.
  if (e * 100n < peakEquity * BigInt(100 - DD_GUARD)) {
    liquidateStep = step;
    flatUntil = step + DD_PAUSE;
    peakEquity = e;
  }
  if (liquidateStep === step && (mirror.held.get(a) ?? false)) {
    const d = mirror.trySell(a, tt, k, 100);
    if (d !== null) {
      st.lastExitStep = step;
      return d;
    }
    return HOLD;
  }

  const logClose = Math.log(Number(k));
  st.n += 1;
  st.emaFast = ema(st.emaFast, logClose, FAST_N);
  st.emaSlow = ema(st.emaSlow, logClose, SLOW_N);
  if (st.n < SLOW_N + 2) return HOLD;
  if (st.emaFast === null || st.emaSlow === null) return HOLD;

  if (mirror.held.get(a) ?? false) {
    if (logClose > st.peakSinceEntry) st.peakSinceEntry = logClose;
    // Trailing stop: 5% below the highest close since entry.
    if (logClose < st.peakSinceEntry + Math.log(1 - STOP)) {
      const d = mirror.trySell(a, tt, k, 100);
      if (d !== null) {
        st.lastExitStep = step;
        return d;
      }
      return HOLD;
    }
    // Trend flip: fast EMA back below the slow EMA.
    if (st.emaFast < st.emaSlow) {
      const d = mirror.trySell(a, tt, k, 100);
      if (d !== null) {
        st.lastExitStep = step;
        return d;
      }
      return HOLD;
    }
    return HOLD;
  }

  // Flat: enter on an uptrend, once the warmup is over and the guard is not
  // pausing entries, with a short cooldown after an exit.
  if (step >= LAST_BUY_STEP || step < flatUntil || step < WARMUP) return HOLD;
  if (step - st.lastExitStep < COOLDOWN) return HOLD;
  if (st.emaFast > st.emaSlow) {
    const d = mirror.tryBuy(a, tt, BUY_PCT);
    if (d !== null) {
      st.peakSinceEntry = logClose;
      return d;
    }
  }
  return HOLD;
}

// ---- Main loop: one answer line per input line, in lockstep -----------------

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
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
