# STRATEGY.md — BTC Ledger trend bot

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY, each
quoted in BTC on 15-minute candles, over 288 steps (3 days). A buy or sell of
N% of total holdings fills at the next candle's open with a 0.3% fee. At the
end every position is force-sold at its latest close with the same fee.

Score = final BTC × (1 − worst drawdown), floored once from exact integers.
So a 5% gain with a 5% drawdown scores about the same as doing nothing — and
doing nothing is not an option for a prize: an entry with no filled trade
ranks below every entry that traded and takes no prize. The strategy must
therefore earn while keeping the equity curve shallow: gains matter, but
drawdown costs exactly as much as gains pay.

## What the practice window showed

On the kit's practice window (1–4 Dec 2026) all three assets rose 7–10%
against BTC, but choppily. The kit's momentum baseline (buy 20% on an up
candle, sell all on a down candle) scored 0.621 with 440 trades: it churned
itself to death on fees (0.23 BTC of fees) and a 21% drawdown. A slow
trend-follower does far better: it sits out the noise, rides the real moves,
and keeps drawdown near 3%.

## The rules

Per asset, on log closes:

- **Trend:** fast EMA 10 candles (2.5 h) vs slow EMA 36 candles (9 h).
  Enter when fast crosses above slow; exit when it crosses back below.
- **Entry size:** 50% of total holdings. With three assets this naturally
  caps at about two concurrent positions (the replay rejects a buy whose
  spend exceeds the BTC balance after pending buys).
- **Trailing stop:** sell everything if the close falls 5% below the
  highest close since entry. This cuts losers that the slow EMA would exit
  too late.
- **Warmup:** no entries for the first 48 steps (12 h). The slow EMA needs
  ~36 candles to settle; crossovers before that are noise. (Skipping the
  first 12 h also avoided the practice window's worst whipsaw patch.)
- **Endgame:** no new entries from step 279. An order decided on the last
  step never fills, and a late entry would be force-sold almost immediately
  for a fee.
- **Drawdown guard:** if total holdings fall 3% below their running peak,
  sell every held asset on its line that step and take no new entries for
  12 steps. This directly defends the score's (1 − D) factor.
- **Cooldown:** 4 steps after an exit before the same asset re-enters, to
  avoid buying straight back into a whipsaw.

Exits are always 100% of the position (sell pct 100 of holdings sells the
whole position). There is no take-profit: in a 3-day window the trend exit
and the trailing stop are the exits; capping winners hurt the practice
score in testing.

## What the bot knows (and does not)

The replay never tells the bot its balance. The bot therefore mirrors the
ledger from the lines alone, in exact BigInt arithmetic: BTC balance,
quantities, latest closes, pending orders. A pending order is settled when
the asset's next line arrives exactly one step later, at that candle's
open; a later line means the order died (no candle). A buy is only sent
when the mirror says the spend fits the balance after pending buys, and a
sell only when the mirror holds a position — so the bot never sends an
order the replay would reject for insufficient funds or no position.

The mirror is approximate in exactly one place: an order for asset X fills
before the next step's first line, but the bot only learns X's next open
when X's own line arrives, so for the first lines of a step the mirror
still shows the pre-fill balance for the other assets. The error is one
fill's fee plus one candle's move — well under 0.1% of holdings — and it
only affects sizing and the guard threshold, never correctness of the
answers.

## Practice results (kit's dev data, `grade-local --driver process`)

| bot | score (BTC) | final (BTC) | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| hold (never trades) | 1.0000 | 1.0000 | 0 | 0 |
| momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
| **this bot** | **1.0106** | **1.0518** | **3.91%** | **20** |

Split-half check (each half replayed standalone): first half 0.965, second
half 1.052 — the strategy loses a little in choppy markets and wins in
trending ones, which is the expected profile of a trend-follower. Neighbour
parameter sets (fast 8–12, slow 30–48, buy 40–50%, stop 5–15%) all score
0.98–1.01, so the result is not a knife-edge fit to one parameter.

## Honest limits

- The final window (11–14 Dec) is different days with a different regime.
  Nothing about the practice window guarantees the final one trends; in a
  flat or falling market this bot mostly sits in BTC and scores near 1.0.
- With ~5,800 entries and 3 paid places, the win chance is low. This bot
  is built to be a solid, principled entry — not a promised win.
