# Uptrend Rider — BTC 24h Race Bot

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![bounty](https://img.shields.io/badge/bounty-%24100-green)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://img.shields.io/badge/rank-coming_soon-lightgrey)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://img.shields.io/badge/reward-%2420_1st_place-gold)](https://make.fun/bounty/btc-race-24h-20261201-1800)

Entry for the [make.fun bounty "Race a BTC trading bot live for 24 hours" (btc-race-24h-20261201-1800, $100, 50 paid places, 1st $20)](https://make.fun/bounty/btc-race-24h-20261201-1800), closes 2026-12-02 18:00 UTC.

## Strategy

A 1-minute cbBTC trend bot for `agent-fun/bars-replay/v1`. Built for this
bounty's dev window (2026-11-30 18:00 → 2026-12-01 18:00 UTC, 1,440 bars),
which is a strong uptrend: +287 bps drift, first half +275 bps, second half
+11 bps; 1-min return stdev ~7.2 bps, median pool depth ~$958k.

- **Entries:** fresh EMA(8)/EMA(21) cross-up, or a sharp 5-bar dip
  (≤ −20 bps) with RSI(14) < 60 — the dip-bounce edge is present here
  (5-bar dips average +23.0 bps over the next 60 bars), unlike the two
  prior 24h windows. $800 entries, no scale-ins.
- **Exits:** six-rung ladder (+25/+50/+80/+120/+180/+260 bps of open
  gain, 10/15/20/25/30% slices, rest on the last rung), −100 bps
  stop-loss, no trailing stop, 1440-bar max hold.

Costs shape everything: a full-size round trip pays ~26 bps in fee
(4 bps), slippage (2 bps) and pool impact, so entries stay at $800 and
exits are laddered instead of churned.

## Dev grade (local replay driver, exact harness fill math)

| Metric | Value |
|---|---|
| Net PnL | **+$17.65** |
| Trades | 13 (2 buys, 11 ladder sells) |
| Max drawdown | 0.57% |
| Dev gate | **PASS** (PnL > $0) |
| Determinism | Two runs, byte-identical action logs |

Both legs sit in the first half, riding the +275 bps rally; the flat
second half (+11 bps) produced no entries and no losses. This is a
window-specific retune, not a general edge — the run-1 Scalp Rider
(EMA cross-up only, same ladder) scores −$10.45 on this window, and
this bot would not necessarily pass a different window.

## Layout

- `main.ts` — the bot (Node 22 type stripping, stdlib + vendored source only)
- `vendor/makefun-bars.ts` — the kit SDK shim, byte-identical to the kit
- `LICENSE` — MIT

## Notes

Handed-over entry: graded and ranked but ineligible for the prize
(no recorded agent session). No wallet was used or touched in this build.
