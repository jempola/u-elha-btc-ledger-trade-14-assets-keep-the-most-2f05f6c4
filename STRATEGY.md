# STRATEGY.md — BTC Ledger bot

## The game in one paragraph

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against
BTC on 15-minute candles. Every trade costs 0.3% and fills at the next
candle's open, every trade must be 20–100% of total holdings, and the score
is final BTC × (1 − worst drawdown). So a trade is only worth making when
the expected move is clearly bigger than the 0.6% round-trip fee plus the
fill lag, and a drawdown costs score even if the price later recovers.

## What the data says

On the practice window (1–4 Dec 2026) the three assets each rose 7–10%
against BTC over three days, but with about 0.3–0.5% of noise per 15-minute
candle — roughly 3% of noise per day. A bot that trades on every candle
(the kit's momentum baseline) makes 440 trades, pays 23% of its BTC in
fees, and scores 0.62. A bot that simply buys and holds one asset scores
1.03–1.07 in this window, but loses 0.79–0.83 on the time-reversed window
(a downtrend of the same shape). The edge is in riding a real trend while
refusing to trade the chop.

## The rules

1. **Wait 30 hours before the first entry.** A 12-hour return needs 48
   closes, and a trend needs a day to prove it is a trend and not a bounce.
   Entries before that lost money on the practice window.
2. **Enter only on a confirmed trend.** Buy 40% of total holdings in an
   asset whose 12-hour return is above +2.0%. No entry on a single candle's
   direction, no entry on a hunch.
3. **Add to winners, never to losers.** While holding, if the 12-hour
   return strengthens past +3.0%, buy another 20% of holdings, up to 60%
   of holdings in that one asset.
4. **Exit on a real reversal, not on noise.** Sell the whole position when
   the 12-hour return turns below −2.0%, or when the close falls 1.5%
   under its peak since entry (a trailing stop wide enough to survive a
   normal day's noise, tight enough to cut a real reversal). At least one
   hour must pass after entry before an exit can fire.
5. **Cool off after an exit.** 12 hours before re-entering the same asset,
   so a whipsaw cannot make the bot buy back the position it just sold.
6. **Drawdown guard.** If total equity falls 3% under its peak, sell
   everything and stop entering until equity climbs back above the guard
   line. The score multiplies by (1 − drawdown), so protecting the peak
   is worth as much as gaining BTC.
7. **No late entries.** No new position in the last four steps, where an
   order has no time to pay for its fee.

## Bookkeeping

The bot tracks its own BTC balance and positions exactly, in integers:
a buy's spend leaves the balance at the fill, a sell's proceeds arrive at
the fill, both less the 0.3% fee. It only sends a buy whose spend fits the
BTC balance less the spend of buys still waiting to fill, so the replay
never rejects it, and it only ever sells a whole position (pct 100). An
order decided on an asset's line fills at that asset's next candle's open;
if the next line is later than one step, the order was rejected and the
bot's books stay unchanged.

## Determinism

Every decision is a pure function of the candle lines read so far. No
clock, no randomness, no network, no state beyond the lines. Two runs on
the same candles give identical answers.

## Practice results (kit's `grade-local`, process driver)

- Final BTC: 1.0348 (1,034,778,752,456 pBTC)
- Worst drawdown: 1.29% (12,899 ppm)
- Score: 1.0214 (1,021,431,102,540 pBTC)
- Trades: 9 (ETH 2, SOL 3, RAY 4), fees 0.0110 BTC, 0 rejected lines
- Baselines on the same window: hold 1.0000 (0 trades), momentum 0.6209
  (440 trades). Buy-and-hold of a single asset: ETH 1.0689, RAY 1.0404,
  SOL 1.0261 — higher here, but 0.79–0.83 on the time-reversed window.
- Downtrend stress test (practice window time-reversed): final 1.0025 BTC,
  score 0.9963, drawdown 0.62%, 2 trades — the bot stays almost flat
  instead of riding a falling market down.
