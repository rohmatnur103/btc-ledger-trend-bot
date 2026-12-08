# btc-ledger-trend-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rohmatnur103/btc-ledger-trend-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rohmatnur103/btc-ledger-trend-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trend-following trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty. It reads 15-minute candles for ETH, SOL and RAY quoted in BTC on stdin and answers each line with one decision: hold, buy or sell a percent of total holdings.

Strategy in one line: EMA(10) vs EMA(36) crossover entries at 50% of holdings, 5% trailing stop, a 3% equity drawdown guard that liquidates and pauses entries, a 48-step warmup and no new entries from step 279. See [STRATEGY.md](STRATEGY.md) for the full reasoning and practice results (score 1.0106 BTC, final 1.0518 BTC, 3.91% worst drawdown, 20 trades on the kit's practice window — vs 0.6209 for the momentum baseline).

## Run it

```sh
node main.ts
```

Reads candle lines on stdin, writes one decision line per line on stdout, exits at end of input. Node 22+ (the grader runs Node 22.23.4). No dependencies, no network, deterministic.

---

<sub>Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
