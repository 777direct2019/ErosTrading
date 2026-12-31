export type ExchangeId = 'binance' | 'bybit';
export type MarketType = 'futures' | 'spot';

export interface OrderLevel {
  price: number;
  size: number;
}

export interface ExchangeBook {
  exchange: ExchangeId;
  market: MarketType;
  pair: string;
  quote: 'USDT';
  bids: OrderLevel[];
  asks: OrderLevel[];
  timestamp: number;
  latencyMs: number;
  error?: string;
}

export interface MarketSnapshot {
  symbol: string;
  market: MarketType;
  depth: number;
  timestamp: number;
  usdtUsdRate: number;
  books: ExchangeBook[];
}

export interface ProcessedLevel {
  price: number;
  size: number;
  notional: number;
  cumSize: number;
  cumNotional: number;
  depthRatio: number;
  isWall: boolean;
  sources?: ExchangeId[];
}

export interface SpreadOpportunity {
  buyExchange: ExchangeId;
  sellExchange: ExchangeId;
  buyPrice: number;
  sellPrice: number;
  buyQuote: 'USDT';
  sellQuote: 'USDT';
  grossDiff: number;
  grossPct: number;
  feesPct: number;
  netPct: number;
  netDiffPerUnit: number;
  buySizeAtTop: number;
  sellSizeAtTop: number;
  maxInstantQty: number;
  maxInstantUsd: number;
  maxInstantNetUsd: number;
}

export interface SpreadHistoryPoint {
  time: number;
  grossPct: number;
  netPct: number;
  buyExchange: ExchangeId;
  sellExchange: ExchangeId;
  buyPrice: number;
  sellPrice: number;
  pairPcts: Record<string, number>;
}

export interface AlertLogEntry {
  id: string;
  time: number;
  symbol: string;
  buyExchange: ExchangeId;
  sellExchange: ExchangeId;
  buyPrice: number;
  sellPrice: number;
  grossPct: number;
  netPct: number;
  thresholdPct: number;
}

export type NavTab = 'terminal' | 'strategy' | 'positions' | 'api';
export type BybitEnv = 'demo' | 'testnet' | 'mainnet';
export type WavePreset = 'large' | 'normal' | 'frequent';
export type RulerMeasureMode = 'level_to_extreme' | 'level_to_close' | 'full_candle';
export type TradeDirectionMode = 'rebound' | 'breakout';
export type DcaMode = 'auto' | 'manual';
export type ThemeMode = 'dark' | 'light';
export type ColorScheme = 'emerald-rose' | 'blue-orange' | 'green-red';
export type BookLayout = 'split' | 'side-by-side';
export type DepthMode = 'level' | 'cumulative';
export type Density = 'compact' | 'normal' | 'comfortable';
export type FontScale = 'xs' | 'sm' | 'md' | 'lg';
export type GridColumns = 'auto' | 2 | 3 | 4 | 5;
export type SizeUnit = 'base' | 'quote';

export interface WidgetVisibility {
  bestSpread: boolean;
  spreadChart: boolean;
  summaryTable: boolean;
  orderBooks: boolean;
  aggregatedBook: boolean;
  alertsLog: boolean;
}

export interface VisibleColumns {
  size: boolean;
  notional: boolean;
  cumulative: boolean;
  depthBar: boolean;
}

export interface UserSettings {
  symbol: string;
  activeExchange: ExchangeId;
  market: MarketType;
  favorites: string[];
  enabledExchanges: ExchangeId[];
  exchangeOrder: ExchangeId[];
  exchangeFees: Record<ExchangeId, number>;
  depth: 5 | 10 | 15 | 20;
  refreshIntervalMs: 500 | 1000 | 2000 | 5000;
  normalizeUsdToUsdt: boolean;
  includeUsdExchangesInSpread: boolean;
  tickStep: number;
  bookLayout: BookLayout;
  depthMode: DepthMode;
  sizeUnit: SizeUnit;
  density: Density;
  fontScale: FontScale;
  gridColumns: GridColumns;
  theme: ThemeMode;
  colorScheme: ColorScheme;
  wallThresholdUsd: number;
  highlightWalls: boolean;
  showImbalanceBar: boolean;
  showLatency: boolean;
  matrixShowNet: boolean;
  chartWindow: 30 | 60 | 120 | 240;
  chartShowNet: boolean;
  alertEnabled: boolean;
  alertThresholdPct: number;
  alertUseNet: boolean;
  alertSound: boolean;
  alertCooldownSec: number;
  widgets: WidgetVisibility;
  columns: VisibleColumns;
  customSymbols: string[];
}

