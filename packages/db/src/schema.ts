import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  jsonb,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  totpSecretEnc: text("totp_secret_enc").notNull(),
  totpEnabled: boolean("totp_enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  id: integer("id").primaryKey().default(1),
  killSwitch: boolean("kill_switch").notNull().default(false),
  killSwitchReason: text("kill_switch_reason"),
  killSwitchUpdatedAt: timestamp("kill_switch_updated_at", { withTimezone: true }),
  mode: text("mode").$type<"paper" | "live">().notNull().default("paper"),
  paperStartedAt: timestamp("paper_started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  initialStocksBudgetUsd: numeric("initial_stocks_budget_usd", {
    precision: 20,
    scale: 8,
  })
    .notNull()
    .default("100.00000000"),
  monthlyBudgetUsd: numeric("monthly_budget_usd", { precision: 20, scale: 8 })
    .notNull()
    .default("50.00000000"),
  stocksPct: numeric("stocks_pct", { precision: 5, scale: 2 })
    .notNull()
    .default("85.00"),
  cryptoPct: numeric("crypto_pct", { precision: 5, scale: 2 })
    .notNull()
    .default("15.00"),
  coreSplitPct: numeric("core_split_pct", { precision: 5, scale: 2 })
    .notNull()
    .default("70.00"),
  satelliteSplitPct: numeric("satellite_split_pct", { precision: 5, scale: 2 })
    .notNull()
    .default("30.00"),
  requireFirstSaleApproval: boolean("require_first_sale_approval")
    .notNull()
    .default(true),
  dailyLossLimitPct: numeric("daily_loss_limit_pct", { precision: 8, scale: 4 }),
  dailyLossLimitUsd: numeric("daily_loss_limit_usd", { precision: 20, scale: 8 }),
  dailyProfitTargetPct: numeric("daily_profit_target_pct", { precision: 8, scale: 4 }),
  dailyProfitTargetUsd: numeric("daily_profit_target_usd", { precision: 20, scale: 8 }),
  dailyLossAction: text("daily_loss_action")
    .$type<"pause_only" | "pause_and_flatten">()
    .notNull()
    .default("pause_only"),
  dailyProfitAction: text("daily_profit_action")
    .$type<"pause_only" | "pause_and_flatten">()
    .notNull()
    .default("pause_and_flatten"),
  telegramChatId: text("telegram_chat_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const brokerAccounts = pgTable(
  "broker_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    broker: text("broker").$type<"alpaca" | "binance">().notNull(),
    mode: text("mode").$type<"paper" | "live">().notNull().default("paper"),
    apiKeyEnc: text("api_key_enc").notNull(),
    apiSecretEnc: text("api_secret_enc").notNull(),
    keyType: text("key_type").$type<"hmac" | "ed25519">().notNull().default("hmac"),
    canTrade: boolean("can_trade").notNull().default(false),
    canWithdraw: boolean("can_withdraw").notNull().default(false),
    permissionsVerifiedAt: timestamp("permissions_verified_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("broker_accounts_broker_mode_idx").on(t.broker, t.mode)]
);

export const strategyVersions = pgTable(
  "strategy_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    strategyId: text("strategy_id")
      .$type<
        | "core_dca"
        | "s1_trend200"
        | "s2_dual_momentum"
        | "s3_rsi2"
        | "c_dca"
        | "c1_trend200"
      >()
      .notNull(),
    version: integer("version").notNull(),
    sleeve: text("sleeve").$type<"core" | "satellite" | "crypto">().notNull(),
    config: jsonb("config").notNull(),
    backtestReport: jsonb("backtest_report"),
    walkForwardPassed: boolean("walk_forward_passed").notNull().default(false),
    paperVerifiedAt: timestamp("paper_verified_at", { withTimezone: true }),
    enabled: boolean("enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("strategy_versions_id_ver_idx").on(t.strategyId, t.version),
  ]
);

export const budgetLedger = pgTable("budget_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  assetClass: text("asset_class").$type<"equity" | "crypto">().notNull(),
  entryType: text("entry_type")
    .$type<"initial" | "monthly_accrual" | "spend" | "adjustment">()
    .notNull(),
  amountUsd: numeric("amount_usd", { precision: 20, scale: 8 }).notNull(),
  note: text("note"),
  referenceKey: text("reference_key").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const holdings = pgTable(
  "holdings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetClass: text("asset_class").$type<"equity" | "crypto">().notNull(),
    broker: text("broker").$type<"alpaca" | "binance" | "paper">().notNull(),
    symbol: text("symbol").notNull(),
    quantity: numeric("quantity", { precision: 28, scale: 12 }).notNull(),
    avgCostUsd: numeric("avg_cost_usd", { precision: 20, scale: 8 }),
    currentPriceUsd: numeric("current_price_usd", { precision: 20, scale: 8 }),
    valueUsd: numeric("value_usd", { precision: 20, scale: 8 }),
    coinClass: text("coin_class").$type<
      "core" | "eligible" | "wind_down" | "stable" | "dust"
    >(),
    firstSaleApproved: boolean("first_sale_approved").notNull().default(false),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastTrimmedAt: timestamp("last_trimmed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("holdings_broker_symbol_idx").on(t.broker, t.symbol)]
);

export const positionBook = pgTable(
  "position_book",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    strategyId: text("strategy_id").notNull(),
    symbol: text("symbol").notNull(),
    quantity: numeric("quantity", { precision: 28, scale: 12 })
      .notNull()
      .default("0"),
    costBasisUsd: numeric("cost_basis_usd", { precision: 20, scale: 8 })
      .notNull()
      .default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("position_book_strategy_symbol_idx").on(t.strategyId, t.symbol),
  ]
);

export const signals = pgTable("signals", {
  id: uuid("id").primaryKey().defaultRandom(),
  strategyId: text("strategy_id").notNull(),
  assetClass: text("asset_class").$type<"equity" | "crypto">().notNull(),
  symbol: text("symbol").notNull(),
  action: text("action").$type<"buy" | "sell" | "hold">().notNull(),
  notionalUsd: numeric("notional_usd", { precision: 20, scale: 8 }),
  acted: boolean("acted").notNull().default(false),
  reason: text("reason").notNull(),
  context: jsonb("context"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientOrderId: text("client_order_id").notNull().unique(),
  brokerOrderId: text("broker_order_id"),
  broker: text("broker").$type<"alpaca" | "binance" | "paper">().notNull(),
  mode: text("mode").$type<"paper" | "live">().notNull().default("paper"),
  strategyId: text("strategy_id").notNull(),
  assetClass: text("asset_class").$type<"equity" | "crypto">().notNull(),
  symbol: text("symbol").notNull(),
  side: text("side").$type<"buy" | "sell">().notNull(),
  notionalUsd: numeric("notional_usd", { precision: 20, scale: 8 }).notNull(),
  filledQty: numeric("filled_qty", { precision: 28, scale: 12 }),
  filledAvgPrice: numeric("filled_avg_price", { precision: 20, scale: 8 }),
  feeUsd: numeric("fee_usd", { precision: 20, scale: 8 }),
  status: text("status")
    .$type<
      | "pending"
      | "awaiting_approval"
      | "submitted"
      | "filled"
      | "rejected"
      | "cancelled"
    >()
    .notNull()
    .default("pending"),
  decisionContext: jsonb("decision_context"),
  explanation: text("explanation"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  kind: text("kind").$type<"first_sale">().notNull().default("first_sale"),
  status: text("status")
    .$type<"pending" | "approved" | "rejected" | "expired">()
    .notNull()
    .default("pending"),
  notionalUsd: numeric("notional_usd", { precision: 20, scale: 8 }),
  reason: text("reason").notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cashSettlements = pgTable("cash_settlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  broker: text("broker").$type<"alpaca" | "paper">().notNull(),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
  amountUsd: numeric("amount_usd", { precision: 20, scale: 8 }).notNull(),
  tradeDate: text("trade_date").notNull(),
  settleDate: text("settle_date").notNull(),
  settled: boolean("settled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const portfolioSnapshots = pgTable("portfolio_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  mode: text("mode").$type<"paper" | "live">().notNull().default("paper"),
  stocksValueUsd: numeric("stocks_value_usd", { precision: 20, scale: 8 }).notNull(),
  cryptoValueUsd: numeric("crypto_value_usd", { precision: 20, scale: 8 }).notNull(),
  cashUsd: numeric("cash_usd", { precision: 20, scale: 8 }).notNull(),
  totalValueUsd: numeric("total_value_usd", { precision: 20, scale: 8 }).notNull(),
  totalInvestedUsd: numeric("total_invested_usd", {
    precision: 20,
    scale: 8,
  }).notNull(),
  plainDcaBenchmarkUsd: numeric("plain_dca_benchmark_usd", {
    precision: 20,
    scale: 8,
  }),
  satelliteDrawdownPct: numeric("satellite_drawdown_pct", {
    precision: 8,
    scale: 4,
  }),
  cryptoDrawdownPct: numeric("crypto_drawdown_pct", {
    precision: 8,
    scale: 4,
  }),
  snapshotDate: text("snapshot_date").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const candles = pgTable(
  "candles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetClass: text("asset_class").$type<"equity" | "crypto">().notNull(),
    symbol: text("symbol").notNull(),
    date: text("date").notNull(),
    open: numeric("open", { precision: 20, scale: 8 }).notNull(),
    high: numeric("high", { precision: 20, scale: 8 }).notNull(),
    low: numeric("low", { precision: 20, scale: 8 }).notNull(),
    close: numeric("close", { precision: 20, scale: 8 }).notNull(),
    volume: numeric("volume", { precision: 28, scale: 8 }).notNull(),
  },
  (t) => [
    uniqueIndex("candles_asset_symbol_date_idx").on(
      t.assetClass,
      t.symbol,
      t.date
    ),
  ]
);

export const aiBriefs = pgTable("ai_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: text("date").notNull().unique(),
  regime: text("regime").$type<"risk_on" | "neutral" | "risk_off">().notNull(),
  sentiment: jsonb("sentiment").notNull(),
  eventFlags: jsonb("event_flags").notNull(),
  summary: text("summary").notNull(),
  rawModel: text("raw_model"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const riskEvents = pgTable("risk_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  rule: text("rule").notNull(),
  severity: text("severity").$type<"info" | "warning" | "critical">().notNull(),
  symbol: text("symbol"),
  strategyId: text("strategy_id"),
  reason: text("reason").notNull(),
  context: jsonb("context"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobName: text("job_name").notNull(),
    slot: text("slot").notNull(),
    status: text("status")
      .$type<"running" | "completed" | "failed">()
      .notNull()
      .default("running"),
    attempts: integer("attempts").notNull().default(1),
    result: jsonb("result"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("job_runs_name_slot_idx").on(t.jobName, t.slot)]
);

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  details: jsonb("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
