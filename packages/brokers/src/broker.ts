import type Decimal from "decimal.js";
import type { AssetClass, Bar, OrderSide } from "@steady/core";

export class UnsafeKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeKeyError";
  }
}

export class DisallowedOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DisallowedOrderError";
  }
}

export interface Balance {
  asset: string;
  free: Decimal;
  locked: Decimal;
  total: Decimal;
}

export interface Quote {
  symbol: string;
  priceUsd: number;
  prevCloseUsd?: number;
  timestampMs: number;
}

export interface MarketClock {
  isOpen: boolean;
  nextOpen?: string;
  nextClose?: string;
}

export interface PlaceOrderRequest {
  symbol: string;
  side: OrderSide;
  notionalUsd: Decimal;
  clientOrderId: string;
  orderType?: "market" | "margin" | "short" | "option";
  leverage?: number;
}

export interface OrderAck {
  brokerOrderId: string;
  clientOrderId: string;
  status: "submitted" | "filled" | "rejected" | "cancelled";
  filledQty?: Decimal;
  filledAvgPrice?: Decimal;
  feeUsd?: Decimal;
}

export interface KeyPermissions {
  canTrade: boolean;
  canWithdraw: boolean | "unknown";
  canMargin?: boolean;
  canFutures?: boolean;
}

export interface Broker {
  readonly name: "alpaca" | "binance" | "paper";
  readonly assetClass: AssetClass;
  getBalances(): Promise<Balance[]>;
  getQuote(symbol: string): Promise<Quote>;
  getDailyBars(symbol: string, days: number): Promise<Bar[]>;
  placeOrder(req: PlaceOrderRequest): Promise<OrderAck>;
  getOrder(clientOrderId: string): Promise<OrderAck>;
  cancelAll(): Promise<void>;
  verifyPermissions(): Promise<KeyPermissions>;
}