export interface WorkspacePreset {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
  patch: Partial<UserSettings>;
}

// ---- Single-exchange Screener & Bot Types ----

export type BotMode = 'demo' | 'live';
export type WatchMode = 'top10' | 'custom' | 'top10_plus_custom';
export type DirectionMode = 'dip_long' | 'pump_short' | 'contrarian';
export type PositionSide = 'LONG' | 'SHORT';
export type CloseReason =
  | 'take_profit'
  | 'trailing_tp'
  | 'partial_tp'
  | 'stop_loss'
  | 'manual'
  | 'timeout'
  | 'external';

export type KlineInterval = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ScreenerRankMode =
  | 'hyper_volatile'
  | 'active_volatile'
  | 'volatility'
  | 'change24h'
  | 'volume';
export type EntryMode = 'cascade_only' | 'spike';

export interface VolatileCoinRow {
  rank: number;
  symbol: string;
  baseAsset: string;
  price: number;
  priceChange24hPct: number;
  candles15Count: number;
  candles20Count: number;
  avg1mPct: number;
  max1mPct: number;
  volume24hUsd: number;
  sparkline: number[];
  lastSignal: {
    tradeSide: PositionSide;
    measuredPct: number;
    time: number;
    outcome: 'TP' | 'SL' | 'OPEN';
  } | null;
  hasOpenPosition: boolean;
  minOrderUsd?: number;
  tradesPerMin?: number;
  spreadPct?: number;
  activityScore?: number;
}

export interface BotConfig {
  running: boolean;
  mode: BotMode;
  exchange: ExchangeId;
  market: MarketType;
  bybitEnv: BybitEnv;
  demoStartBalance: number;
  wavePreset: WavePreset;
  waveTimeframe: KlineInterval;
  customWaveMinPct: number;
  entryOffsetPct: number;
  tradeDirection: TradeDirectionMode;
  rulerMode: RulerMeasureMode;
  dcaMode: DcaMode;
  dcaCount: number;
  dcaMultiplier: number;
  dcaManualAmounts: number[];
  enterIntrabar: boolean;
  showFutureCards: boolean;
  showLevels: boolean;
  showWaves: boolean;
  showBrokenLevels: boolean;
  memoryEnabled: boolean;
  showAutoRuler: boolean;
  rankMode: ScreenerRankMode;
  minVolume24hUsd: number;
  maxVolume24hUsd: number;
  volatilityThresholdPct?: number;
  topLimit: number;
  watchMode: WatchMode;
  customSymbols: string[];
  entryMode: EntryMode;
  cascadeTf: KlineInterval;
  cascadeSensitivity: 'fine' | 'normal' | 'major';
  cascadeMaxLevels: number;
  cascadeReversalPct: number;
  spikeThresholdPct: number;
  entryPullbackPct: number;
  entryPullbackMinMovePct: number;
  entryAutoPullback?: boolean;
  entrySoftCancelEnabled?: boolean;
  spikeWindowSec: 10 | 30 | 60 | 180 | 300;
  singleCandleTf: KlineInterval;
  singleCandleStyle: 'quality' | 'active';
  singleCandleMinBreakPct: number;
  singleCandleTpBufferPct: number;
  singleCandleMinQuality: number;
  directionMode: DirectionMode;
  takeProfitPct: number;
  trailingTpEnabled: boolean;
  trailingActivationPct: number;
  trailingCallbackPct: number;
  trailingAutoCallback?: boolean;
  trailingConfirmSec?: number;
  trailingPartialEnabled?: boolean;
  trailingPartialPct?: number;
  stopLossPct: number;
  dailyLossLimitUsd: number;
  dcaEnabled: boolean;
  dcaStepPct: number;
  dcaOrderUsdt: number;
  dcaMaxTotalUsdt: number;
  dcaMaxOrders: number;
  maxHoldSec: number;
  marginUsdt: number;
  leverage: number;
  maxOpenPositions: number;
  cooldownSec: number;
  feePct: number;
  // Standalone Ultra-Fast Scalping mode (mutually exclusive with wave/level trading)
  ultraScalpEnabled: boolean;
  ultraScalpTriggerPct: number;
  ultraScalpWindowSec: 10 | 30 | 60 | 180 | 300;
  ultraScalpDirection: TradeDirectionMode;
  ultraScalpTpPct: number;
  ultraScalpTrailingTpEnabled: boolean;
  ultraScalpTrailingActivationPct: number;
  ultraScalpTrailingCallbackPct: number;
  ultraScalpTrailingAutoCallback?: boolean;
  ultraScalpTrailingConfirmSec?: number;
  ultraScalpTrailingPartialEnabled?: boolean;
  ultraScalpTrailingPartialPct?: number;
  ultraScalpSlPct: number;
  ultraScalpMarginUsdt: number;
  ultraScalpCooldownSec: number;
  ultraScalpEntryTrailingEnabled?: boolean;
  ultraScalpPullbackPct: number;
  ultraScalpPullbackMinMovePct: number;
  ultraScalpEntryAutoPullback?: boolean;
  ultraScalpEntrySoftCancelEnabled?: boolean;
  ultraScalpAutoVolatilityEnabled?: boolean;
  ultraScalpVolWindowMin?: 5 | 10 | 15 | 60;
  ultraScalpUseDca: boolean;
  ultraScalpDcaStepPct: number;
  ultraScalpDcaCount: number;
  ultraScalpDcaOrderUsdt: number;
  ultraScalpDcaManualAmounts: number[];
}

