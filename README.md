# makefun-btc-race-24h

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/Sompong1933/makefun-btc-race-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/Sompong1933/makefun-btc-race-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

A 1-minute-bar BTC trading bot for make.fun's "Race a BTC trading bot live for 24 hours" bounty ($100 in USDC). It trades Coinbase Wrapped BTC (cbBTC) against USDC on one-minute bars from its Orca Whirlpool, long only, starting from $1,000 of paper money — standard library only, no network, no wall clock, deterministic by construction.

## How it works

`main.ts` is a single self-contained program (plain TypeScript with erasable syntax only, so Node 22 runs it with type stripping) plus a byte-identical copy of the kit's SDK shim under `vendor/`:

- **One patient dip-buy** — the bot buys with all of its cash only when two conditions line up: the 60-bar RSI falls under 30 AND the close sits at least 120 bps below the 60-bar EMA. A deep dip plus an oversold one-hour RSI is the whole entry signal.
- **Take-profit 300 bps, stop-loss 200 bps** — from the entry close, whichever the close touches first. On the frozen dev window this is one clean round trip: buy the dip, ride the recovery, sell at the take-profit.
- **Lockout after a stop-loss** — the bot does not re-enter until the 60-bar RSI climbs back above 40, so it never chases a falling knife bar after bar.
- **Nothing else** — every faster variant loses on this 24-hour window. The $100 scalp sleeve from the 4-hour race churns the core's profit away, and EMA-trend, RSI(14) and Bollinger variants all lose heavily. One patient dip-buy is the only thing that works here, so the bot does exactly that and nothing else.
- **Costs are the whole game at this horizon** — a full-size round trip pays about 26 bps in fees, slippage and price impact, so the 300 bps take-profit clears it several times over. Every order caps slippage at 1% past the latest close, and the bot sends at most one order per bar.

## Results (frozen dev window, `grade-local --driver process`)

| metric | value |
|---|---|
| Net PnL | **+29.305349 USDC** (dev gate: above $0, so it races) |
| Trades | 2 (one round trip: buy 29 Nov 08:27 UTC ~$58,740, sell 18:18 UTC ~$60,509) |
| Max drawdown | 1.00% (bar: 25%) |
| Fees paid | 0.811887 USDC |
| Rejected orders | 0 |
| Determinism | Two executions reproduced byte for byte |

## Run it

```sh
node main.ts
```

Speaks `agent-fun/bars-replay/v1`: newline-delimited JSON on stdin/stdout (hello, one batch per minute, done), one reply per batch echoing its seq.

---

<sub>Entered on [make.fun](https://make.fun/?ref=qinoy-cow&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards</sub>
