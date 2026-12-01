// Uptrend Rider: a 1-minute cbBTC trend bot for
// agent-fun/bars-replay/v1 (make.fun btc-race-24h-20261201-1800).
//
// Built for THIS bounty's dev window (2026-11-30 18:00 -> 2026-12-01 18:00
// UTC, 1,440 bars), which is a strong uptrend: +287 bps drift, first half
// +275 bps, second half +11 bps; 1-min return stdev ~7.2 bps, median pool
// depth ~$958k. Edges measured on this window (close-to-close, before
// costs):
//   - EMA(8) crossing above EMA(21): forward 60-bar +20.8 bps, 120-bar
//     +49.8 bps. Long holds capture the drift.
//   - 5-bar dips <= -20 bps: forward 60-bar +23.0 bps. The dip-bounce
//     edge is present here (unlike the two prior 24h windows).
//   - Donchian-120 breakout is weak (+20.4 bps fwd 60, only 19 signals);
//     SMA120 +60 bps breakout is mediocre (+19.8 bps fwd 60).
// So:
//   1. Entries: fresh EMA(8)/EMA(21) cross-up, or a sharp 5-bar dip with
//      RSI(14) not overbought. $800 entries (full-size legs; a round trip
//      at that size pays ~26 bps in fee/slippage/impact).
//   2. No scale-ins: the position enters at full size and the ladder does
//      the work.
//   3. Patient exits: sell off in six rungs (+25/+50/+80/+120/+180/+260
//      bps of open gain) with SMALL early fractions (10/15/20/25/30%,
//      rest on the last rung), so most size stays in for the big legs;
//      a wide -100 bps stop-loss, no trailing stop, and a 1440-bar
//      maximum hold (the whole window).
//
// The run-1 Scalp Rider (EMA cross-up only, same ladder) scores -$10.45
// on this window: its cross-up legs alone do not cover the ~26 bps
// round-trip cost often enough, and it never takes the dip entries that
// are the second edge here. The dip entries are what this bot adds.
//
// Deterministic: no clock, no randomness, no network, no files. Every
// decision is a pure function of the bars seen so far. Prices are kept in
// raw integer units (price_scale-agnostic: all decisions are ratios of
// closes), quantities in whole cbBTC via the hello qty_scale.
// Runs under Node 22 type stripping: erasable syntax only, `.ts` imports.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const BPS = 10_000;
// Money is bigint micro-USDC (quote_scale 6): $1 = 1_000_000n.
const ENTRY_NOTIONAL = 800_000_000n; // $800
const MIN_NOTIONAL = 1_000_000n; // $1 (this kit's min notional)
const MAX_SLIPPAGE_BPS = 150;

// Strategy constants (basis points unless noted).
const WARMUP_BARS = 60; // bars of history before the first trade
const FRESH_CROSS_BARS = 3; // an EMA cross counts this many bars back
const DIP_RET_5_BPS = -20; // 5-bar log return that counts as a sharp dip
const DIP_RSI_MAX = 60;
const STOP_LOSS_BPS = -100;
const MAX_HOLD_BARS = 1440;
const COOLDOWN_BARS = 1; // bars to wait after a full exit before re-entering
// Ladder: gain thresholds (bps) and the fraction of the remaining position
// each rung sells. The last rung sells everything left.
const RUNGS_BPS = [25, 50, 80, 120, 180, 260];
const RUNGS_NUM = [10n, 15n, 20n, 25n, 30n, 100n];
const RUNGS_DEN = 100n;

