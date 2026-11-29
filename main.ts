// Patient dip-buy bot for make.fun's "Race a BTC trading bot live for 24 hours"
// bounty.
//
// One asset (CBBTC), long only, $1,000 paper money. The whole strategy is a
// single patient trade, repeated only when the setup returns:
//
//   Entry:  the 60-bar RSI falls under 30 AND the close sits at least 120 bps
//     below the 60-bar EMA. Both conditions together mean the dip is deep and
//     the asset is oversold on the one-hour scale, so the bot buys with all
//     of its cash.
//   Exit:   take-profit 300 bps above the entry close, or stop-loss 200 bps
//     below it, whichever the close touches first. On the frozen dev window
//     this is one clean round trip: buy the dip, ride the recovery, sell at
//     the take-profit.
//   Lockout: after a stop-loss exit the bot does not re-enter until the
//     60-bar RSI climbs back above 40, so it never chases a falling knife
//     bar after bar.
//
// Why nothing else: on this 24-hour window every faster variant loses. The
// $100 scalp sleeve from the 4-hour race churns the core's profit away
// (-12.98 on this window), and EMA-trend, RSI(14) and Bollinger variants
// all lose heavily (-49 to -282). One patient dip-buy is the only thing
// that works here, so the bot does exactly that and nothing else.
//
// Costs: a full-size round trip pays about 26 bps in fees, slippage and
// price impact, so the 300 bps take-profit clears it several times over.
// Every order caps slippage at 1% past the latest close, and the bot sends
// at most one order per bar.
//
// The bot never reads the clock, the environment or any file, never uses the
// network, and every decision is a pure function of the bars seen so far, so
// two executions on the same data produce identical orders.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, BuyInput, OrderInput, SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// $100 in quote units (USDC has 6 decimals): the smallest buy the rules allow.
const MIN_NOTIONAL = 100_000_000n;
// Every order caps its slippage at 1% past the latest close.
const MAX_SLIPPAGE_BPS = 100;
// Entry: RSI(60) under this, with the close this far under the 60-bar EMA.
const ENTRY_RSI = 30;
const ENTRY_DEV_BPS = 120;
// Exit: take-profit / stop-loss from the entry close, in bps.
const TAKE_PROFIT_BPS = 300;
const STOP_LOSS_BPS = 200;
// After a stop-loss, no re-entry until RSI(60) climbs above this.
const REENTRY_RSI = 40;

/** One exponential moving average, seeded with its first close. */
interface Ema {
  span: number;
  value: number | null;
}

function emaStep(e: Ema, close: number): void {
  if (e.value === null) {
    e.value = close;
    return;
  }
  e.value += (2 / (e.span + 1)) * (close - e.value);
}

/** Wilder's RSI, exactly as the backtest computes it: the first average gain
 *  and loss are the means of the first `span` changes, then each next one is
 *  (span - 1) / span of the last plus 1 / span of the newest change. */
interface Rsi {
  span: number;
  first: number[];
  gain: number | null;
  loss: number | null;
  value: number | null;
}

function rsiPush(r: Rsi, close: number, last: number | null): void {
  if (last === null) return;
  const change = close - last;
  const up = change > 0 ? change : 0;
  const down = change < 0 ? -change : 0;
  if (r.gain === null || r.loss === null) {
    r.first.push(change);
    if (r.first.length === r.span) {
      r.gain = r.first.reduce((a, x) => a + (x > 0 ? x : 0), 0) / r.span;
      r.loss = r.first.reduce((a, x) => a + (x < 0 ? -x : 0), 0) / r.span;
      r.value = r.gain + r.loss === 0 ? 50 : (100 * r.gain) / (r.gain + r.loss);
    }
    return;
  }
  r.gain = (r.gain * (r.span - 1) + up) / r.span;
  r.loss = (r.loss * (r.span - 1) + down) / r.span;
  r.value = r.gain + r.loss === 0 ? 50 : (100 * r.gain) / (r.gain + r.loss);
}

// ---- Strategy state (all of it derived from the bars seen so far) ----

const ema60: Ema = { span: 60, value: null };
const rsi60: Rsi = { span: 60, first: [], gain: null, loss: null, value: null };
let lastClose: number | null = null;

// The open trade: latched on the dip-buy, unlatched by its take-profit or
// stop-loss. entryClose is the close the trade was decided on.
let inTrade = false;
let entryClose = 0;
// Set by a stop-loss exit, cleared when RSI(60) climbs back above 40.
let lockedOut = false;

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c) / 1e5;
    emaStep(ema60, close);
    rsiPush(rsi60, close, lastClose);
    lastClose = close;
    // Indicators read every batch, a warm-up's included; orders stay shut
    // while warming up (the replay would reject them).
    if (state.warmingUp) return [];
    if (ema60.value === null || rsi60.value === null) return [];

    const held = state.positions.get(SYMBOL);
    const qty = held === undefined ? 0n : held.qty;

    // 1. Exit: take-profit 300 bps above the entry close, or stop-loss
    //    200 bps below it. A stop-loss exit locks re-entry out until the
    //    RSI recovers above 40.
    if (inTrade) {
      if (close >= entryClose * (1 + TAKE_PROFIT_BPS / 10000)) {
        inTrade = false;
        if (qty === 0n) return [];
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      if (close <= entryClose * (1 - STOP_LOSS_BPS / 10000)) {
        inTrade = false;
        lockedOut = true;
        if (qty === 0n) return [];
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      return [];
    }

    // 2. Lockout: after a stop-loss, wait for the RSI to climb back above 40.
    //    Unlocking on this bar cannot enter on it anyway: the entry needs
    //    RSI(60) under 30, so a bar that clears the lockout fails the entry.
    if (lockedOut) {
      if (rsi60.value > REENTRY_RSI) lockedOut = false;
      else return [];
    }

    // 3. Entry: RSI(60) under 30 and the close at least 120 bps below the
    //    60-bar EMA. Buy with all the cash. One order a reply.
    if (rsi60.value < ENTRY_RSI && close < ema60.value * (1 - ENTRY_DEV_BPS / 10000)) {
      const amount = state.cash;
      if (amount >= MIN_NOTIONAL) {
        inTrade = true;
        entryClose = close;
        const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [buy];
      }
    }
    return [];
  },
});