export interface ScreenerCoin {
  symbol: string;
  baseAsset: string;
  exchange: ExchangeId;
  isTop10: boolean;
  isHyperTop10?: boolean;
  hyperRank?: number;
  hyperScore?: number;
  isCustom: boolean;
  price: number;
  bidPrice: number;
  askPrice: number;
  spreadPct: number;
  volume24hUsd: number;
  priceChange24hPct: number;
  high24h: number;
  low24h: number;
  volatility24hPct: number;
  autoVolMult?: number;
  activityScore: number;
  spikePct: number;
  fundingRatePct?: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  buySharePct: number;
  buyCount: number;
  sellCount: number;
  tradesPerMin: number;
  historyPoints: number;
  hasOpenPosition: boolean;
  cooldownLeftSec: number;
  minOrderUsd?: number;
  minQty?: number;
  canAffordWithBot?: boolean;
}

export interface ScreenerPayload {
  exchange: ExchangeId;
  market: MarketType;
  windowSec: number;
  updatedAt: number;
  flowUpdatedAt: number;
  error: string | null;
  coins: ScreenerCoin[];
}

export interface OpenPosition {
  id: string;
  mode: BotMode;
  market: MarketType;
  exchange: ExchangeId;
  symbol: string;
  baseAsset: string;
  side: PositionSide;
  entryPrice: number;
  currentPrice: number;
  qty: number;
  marginUsdt: number;
  leverage: number;
  notionalUsdt: number;
  takeProfitPct: number;
  trailingTpEnabled: boolean;
  trailingActivationPct?: number;
  trailingCallbackPct: number;
  trailingAutoCallback?: boolean;
  trailingConfirmSec?: number;
  trailingPartialEnabled?: boolean;
  trailingPartialPct?: number;
  trailingPartialTaken?: boolean;
  trailingBreachedAt?: number;
  trailingActive: boolean;
  peakMovePct: number;
  trailingStopPrice?: number;
  stopLossPct: number;
  dcaEnabled: boolean;
  dcaStepPct: number;
  dcaOrderUsdt: number;
  dcaSchedule?: number[];
  dcaMaxTotalUsdt: number;
  dcaMaxOrders: number;
  dcaCount: number;
  lastEntryPrice: number;
  nextDcaPrice?: number;
  entries: Array<{ time: number; price: number; marginUsdt: number; qty: number }>;
  triggerSpikePct: number;
  triggerWindowSec: number;
  openedAt: number;
  unrealizedPnlUsd: number;
  unrealizedMovePct: number;
  unrealizedRoePct: number;
  orderId?: string;
  positionIdx?: 0 | 1 | 2;
  levelPrice?: number;
  tradeDirection?: TradeDirectionMode;
  trailingFloorPct?: number;
  trailingFloorPrice?: number;
  trailingFloorSynced?: boolean;
}

export interface ClosedTrade {
  id: string;
  mode: BotMode;
  market: MarketType;
  exchange: ExchangeId;
  symbol: string;
  baseAsset: string;
  side: PositionSide;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  marginUsdt: number;
  leverage: number;
  grossPnlUsd: number;
  feesUsd: number;
  netPnlUsd: number;
  priceMovePct: number;
  roePct: number;
  triggerSpikePct: number;
  closeReason: CloseReason;
  openedAt: number;
  closedAt: number;
  verifiedOnExchange?: boolean;
  entryFeeUsd?: number;
  exitFeeUsd?: number;
}

export interface BotEvent {
  id: string;
  time: number;
  level: 'info' | 'trade' | 'warn' | 'error';
  message: string;
  hint?: string;
}

export type ManualCascadeStatus = 'armed' | 'triggered' | 'paused';

