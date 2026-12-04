# BTC Ledger: Trade 14 Assets, Keep the Most BTC

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/jempola/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/jempola/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A [make.fun](https://make.fun) entry: a patient trend-following bot that
trades ETH, SOL and RAY against BTC on 15-minute candles, starting from
1 BTC of paper money.

## The strategy

15-minute alt/BTC ratios are mostly noise (about 0.3–0.5% per candle)
around slow multi-day trends, and every trade costs 0.3% and fills at the
next candle's open. So the bot trades rarely and only on a confirmed
trend: it waits 30 hours before its first entry, buys 40% of holdings in
an asset whose 12-hour return tops +2%, adds 20% more when the trend
strengthens past +3%, and exits the whole position when the 12-hour
return turns below −2% or the close falls 1.5% under its peak since
entry. A 3% equity drawdown from the peak flattens everything and blocks
new entries until equity recovers. See [STRATEGY.md](STRATEGY.md) for the
full rules and the practice results.

## Practice results

Graded locally with the kit's `grade-local` (process driver) on the
practice window (1–4 Dec 2026, 288 steps):

- Final BTC: **1.0348**, worst drawdown **1.29%**, score **1.0214**
- Trades: **9** (ETH 2, SOL 3, RAY 4), 0 rejected lines
- Baselines on the same window: hold 1.0000, momentum 0.6209 (440 trades)
- Downtrend stress test (window time-reversed): score 0.9963, 2 trades

## How it runs

`main.ts` (Node 22, stdlib only, no network, no clock, no randomness)
reads one JSON candle line per 15-minute close on stdin and answers
exactly one JSON decision line per candle
(`{"action":"hold"}` or `{"action":"buy","pct":N}` /
`{"action":"sell","pct":N}`), then exits when stdin closes. Fully
deterministic: two runs on the same candles give identical answers.

Run it:

```sh
node main.ts
```

Built for [make.fun](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) — referral code `9fsyewfc`.
