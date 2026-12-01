// btc-race-4h-20261201-1000 — long-biased ladder grid + heartbeat trader.
//
// Design (from this round's dev-window EDA, 1440 x 1-min cbBTC bars):
// - Dev drift +290 bps, 1-min returns near a random walk (lag-1 autocorr 0.11,
//   no dip-bounce edge: fwd returns after +/-15-20 bp bars are ~0). EMA-cross
//   and momentum overlays were tested in simulation and lose badly to whipsaw
//   (EMA 6/24: -$70.83 on dev). The only durable edges are the drift itself
//   and locking in small up-moves, so the bot stays long-biased.
// - Ladder grid around the last trade's close: buy $150 when close falls
//   12 bps below the last buy reference, sell $150 worth when close rises
//   12 bps above the last sell reference, never letting the position fall
//   below 40% of equity (keeps the drift exposure on).
// - Heartbeat: if 10 bars pass with no trade, deploy $100 of idle cash, or
//   rotate $100 of position down to the 40% floor when fully invested. This
//   is the guardrail insurance: on dev it lifts the worst 240-bar block
//   from 2-7 trades (grid alone) to 22+ trades, at ~$2 per 240 bars of
//   churn cost in a flat market. Race needs >= 20 trades.
// - Sell quantities are rounded UP to the next asset unit: a truncated
//   quantity can value $99.9994 at the close and be rejected as below the
//   $100 minimum notional (111 such rejections in the v1 grade).
//   no clock, no randomness, no network; every decision is a pure function
//   of the bars seen (hello, batch, orders, bar protocol via the SDK shim).
import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const INIT_BUY = 600_000_000n; // $600 on the first tradeable bar
const GRID_BUY = 150_000_000n; // $150 dip-buy
const GRID_SELL = 150_000_000n; // $150 worth on each trim
const HEARTBEAT = 100_000_000n; // $100 heartbeat rotation
const STEP_BPS = 12n; // grid step, in basis points
const FLOOR_BPS = 4000n; // keep >= 40% of equity invested
const HEARTBEAT_BARS = 10; // max bars with no trade before a heartbeat
const MAX_SLIPPAGE_BPS = 100;
const BPS = 10_000n;

let buyRef: bigint | null = null; // close of the last buy decision
let sellRef: bigint | null = null; // close of the last sell decision
let lastTradeSeq = -1_000_000;
let initFilled = false; // true once any buy fill is observed
let lastBuySeq = -1_000_000; // seq of the last buy order sent

function qtyForValue(state: any, valueQuote: bigint, price: bigint): bigint {
  const sym = state.symbols.get(SYMBOL);
  const num = valueQuote * 10n ** BigInt(sym.qty_scale + sym.price_scale);
  const den = price * 10n ** BigInt(state.hello.capital.quote_scale);
  // Round UP: a truncated quantity can value a fraction of a cent below
  // the $100 minimum notional and be rejected (below_min_notional).
  return (num + den - 1n) / den;
}

await runBars({
  onBatch(state, batch) {
    const close = state.close(SYMBOL);
    if (close === null) return [];
    for (const f of batch.fills) {
      if (f.side === 'buy' && f.status === 'filled') initFilled = true;
    }
    if (buyRef === null || sellRef === null) {
      buyRef = close;
      sellRef = close;
    }
    if (state.warmingUp) return [];
    const pos = state.positions.get(SYMBOL);
    const qty = pos?.qty ?? 0n;
    const posValue = state.value(SYMBOL, qty);
    const cash = state.cash;
    const equity = state.equity;
    const step = (r: bigint): bigint => (r * STEP_BPS) / BPS;

    // First tradeable bar: establish the core long position. Retry if the
    // order was rejected: its outcome is known one batch later, so wait a
    // bar after sending before trying again.
    if (!initFilled && qty === 0n && cash >= INIT_BUY && state.seq - lastBuySeq !== 1) {
      lastTradeSeq = state.seq;
      lastBuySeq = state.seq;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: INIT_BUY, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    // Trim $150 worth on a +12 bp rise above the last sell reference,
    // but never below 40% of equity invested.
    if (qty > 0n && close >= sellRef + step(sellRef)) {
      const floorValue = (equity * FLOOR_BPS) / BPS;
      const room = posValue > floorValue ? posValue - floorValue : 0n;
      const sellValue = GRID_SELL < room ? GRID_SELL : room;
      if (sellValue >= 100_000_000n) {
        sellRef = close;
        lastTradeSeq = state.seq;
        return [{ side: 'sell', symbol: SYMBOL, qty: qtyForValue(state, sellValue, close), max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }

    // Dip-buy $150 on a -12 bp fall below the last buy reference.
    if (cash >= 100_000_000n && close <= buyRef - step(buyRef)) {
      buyRef = close;
      lastTradeSeq = state.seq;
      const amt = GRID_BUY < cash ? GRID_BUY : cash;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    // Heartbeat: keep the trade count alive in quiet stretches.
    if (state.seq - lastTradeSeq >= HEARTBEAT_BARS) {
      lastTradeSeq = state.seq;
      if (cash >= HEARTBEAT) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: HEARTBEAT, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      const floorValue = (equity * FLOOR_BPS) / BPS;
      const room = posValue > floorValue ? posValue - floorValue : 0n;
      if (room >= 100_000_000n) {
        const sellValue = HEARTBEAT < room ? HEARTBEAT : room;
        return [{ side: 'sell', symbol: SYMBOL, qty: qtyForValue(state, sellValue, close), max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    return [];
  },
});