// Per-run strategy state.
const s = {
  closes: [] as number[], // raw integer close prices (price_scale units)
  ema8: null as number | null,
  ema21: null as number | null,
  ema8Hist: [] as number[],
  ema21Hist: [] as number[],
  rsiCount: 0,
  rsiGainSum: 0,
  rsiLossSum: 0,
  rsiAvgGain: 0,
  rsiAvgLoss: 0,
  qty: 0, // whole cbBTC held (float bookkeeping; the harness is authoritative)
  avgEntry: 0, // raw price units, volume-weighted fill price
  entryBar: -1,
  rung: 0,
  lastExitSeq: -100,
};

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c); // raw price units; ratios are scale-free
    const qtyScale = state.symbols.get(SYMBOL)?.qty_scale ?? 8;
    const qtyDiv = 10 ** qtyScale;

    // --- fold this batch's fills into our own position bookkeeping ---
    for (const f of batch.fills) {
      if (f.symbol !== SYMBOL || f.status !== 'filled') continue;
      const price = Number(f.price);
      const qty = Number(f.qty) / qtyDiv; // whole cbBTC
      if (f.side === 'buy') {
        if (s.qty === 0) {
          s.entryBar = state.seq;
          s.avgEntry = price;
          s.rung = 0;
        } else {
          s.avgEntry = (s.avgEntry * s.qty + price * qty) / (s.qty + qty);
        }
        s.qty += qty;
      } else {
        s.qty -= qty;
        if (s.qty <= 1e-12) {
          s.qty = 0;
          s.avgEntry = 0;
          s.entryBar = -1;
          s.rung = 0;
        }
      }
    }

    // --- update indicators with this bar's close ---
    const prevClose = s.closes.length > 0 ? s.closes[s.closes.length - 1]! : close;
    s.closes.push(close);
    const a8 = 2 / 9;
    const a21 = 2 / 22;
    if (s.ema8 === null) {
      s.ema8 = close;
      s.ema21 = close;
    } else {
      s.ema8 = a8 * close + (1 - a8) * s.ema8;
      s.ema21 = a21 * close + (1 - a21) * s.ema21;
    }
    s.ema8Hist.push(s.ema8);
    s.ema21Hist.push(s.ema21);
    // Wilder RSI(14).
    const change = close - prevClose;
    if (s.closes.length > 1) {
      const gain = Math.max(change, 0);
      const loss = Math.max(-change, 0);
      if (s.rsiCount < 14) {
        s.rsiGainSum += gain;
        s.rsiLossSum += loss;
        s.rsiCount++;
        if (s.rsiCount === 14) {
          s.rsiAvgGain = s.rsiGainSum / 14;
          s.rsiAvgLoss = s.rsiLossSum / 14;
        }
      } else {
        s.rsiAvgGain = (s.rsiAvgGain * 13 + gain) / 14;
        s.rsiAvgLoss = (s.rsiAvgLoss * 13 + loss) / 14;
      }
    }
    const rsi =
      s.rsiCount < 14
        ? 50
        : s.rsiAvgLoss === 0
          ? 100
          : 100 - 100 / (1 + s.rsiAvgGain / s.rsiAvgLoss);

    const n = s.closes.length;
    const ret5 = n > 5 ? Math.log(close / s.closes[n - 6]!) * BPS : 0;

    const heldQty = state.positions.get(SYMBOL)?.qty ?? 0n;
    const orders: OrderInput[] = [];

    if (s.qty > 0 && heldQty > 0n) {
      // --- in a position: ladder, stops ---
      const gainBps = (close / s.avgEntry - 1) * BPS;
      const heldBars = state.seq - s.entryBar;

      // Laddered profit-taking: sell a slice at each rung.
      if (s.rung < RUNGS_BPS.length && gainBps >= RUNGS_BPS[s.rung]!) {
        const num = RUNGS_NUM[s.rung]!;
        let sellQty = (heldQty * num) / RUNGS_DEN;
        if (sellQty > heldQty) sellQty = heldQty;
        const sellValue = state.value(SYMBOL, sellQty);
        if (sellValue >= MIN_NOTIONAL) {
          s.rung++;
          orders.push({
            side: 'sell',
            symbol: SYMBOL,
            qty: sellQty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        } else {
          // Remainder too small to split: close the whole position.
          s.lastExitSeq = state.seq;
          orders.push({
            side: 'sell',
            symbol: SYMBOL,
            qty: heldQty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        }
        return orders;
      }

      // Full exits: stop-loss or maximum hold.
      if (gainBps <= STOP_LOSS_BPS || heldBars >= MAX_HOLD_BARS) {
        s.lastExitSeq = state.seq;
        orders.push({
          side: 'sell',
          symbol: SYMBOL,
          qty: heldQty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
      return orders;
    }

    // --- flat: entries ---
    if (
      n >= WARMUP_BARS &&
      state.seq - s.lastExitSeq >= COOLDOWN_BARS &&
      state.cash >= MIN_NOTIONAL
    ) {
      let signal = false;
      // Fresh EMA(8) cross above EMA(21) within the last few bars.
      for (let j = Math.max(1, n - 1 - FRESH_CROSS_BARS); j <= n - 1; j++) {
        const e8prev = s.ema8Hist[j - 1]!;
        const e21prev = s.ema21Hist[j - 1]!;
        const e8 = s.ema8Hist[j]!;
        const e21 = s.ema21Hist[j]!;
        if (e8prev <= e21prev && e8 > e21) {
          signal = true;
          break;
        }
      }
      // Sharp 5-minute dip with RSI not overbought: buy the bounce.
      // The dip edge is present on this window: 5-bar dips <= -20 bps
      // average +23.0 bps over the next 60 bars (106 signals).
      if (!signal && ret5 <= DIP_RET_5_BPS && rsi < DIP_RSI_MAX) {
        signal = true;
      }
      if (signal) {
        const notional = state.cash < ENTRY_NOTIONAL ? state.cash : ENTRY_NOTIONAL;
        if (notional >= MIN_NOTIONAL) {
          orders.push({
            side: 'buy',
            symbol: SYMBOL,
            notional_quote_units: notional,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        }
      }
    }
    return orders;
  },
});
