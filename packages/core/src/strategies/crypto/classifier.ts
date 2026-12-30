import {
  CORE_CRYPTO_SYMBOLS,
  STABLECOIN_SYMBOLS,
  type CoinClass,
  type CoinMarket,
  type Holding,
} from "../../types";

const CORE_SET = new Set<string>(CORE_CRYPTO_SYMBOLS);
const STABLE_SET = new Set<string>(STABLECOIN_SYMBOLS);

/**
 * Classifies an imported Binance holding:
 * - core: BTC, ETH
 * - stable: USDT, USDC, FDUSD
 * - dust: value < $5 (cannot meet Binance min notional)
 * - eligible: rank <= 30, USDT pair on Binance, 24h volume > $50M
 * - wind_down: everything else (no new money, never re-bought, wound down to USDT)
 */
export function classifyCoin(holding: Holding, market?: CoinMarket): CoinClass {
  const asset = holding.asset.toUpperCase();
  if (CORE_SET.has(asset)) return "core";
  if (STABLE_SET.has(asset)) return "stable";
  if (holding.valueUsd.lt(5)) return "dust";
  if (
    market &&
    market.rank > 0 &&
    market.rank <= 30 &&
    market.hasUsdtPair &&
    market.vol24hUsd > 50_000_000
  ) {
    return "eligible";
  }
  return "wind_down";
}
