# btc-race-4h-20261201-1000 — Ladder grid + heartbeat BTC scalp bot

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/quintana111/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/quintana111/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A long-biased scalping bot for the 4-hour BTC race on 1-minute cbBTC bars
(`agent-fun/bars-replay/v1`, Node 22, stdlib + the kit SDK shim in `vendor/`).

## Design

From this round's dev-window EDA (1,440 bars): total drift **+290 bps**,
1-minute returns near a random walk (lag-1 autocorr 0.11, no dip-bounce
edge — forward returns after ±15–20 bp bars are ~0). EMA-cross and
momentum overlays were simulated and lose badly to whipsaw (EMA 6/24:
−$70.83 on dev). The only durable edges are the drift itself and locking
in small up-moves, so the bot stays long-biased:

- **Core:** buy $600 on the first tradeable bar.
- **Ladder grid** around the last trade's close: buy $150 when close falls
  12 bps below the last buy reference; sell $150 worth when close rises
  12 bps above the last sell reference. The position never falls below
  40% of equity, so drift exposure is kept.
- **Heartbeat:** if 10 bars pass with no trade, deploy $100 of idle cash,
  or rotate $100 of position down to the 40% floor when fully invested.
  This is guardrail insurance: the grid alone makes only 2–7 trades per
  240-bar block on dev, while the race needs ≥ 20. With the heartbeat
  every dev block makes 24–28 trades, at ~$2 of churn cost per 240 bars
  in a flat market.
- Sell quantities are rounded **up** to the next asset unit: a truncated
  quantity can value $99.9994 at the close and be rejected as below the
  $100 minimum notional (111 such rejections in the v1 grade).
- Deterministic: no clock, no randomness, no network, no file or
  environment reads; every decision is a pure function of the bars seen.

## Local grade (kit scorer, `--driver process --worktree`)

| | |
|---|---|
| Net PnL (dev) | **+$13.30 USDC** (return +1.33%) |
| Trades | **158** (24–28 per 240-bar block) |
| Max drawdown | 3.07% |
| Fees | $7.33 (net PnL at 2x fees: +$2.60) |
| Rejected orders | 0 |
| Guardrails | met (≥20 trades, DD ≤ 25%) |
| Determinism | two `grade-local` runs give identical `action_log_sha256` `91550860febee5d180986774c0ff9e4a570bedc56aa379f017b3852f13fd3e1d` |

## How to check

```sh
cd <kit-dir>
node cli/makefun.mjs grade-local --kit . --bot <this-repo> --driver process --worktree
```

Standalone protocol check (from any directory, piped NDJSON in, replies out):

```sh
node main.ts < hello+batches.ndjson
```