export interface ManualCascade {
  id: string;
  exchange: ExchangeId;
  market: MarketType;
  symbol: string;
  baseAsset: string;
  side: PositionSide;
  price: number;
  triggerPct: number;
  takeProfitPct: number;
  stopLossPct: number;
  status: ManualCascadeStatus;
  createdAt: number;
  anchorTime?: number;
  triggeredAt?: number;
  triggeredPrice?: number;
  lastError?: string;
  lastErrorHint?: string;
}

export interface BotStatusPayload {
  apiEnv: {
    binanceConfigured: boolean;
    bybitConfigured: boolean;
    useTestnet: boolean;
    bybitEnv: BybitEnv;
    binanceKeyPresent: boolean;
    binanceSecretPresent: boolean;
    bybitKeyPresent: boolean;
    bybitSecretPresent: boolean;
  };
  config: BotConfig;
  demoStartBalance: number;
  demoBalance: number;
  demoEquity: number;
  liveWalletUsdt?: number;
  liveAvailableUsdt?: number;
  liveEquity?: number;
  liveUnrealizedPnlUsd?: number;
  liveBalanceUpdatedAt?: number;
  effectiveFeePct?: number;
  detectedFeePct?: number | null;
  top10Count: number;
  volatileTop10: VolatileCoinRow[];
  scannedPairsCount: number;
  top10UpdatedAt: number;
  openPositions: OpenPosition[];
  tradeHistory: ClosedTrade[];
  events: BotEvent[];
  manualCascades: ManualCascade[];
  pendingBreakouts?: PendingBreakoutView[];
  risk?: {
    todayRealizedPnl: number;
    dailyLossLimitUsd: number;
    dailyLossUsedPct: number;
    dailyLossTriggered: boolean;
  };
  stats: {
    totalTrades: number;
    wins: number;
    winRatePct: number;
    totalRealizedPnl: number;
    totalUnrealizedPnl: number;
  };
  screenerUpdatedAt: number;
  screenerError: string | null;
  circuitBreakerError: {
    message: string;
    hint?: string;
    symbol?: string;
    time: number;
  } | null;
  volatilityAnalysis?: VolatilityAnalysisPayload | null;
}

export type VolatilityCycleKind = 'calm' | 'normal' | 'active' | 'extreme';

export interface VolatilityCycleBucket {
  kind: VolatilityCycleKind;
  label: string;
  rangeLabel: string;
  count: number;
  pct: number;
}

export interface VolatilityProposalChange {
  field:
    | 'ultraScalpTriggerPct'
    | 'ultraScalpTpPct'
    | 'ultraScalpPullbackPct'
    | 'ultraScalpTrailingCallbackPct'
    | 'ultraScalpDcaStepPct';
  label: string;
  currentValue: number;
  proposedValue: number;
  unit: '%';
}

export interface VolatilityProposal {
  id: string;
  createdAt: number;
  signature: string;
  windowMin: 5 | 10 | 15 | 60;
  dominantCycle: VolatilityCycleKind;
  summary: string;
  reason: string;
  patch: Partial<BotConfig>;
  changes: VolatilityProposalChange[];
}

export interface VolatilityAnalysisPayload {
  enabled: boolean;
  windowMin: 5 | 10 | 15 | 60;
  analyzedAt: number;
  coinsCount: number;
  candlesCount: number;
  avgRangePct: number;
  p75RangePct: number;
  maxRangePct: number;
  dominantCycle: VolatilityCycleKind;
  dominantLabel: string;
  trend: 'rising' | 'falling' | 'steady';
  cycles: VolatilityCycleBucket[];
  proposal: VolatilityProposal | null;
  optimalNote: string;
}

export interface PendingBreakoutView {
  key: string;
  symbol: string;
  baseAsset: string;
  kind: 'auto_cascade' | 'manual_cascade' | 'spike' | 'single_candle' | 'wave' | 'ultra_scalp';
  tradeSide: PositionSide;
  refPrice: number;
  currentPrice: number;
  bestPrice: number;
  currentMovePct: number;
  bestMovePct: number;
  pullbackPct: number;
  targetPullbackPct: number;
  thresholdPct: number;
  armedAt: number;
  lastPeakAt: number;
}

export interface ExchangeAccountCheck {
  ok: boolean;
  configured: boolean;
  useTestnet: boolean;
  bybitEnv?: BybitEnv;
  availableUsdt?: number;
  walletUsdt?: number;
  equityUsdt?: number;
  unrealizedPnlUsdt?: number;
  error?: string;
}

export interface BotAccountPayload {
  market: MarketType;
  binance: ExchangeAccountCheck;
  bybit: ExchangeAccountCheck;
}
