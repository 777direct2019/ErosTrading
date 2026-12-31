import {
  ensureLotRules,
  executeLiveMarketOrder,
  fetchBybitClosedPnl,
  fetchBybitOrderExecution,
  fetchBybitSingleLotRule,
  fetchExchangeAccountBalance,
  fetchExchangeTickers,
  fetchKlines,
  fetchOpenLivePositions,
  fetchRecentTradeExtremes,
  fetchRecentTradeFlow,
  fetchSingleSymbolPrice,
  getApiEnvStatus,
  getLotRule,
  getSymbolLotInfo,
  isPositionAlreadyClosedError,
  setBybitPositionTp,
  setBybitProfitLockStopLoss,
  type BybitEnv,
  type Candle,
  type ExchangeId,
  type KlineInterval,
  type MarketType,
  type TickerEntry,
  type TradeFlowStats,
} from './exchangeClient';
import { readJsonState, writeJsonStateAtomic } from './stateStore';
import {
  detectBreakoutCandidateLevels,
  type CascadeSensitivity,
} from '../src/utils/cascades';
import {
  detectSingleCandleLevels,
  evaluateSingleCandleBreakout,
  SINGLE_STYLE_PRESETS,
  type SingleCandleStyle,
} from '../src/utils/singleCandleLevels';
import {
  analyzeWavesAndLevels,
  clampTpBeforeLevel,
  computeDcaAmounts,
  getEffectiveWaveMinPct,
  measureRulerPct,
  resolveTradeSide,
  type DcaMode,
  type RulerMeasureMode,
  type TradeDirectionMode,
  type WavePreset,
} from '../src/utils/waves';
import type {
  VolatilityAnalysisPayload,
  VolatilityCycleBucket,
  VolatilityCycleKind,
  VolatilityProposal,
  VolatilityProposalChange,
} from '../src/types/market';

export type BotMode = 'demo' | 'live';
export type WatchMode = 'top10' | 'custom' | 'top10_plus_custom';
export type DirectionMode = 'dip_long' | 'pump_short' | 'contrarian';
export type EntryMode = 'cascade_only' | 'spike';
export type PositionSide = 'LONG' | 'SHORT';
export type CloseReason =
  | 'take_profit'
  | 'trailing_tp'
  | 'partial_tp'
  | 'stop_loss'
  | 'manual'
  | 'timeout'
  | 'external';

export type ScreenerRankMode =
  | 'hyper_volatile'
  | 'active_volatile'
  | 'volatility'
  | 'change24h'
  | 'volume';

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
  exchange: ExchangeId; // Single active exchange: 'bybit' (default) or 'binance'
  market: MarketType; // 'futures' | 'spot'
  bybitEnv: BybitEnv; // 'demo' | 'testnet' | 'mainnet'
  demoStartBalance: number;
  wavePreset: WavePreset; // 'large' | 'normal' | 'frequent'
  waveTimeframe: KlineInterval; // Active candle timeframe for wave analysis & bot entries
  customWaveMinPct: number; // 0 = use preset default
  entryOffsetPct: number; // Ruler offset % past wave level
  tradeDirection: TradeDirectionMode; // 'rebound' | 'breakout'
  rulerMode: RulerMeasureMode; // 'level_to_extreme' | 'level_to_close' | 'full_candle'
  dcaMode: DcaMode; // 'auto' | 'manual'
  dcaCount: number; // Number of averaging orders (0..10)
  dcaMultiplier: number; // Volume multiplier for auto DCA (e.g. 1.5)
  dcaManualAmounts: number[]; // Manual USDT amounts per DCA step
  enterIntrabar: boolean; // Enter immediately on intrabar breach without waiting for candle close
  showFutureCards: boolean; // Show future entry preview cards right of chart
  showLevels: boolean;
  showWaves: boolean;
  showBrokenLevels: boolean;
  memoryEnabled: boolean;
  showAutoRuler: boolean;
  rankMode: ScreenerRankMode;
  minVolume24hUsd: number; // Minimum 24h volume filter
  maxVolume24hUsd: number; // Maximum 24h volume filter
  volatilityThresholdPct?: number; // Default 1.5% for Top-10 1m spike counting
  topLimit: number; // Working screener coin count
  watchMode: WatchMode;
  customSymbols: string[];
  entryMode: EntryMode;
  cascadeTf: KlineInterval;
  cascadeSensitivity: CascadeSensitivity;
  cascadeMaxLevels: number;
  cascadeReversalPct: number;
  spikeThresholdPct: number;
  entryPullbackPct: number;
  entryPullbackMinMovePct: number;
  entryAutoPullback: boolean;
  entrySoftCancelEnabled: boolean;
  spikeWindowSec: 10 | 30 | 60 | 180 | 300;
  singleCandleTf: KlineInterval;
  singleCandleStyle: SingleCandleStyle;
  singleCandleMinBreakPct: number;
  singleCandleTpBufferPct: number;
  singleCandleMinQuality: number;
  directionMode: DirectionMode;
  takeProfitPct: number; // Fixed TP target from average entry price
  trailingTpEnabled: boolean;
  trailingActivationPct: number; // 0 = activate at takeProfitPct
  trailingCallbackPct: number;
  trailingAutoCallback: boolean;
  trailingConfirmSec: number;
  trailingPartialEnabled: boolean;
  trailingPartialPct: number;
  stopLossPct: number; // 0 = no stop-loss (DCA mode)
  dailyLossLimitUsd: number;
  dcaEnabled: boolean;
  dcaStepPct: number;
  dcaOrderUsdt: number;
  dcaMaxTotalUsdt: number;
  dcaMaxOrders: number;
  maxHoldSec: number;
  marginUsdt: number; // First entry margin in USDT
  leverage: number; // 1..50 for futures (1 for spot)
  maxOpenPositions: number;
  cooldownSec: number;
  feePct: number;
  // Standalone Ultra-Fast Scalping mode (bypasses waves/levels completely when enabled)
  ultraScalpEnabled: boolean;
  ultraScalpTriggerPct: number;
  ultraScalpWindowSec: 10 | 30 | 60 | 180 | 300;
  ultraScalpDirection: TradeDirectionMode;
  ultraScalpTpPct: number;
  ultraScalpTrailingTpEnabled: boolean;
  ultraScalpTrailingActivationPct: number;
  ultraScalpTrailingCallbackPct: number;
  ultraScalpTrailingAutoCallback: boolean;
  ultraScalpTrailingConfirmSec: number;
  ultraScalpTrailingPartialEnabled: boolean;
  ultraScalpTrailingPartialPct: number;
  ultraScalpSlPct: number;
  ultraScalpMarginUsdt: number;
  ultraScalpCooldownSec: number;
  ultraScalpEntryTrailingEnabled: boolean;
  ultraScalpPullbackPct: number;
  ultraScalpPullbackMinMovePct: number;
  ultraScalpEntryAutoPullback: boolean;
  ultraScalpEntrySoftCancelEnabled: boolean;
  ultraScalpAutoVolatilityEnabled: boolean;
  ultraScalpVolWindowMin: 5 | 10 | 15 | 60;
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
  volatility24hPct: number; // (high24h - low24h) / low24h * 100
  autoVolMult?: number;
  activityScore: number; // volatility24hPct * log10(volume24hUsd)
  spikePct: number;
  fundingRatePct?: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  buySharePct: number; // 0..100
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
  side: PositionSide; // LONG = resistance above (break UP by triggerPct -> opens SHORT); SHORT = support below (break DOWN by triggerPct -> opens LONG)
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

const STABLE_BASES = new Set([
  'USDC',
  'FDUSD',
  'TUSD',
  'USDP',
  'DAI',
  'BUSD',
  'USTC',
  'EUR',
  'XAUT',
  'PAXG',
  'USDE',
  'PYUSD',
]);

interface PriceSample {
  time: number;
  price: number;
}

interface PendingBreakout {
  key: string;
  exchange: ExchangeId;
  market: MarketType;
  symbol: string;
  kind: 'auto_cascade' | 'manual_cascade' | 'spike' | 'single_candle' | 'wave' | 'ultra_scalp';
  tradeSide: PositionSide;
  refPrice: number;
  currentPrice: number;
  bestPrice: number;
  bestMovePct: number;
  thresholdPct: number;
  armedAt: number;
  lastPeakAt: number;
  pullbackBreachedAt?: number;
  levelKey?: string;
  cascadeId?: string;
  cascadeSide?: PositionSide;
  cascadeTf?: KlineInterval;
  takeProfitPctOverride?: number;
  stopLossPctOverride?: number;
  triggerWindowSec?: number;
  tpBufferPct?: number;
  levelQuality?: number;
}

const MAX_SAMPLE_AGE_MS = 10 * 60 * 1000;
const TICK_INTERVAL_MS = 500;
const POSITION_TICK_INTERVAL_MS = 250;
const POSITION_PRICE_STALE_MS = 450;
const DCA_WICK_CHECK_INTERVAL_MS = 1200;
const PRICE_TOUCH_EPS = 1e-9;
const FLOW_REFRESH_MS = 8000;
const LIVE_SYNC_INTERVAL_MS = 2000;
const LIVE_SYNC_GRACE_MS = 6000;
const PEAK_STALL_CONFIRM_MS = 4500;
const ERROR_RETRY_BASE_MS = 10_000;

interface DcaBreachState {
  targetPrice: number;
  breachPrice: number;
  breachedAt: number;
  source: 'tick' | 'ws' | 'trades' | 'candle';
}

interface WsWatcherState {
  socket: WebSocket | null;
  exchange: ExchangeId;
  market: MarketType;
  symbolsKey: string;
  symbols: Set<string>;
  pingTimer: ReturnType<typeof setInterval> | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  closing: boolean;
  retryCount: number;
}
const ERROR_RETRY_REPEAT2_MS = 20_000;
const ERROR_RETRY_REPEAT3_MS = 45_000;
const LOG_DEDUP_WINDOW_MS = 30_000;
const MAX_HISTORY = 250;
const MAX_EVENTS = 120;

const TOP10_REFRESH_MS = 15_000;
const TOP10_SCAN_LIMIT = 56;
const VOLATILE_POOL_SIZE = 25;
const KLINE_CACHE_REFRESH_MS = 8_000;
const FAST_SIGNAL_SCAN_MS = 250;
const SIGNAL_MAX_AGE_MS = 3 * 60 * 1000;

const DEFAULT_BOT_CONFIG: BotConfig = {
  running: false,
  mode: 'demo',
  exchange: 'bybit',
  market: 'futures',
  bybitEnv: 'demo',
  demoStartBalance: 10000,
  wavePreset: 'normal',
  waveTimeframe: '1m',
  customWaveMinPct: 0,
  entryOffsetPct: 1.5,
  tradeDirection: 'rebound',
  rulerMode: 'level_to_extreme',
  dcaMode: 'auto',
  dcaCount: 3,
  dcaMultiplier: 1.5,
  dcaManualAmounts: [150, 225, 337.5],
  enterIntrabar: false,
  showFutureCards: true,
  showLevels: true,
  showWaves: true,
  showBrokenLevels: false,
  memoryEnabled: true,
  showAutoRuler: true,
  rankMode: 'hyper_volatile',
  minVolume24hUsd: 12_000_000,
  maxVolume24hUsd: 10_000_000_000,
  volatilityThresholdPct: 1.5,
  topLimit: 30,
  watchMode: 'top10',
  customSymbols: ['BTC', 'ETH', 'SOL'],
  entryMode: 'cascade_only',
  cascadeTf: '1m',
  cascadeSensitivity: 'normal',
  cascadeMaxLevels: 4,
  cascadeReversalPct: 0,
  spikeThresholdPct: 1.4,
  entryPullbackPct: 0,
  entryPullbackMinMovePct: 0,
  entryAutoPullback: false,
  entrySoftCancelEnabled: false,
  spikeWindowSec: 60,
  singleCandleTf: '1m',
  singleCandleStyle: 'quality',
  singleCandleMinBreakPct: 1.4,
  singleCandleTpBufferPct: 0.2,
  singleCandleMinQuality: 52,
  directionMode: 'contrarian',
  takeProfitPct: 2.1,
  trailingTpEnabled: false,
  trailingActivationPct: 0,
  trailingCallbackPct: 0.3,
  trailingAutoCallback: false,
  trailingConfirmSec: 0,
  trailingPartialEnabled: false,
  trailingPartialPct: 50,
  stopLossPct: 0,
  dailyLossLimitUsd: 0,
  dcaEnabled: true,
  dcaStepPct: 2.0,
  dcaOrderUsdt: 150,
  dcaMaxTotalUsdt: 812.5,
  dcaMaxOrders: 3,
  maxHoldSec: 0,
  marginUsdt: 100,
  leverage: 1,
  maxOpenPositions: 3,
  cooldownSec: 30,
  feePct: 0.055,
  ultraScalpEnabled: false,
  ultraScalpTriggerPct: 1.5,
  ultraScalpWindowSec: 60,
  ultraScalpDirection: 'rebound',
  ultraScalpTpPct: 0.6,
  ultraScalpTrailingTpEnabled: false,
  ultraScalpTrailingActivationPct: 0,
  ultraScalpTrailingCallbackPct: 0.25,
  ultraScalpTrailingAutoCallback: false,
  ultraScalpTrailingConfirmSec: 0,
  ultraScalpTrailingPartialEnabled: false,
  ultraScalpTrailingPartialPct: 50,
  ultraScalpSlPct: 0,
  ultraScalpMarginUsdt: 10,
  ultraScalpCooldownSec: 30,
  ultraScalpEntryTrailingEnabled: false,
  ultraScalpPullbackPct: 0.5,
  ultraScalpPullbackMinMovePct: 0,
  ultraScalpEntryAutoPullback: false,
  ultraScalpEntrySoftCancelEnabled: false,
  ultraScalpAutoVolatilityEnabled: false,
  ultraScalpVolWindowMin: 15,
  ultraScalpUseDca: false,
  ultraScalpDcaStepPct: 2.5,
  ultraScalpDcaCount: 2,
  ultraScalpDcaOrderUsdt: 0,
  ultraScalpDcaManualAmounts: [],
};

class TradingBotEngine {
  private config: BotConfig = { ...DEFAULT_BOT_CONFIG };
  private demoStartBalance = 10000;
  private demoBalance = 10000;

  private priceHistory = new Map<string, PriceSample[]>();
  private latestTickers = new Map<string, TickerEntry>();
  private tradeFlows = new Map<string, TradeFlowStats>();
  private top10Symbols: string[] = [];
  private hyperTop10Symbols: string[] = [];
  private hyperTop10Scores = new Map<string, number>();
  private volatileTop10: VolatileCoinRow[] = [];
  private scannedPairsCount = 0;
  private top10UpdatedAt = 0;
  private top10Busy = false;
  private lastScreenerUpdatedAt = 0;
  private lastFlowUpdatedAt = 0;
  private lastTickerFetchError: string | null = null;

  private openPositions: OpenPosition[] = [];
  private tradeHistory: ClosedTrade[] = [];
  private events: BotEvent[] = [];
  private manualCascades: ManualCascade[] = [];
  private manualCascadeAttempts = new Map<string, number>();
  private klineCache = new Map<string, { candles: Candle[]; fetchedAt: number }>();
  private klineCursor = 0;
  private klineBusy = false;
  private tradedAutoLevels = new Set<string>();
  private tradedSingleLevels = new Set<string>();
  private tradedWaveLevels = new Set<string>();
  private pendingBreakouts = new Map<string, PendingBreakout>();
  private cooldownUntil = new Map<string, number>();
  private errorCooldowns = new Map<
    string,
    { until: number; lastMsg: string; repeatCount: number }
  >();
  private dailyLossTriggeredDate: string | null = null;

  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private fastSignalTimer: ReturnType<typeof setInterval> | null = null;
  private tickBusy = false;
  private positionTickBusy = false;
  private fastScanBusy = false;
  private flowBusy = false;
  private liveSyncBusy = false;
  private lastLiveSyncAt = 0;
  private liveWalletUsdt: number | null = null;
  private liveAvailableUsdt: number | null = null;
  private liveBalanceUpdatedAt = 0;
  private liveBalanceBusy = false;
  private detectedFeePct: number | null = null;
  private volatilityAnalysis: VolatilityAnalysisPayload | null = null;
  private dismissedVolSignature: { sig: string; until: number } | null = null;
  private lastVolAnalyzeAt = 0;

  private dcaInFlight = new Set<string>();
  private closeInFlight = new Set<string>();
  private openInFlight = new Set<string>();
  private lastFastCheckAt = new Map<string, number>();
  private dcaBreaches = new Map<string, DcaBreachState>();
  private lastPositionPriceAt = new Map<string, number>();
  private lastWickCheckAt = new Map<string, number>();
  private wickCheckBusy = new Set<string>();
  private exchangeClockOffsetMs = new Map<ExchangeId, number>();
  private wsWatchers = new Map<string, WsWatcherState>();
  private lastStrategyLogAt = 0;
  private lastWaveScanAt = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private shutdownHookRegistered = false;
  private lastLiveImportAt = 0;
  private circuitBreakerError: {
    message: string;
    hint?: string;
    symbol?: string;
    time: number;
  } | null = null;

  constructor() {
    const restored = this.loadPersistedState();
    const env = getApiEnvStatus();
    if (!restored) {
      this.config.bybitEnv = env.bybitEnv;
      this.logEvent('info', 'Терминал ErosTrading запущен. Сканер Топ-25 Bybit готов к работе.');
      this.persistState();
    } else {
      // Keep trading safely locked to 1x (no leverage)
      this.config.leverage = 1;
      const openCount = this.openPositions.length;
      const histCount = this.tradeHistory.length;
      this.logEvent(
        'info',
        `Прогресс восстановлен: ${openCount} активных сделок, ${histCount} в истории${this.config.running ? ' · бот продолжает работу' : ''}.`
      );
      this.persistState();
    }
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistState();
    }, 450);
  }

  private persistState() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const trimSet = (s: Set<string>, limit = 600) => {
      const arr = Array.from(s);
      return arr.length > limit ? arr.slice(arr.length - limit) : arr;
    };
    writeJsonStateAtomic('bot-state.json', {
      version: 1,
      savedAt: Date.now(),
      config: this.config,
      demoStartBalance: this.demoStartBalance,
      demoBalance: this.demoBalance,
      openPositions: this.openPositions,
      tradeHistory: this.tradeHistory.slice(0, MAX_HISTORY),
      events: this.events.slice(0, MAX_EVENTS),
      manualCascades: this.manualCascades,
      tradedAutoLevels: trimSet(this.tradedAutoLevels),
      tradedSingleLevels: trimSet(this.tradedSingleLevels),
      tradedWaveLevels: trimSet(this.tradedWaveLevels),
      dailyLossTriggeredDate: this.dailyLossTriggeredDate,
    });
  }

  private loadPersistedState(): boolean {
    const saved = readJsonState<{
      version?: number;
      config?: Partial<BotConfig>;
      demoStartBalance?: number;
      demoBalance?: number;
      openPositions?: OpenPosition[];
      tradeHistory?: ClosedTrade[];
      events?: BotEvent[];
      manualCascades?: ManualCascade[];
      tradedAutoLevels?: string[];
      tradedSingleLevels?: string[];
      tradedWaveLevels?: string[];
      dailyLossTriggeredDate?: string | null;
    }>('bot-state.json');

    if (!saved || typeof saved !== 'object') return false;
    const env = getApiEnvStatus();

    if (saved.config && typeof saved.config === 'object') {
      this.config = {
        ...DEFAULT_BOT_CONFIG,
        ...saved.config,
        leverage: 1,
      };
      // If mode was live but API keys are currently missing on server, safely fall back to demo
      if (this.config.mode === 'live') {
        const ok = this.config.exchange === 'bybit' ? env.bybitConfigured : env.binanceConfigured;
        if (!ok) {
          this.config.mode = 'demo';
        }
      }
    }

    if (typeof saved.demoStartBalance === 'number' && Number.isFinite(saved.demoStartBalance) && saved.demoStartBalance >= 10) {
      this.demoStartBalance = saved.demoStartBalance;
    }
    if (typeof saved.demoBalance === 'number' && Number.isFinite(saved.demoBalance) && saved.demoBalance >= 0) {
      this.demoBalance = saved.demoBalance;
    }

    if (Array.isArray(saved.openPositions)) {
      this.openPositions = saved.openPositions.filter(
        (p): p is OpenPosition =>
          Boolean(p && typeof p.id === 'string' && typeof p.symbol === 'string' && Number.isFinite(p.entryPrice) && p.entryPrice > 0 && Number.isFinite(p.qty) && p.qty > 0)
      );
    }
    if (Array.isArray(saved.tradeHistory)) {
      this.tradeHistory = saved.tradeHistory
        .filter((t): t is ClosedTrade => Boolean(t && typeof t.id === 'string' && typeof t.symbol === 'string'))
        .slice(0, MAX_HISTORY);
    }
    if (Array.isArray(saved.events)) {
      this.events = saved.events
        .filter((e): e is BotEvent => Boolean(e && typeof e.id === 'string' && typeof e.message === 'string'))
        .slice(0, MAX_EVENTS);
    }
    if (Array.isArray(saved.manualCascades)) {
      this.manualCascades = saved.manualCascades.filter(
        (c): c is ManualCascade => Boolean(c && typeof c.id === 'string' && typeof c.symbol === 'string' && Number.isFinite(c.price) && c.price > 0)
      );
    }
    if (Array.isArray(saved.tradedAutoLevels)) {
      this.tradedAutoLevels = new Set(saved.tradedAutoLevels.filter((x) => typeof x === 'string'));
    }
    if (Array.isArray(saved.tradedSingleLevels)) {
      this.tradedSingleLevels = new Set(saved.tradedSingleLevels.filter((x) => typeof x === 'string'));
    }
    if (Array.isArray(saved.tradedWaveLevels)) {
      this.tradedWaveLevels = new Set(saved.tradedWaveLevels.filter((x) => typeof x === 'string'));
    }
    if (typeof saved.dailyLossTriggeredDate === 'string' || saved.dailyLossTriggeredDate === null) {
      this.dailyLossTriggeredDate = saved.dailyLossTriggeredDate;
    }
    return true;
  }

  public startLoop() {
    if (!this.shutdownHookRegistered) {
      this.shutdownHookRegistered = true;
      const flush = () => {
        this.persistState();
      };
      process.once('SIGTERM', flush);
      process.once('SIGINT', flush);
      process.once('beforeExit', flush);
    }
    this.syncPositionWsWatchers();
    const env = getApiEnvStatus();
    if (
      this.config.market === 'futures' &&
      ((this.config.exchange === 'bybit' && env.bybitConfigured) ||
        (this.config.exchange === 'binance' && env.binanceConfigured))
    ) {
      void this.syncLivePositions({ importMissing: true });
      void this.refreshLiveWalletBalance(true);
    }
    if (!this.loopTimer) {
      void this.tick();
      this.loopTimer = setInterval(() => {
        void this.tick();
      }, TICK_INTERVAL_MS);
    }
    if (!this.positionTimer) {
      this.positionTimer = setInterval(() => {
        void this.positionMonitorTick();
      }, POSITION_TICK_INTERVAL_MS);
    }
    if (!this.fastSignalTimer) {
      this.fastSignalTimer = setInterval(() => {
        void this.runFastWaveScan();
      }, FAST_SIGNAL_SCAN_MS);
    }
  }

  private logEvent(level: BotEvent['level'], message: string, hint?: string) {
    const now = Date.now();
    if (level === 'warn' || level === 'error') {
      const checkLimit = Math.min(this.events.length, 12);
      for (let i = 0; i < checkLimit; i++) {
        const ev = this.events[i];
        if (ev.level !== level || now - ev.time > LOG_DEDUP_WINDOW_MS) continue;
        const baseMsg = ev.message.replace(/\s*\(×\d+\)$/, '');
        if (baseMsg === message) {
          const match = ev.message.match(/\(×(\d+)\)$/);
          const nextCount = match ? Number(match[1]) + 1 : 2;
          ev.message = `${message} (×${nextCount})`;
          ev.time = now;
          if (hint) ev.hint = hint;
          if (i > 0) {
            this.events.splice(i, 1);
            this.events.unshift(ev);
          }
          return;
        }
      }
    }

    this.events.unshift({
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      time: now,
      level,
      message,
      ...(hint ? { hint } : {}),
    });
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    this.scheduleSave();
  }

  private isErrorCoolingDown(key: string): boolean {
    const entry = this.errorCooldowns.get(key);
    if (!entry) return false;
    return entry.until > Date.now();
  }

  private getErrorCooldownMessage(key: string): string | undefined {
    const entry = this.errorCooldowns.get(key);
    if (!entry || entry.until <= Date.now()) return undefined;
    return entry.lastMsg;
  }

  private recordOrderError(key: string, message: string): number {
    const now = Date.now();
    const prev = this.errorCooldowns.get(key);
    const repeatCount = prev && prev.lastMsg === message ? prev.repeatCount + 1 : 1;
    const waitMs =
      repeatCount >= 3
        ? ERROR_RETRY_REPEAT3_MS
        : repeatCount === 2
        ? ERROR_RETRY_REPEAT2_MS
        : ERROR_RETRY_BASE_MS;

    this.errorCooldowns.set(key, {
      until: now + waitMs,
      lastMsg: message,
      repeatCount,
    });
    return waitMs;
  }

  private clearOrderError(key: string) {
    this.errorCooldowns.delete(key);
  }

  private clearAllErrorCooldowns() {
    this.errorCooldowns.clear();
  }

  private key(exchange: ExchangeId, market: MarketType, symbol: string) {
    return `${exchange}:${market}:${symbol}`;
  }

  private pushSample(market: MarketType, entry: TickerEntry) {
    const k = this.key(entry.exchange, market, entry.symbol);
    this.latestTickers.set(k, entry);
    let arr = this.priceHistory.get(k);
    if (!arr) {
      arr = [];
      this.priceHistory.set(k, arr);
    }
    arr.push({ time: entry.timestamp, price: entry.lastPrice });
    const cutoff = entry.timestamp - MAX_SAMPLE_AGE_MS;
    while (arr.length > 0 && arr[0].time < cutoff) {
      arr.shift();
    }
  }

  private getSpikePct(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    windowSec: number
  ): { spikePct: number; samples: number } {
    const arr = this.priceHistory.get(this.key(exchange, market, symbol));
    if (!arr || arr.length < 2) return { spikePct: 0, samples: arr?.length ?? 0 };
    const latest = arr[arr.length - 1];
    const targetTime = latest.time - windowSec * 1000;
    let ref = arr[0];
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].time <= targetTime) {
        ref = arr[i];
        break;
      }
    }
    if (!ref || ref.price <= 0) return { spikePct: 0, samples: arr.length };
    return { spikePct: ((latest.price - ref.price) / ref.price) * 100, samples: arr.length };
  }

  private getMonitoredSymbols(): string[] {
    const customSet = this.config.customSymbols
      .map((s) => (s.endsWith('USDT') ? s : `${s}USDT`))
      .filter((s) => /^[A-Z0-9]{1,14}USDT$/.test(s));

    if (this.config.watchMode === 'custom') return Array.from(new Set(customSet));

    const autoPool =
      this.config.entryMode === 'spike' && this.hyperTop10Symbols.length > 0
        ? Array.from(new Set([...this.hyperTop10Symbols, ...this.top10Symbols]))
        : [...this.top10Symbols];

    if (this.config.watchMode === 'top10') return autoPool;
    return Array.from(new Set([...autoPool, ...customSet]));
  }

  private async refreshTradeFlows(exchange: ExchangeId, market: MarketType, symbols: string[]) {
    if (this.flowBusy || !symbols.length) return;
    this.flowBusy = true;
    try {
      const target = symbols.slice(0, VOLATILE_POOL_SIZE);
      const FLOW_CHUNK = 6;
      for (let i = 0; i < target.length; i += FLOW_CHUNK) {
        const chunk = target.slice(i, i + FLOW_CHUNK);
        const results = await Promise.allSettled(
          chunk.map(async (sym) => ({
            sym,
            flow: await fetchRecentTradeFlow(exchange, market, sym),
          }))
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value.flow) {
            this.tradeFlows.set(this.key(exchange, market, r.value.sym), r.value.flow);
          }
        }
        if (i + FLOW_CHUNK < target.length) {
          await new Promise((r) => setTimeout(r, 120));
        }
      }
      this.lastFlowUpdatedAt = Date.now();
    } finally {
      this.flowBusy = false;
    }
  }

  private async tick() {
    if (this.tickBusy) return;
    this.tickBusy = true;
    try {
      const { exchange, market } = this.config;
      const [tickers] = await Promise.all([
        fetchExchangeTickers(exchange, market),
        ensureLotRules(),
      ]);
      if (!tickers.length) {
        this.lastTickerFetchError = `Временно нет ответа от ${exchange === 'bybit' ? 'Bybit' : 'Binance'}.`;
        return;
      }
      this.lastTickerFetchError = null;
      this.lastScreenerUpdatedAt = Date.now();

      for (const t of tickers) this.pushSample(market, t);

      this.top10Symbols = this.selectTop10Symbols(tickers);
      this.hyperTop10Symbols = this.selectHyperTop10Symbols(tickers);

      if (!this.top10Busy && Date.now() - this.top10UpdatedAt >= TOP10_REFRESH_MS) {
        void this.refreshVolatileTop10(tickers);
      }

      if (Date.now() - this.lastFlowUpdatedAt >= FLOW_REFRESH_MS) {
        const flowSymbols = Array.from(
          new Set([
            ...this.volatileTop10.map((r) => r.symbol),
            ...this.top10Symbols.slice(0, 10),
          ])
        );
        void this.refreshTradeFlows(exchange, market, flowSymbols);
      }

      const envNow = getApiEnvStatus();
      const canImportLive =
        this.config.mode === 'live' &&
        this.config.market === 'futures' &&
        ((this.config.exchange === 'bybit' && envNow.bybitConfigured) ||
          (this.config.exchange === 'binance' && envNow.binanceConfigured));
      const hasLivePos = this.openPositions.some((p) => p.mode === 'live' && p.market === 'futures');
      if (canImportLive && Date.now() - this.lastLiveImportAt >= 15_000) {
        this.lastLiveImportAt = Date.now();
        void this.syncLivePositions({ importMissing: true });
      } else if (Date.now() - this.lastLiveSyncAt >= LIVE_SYNC_INTERVAL_MS && hasLivePos) {
        void this.syncLivePositions({ importMissing: false });
      }
      if (canImportLive) {
        const balInterval = hasLivePos ? 2000 : 5000;
        if (Date.now() - this.liveBalanceUpdatedAt >= balInterval) {
          void this.refreshLiveWalletBalance(false);
        }
      }

      if (
        this.config.ultraScalpEnabled &&
        this.config.ultraScalpAutoVolatilityEnabled &&
        Date.now() - this.lastVolAnalyzeAt >= 30_000
      ) {
        this.analyzeUltraScalpVolatility(false);
      }

      await this.evaluateOpenPositions();

      if (this.config.running && !this.circuitBreakerError) {
        if (this.config.ultraScalpEnabled) {
          await this.scanUltraScalp();
        } else if (Date.now() - this.lastWaveScanAt >= KLINE_CACHE_REFRESH_MS) {
          this.lastWaveScanAt = Date.now();
          await this.scanWaveBreakouts();
        }
      }
    } catch {
      this.lastTickerFetchError = 'Ошибка обновления рынка.';
    } finally {
      this.tickBusy = false;
    }
  }

  public async refreshVolatileTop10(tickersArg?: TickerEntry[]): Promise<VolatileCoinRow[]> {
    if (this.top10Busy) return this.volatileTop10;
    this.top10Busy = true;
    try {
      await ensureLotRules().catch(() => {});
      const { exchange, market } = this.config;
      const volThresholdPct =
        Number.isFinite(Number(this.config.volatilityThresholdPct)) &&
        Number(this.config.volatilityThresholdPct) > 0
          ? Number(this.config.volatilityThresholdPct)
          : 1.5;

      let tickers = tickersArg;
      if (!tickers || !tickers.length) {
        tickers = await fetchExchangeTickers(exchange, market);
        for (const t of tickers) this.pushSample(market, t);
      }
      if (!tickers.length) return this.volatileTop10;

      // Filter for truly tradable USDT perpetuals: volume >= $12M + tight spread (<= 0.35%)
      const minVol = Math.max(12_000_000, this.config.minVolume24hUsd || 12_000_000);
      const calcSpreadPct = (t: TickerEntry): number => {
        if (t.bidPrice > 0 && t.askPrice > 0 && t.askPrice >= t.bidPrice) {
          return ((t.askPrice - t.bidPrice) / t.askPrice) * 100;
        }
        return 0;
      };
      let pool = tickers.filter(
        (t) =>
          !STABLE_BASES.has(t.baseAsset) &&
          t.lastPrice > 0 &&
          t.volume24hUsd >= minVol &&
          calcSpreadPct(t) <= 0.35
      );
      if (pool.length < VOLATILE_POOL_SIZE) {
        pool = tickers.filter(
          (t) =>
            !STABLE_BASES.has(t.baseAsset) &&
            t.lastPrice > 0 &&
            t.volume24hUsd >= 5_000_000 &&
            calcSpreadPct(t) <= 0.5
        );
      }

      // Pre-select Top-56 combining 24h range volatility, log-scaled turnover, spread tightness, and known trades/min
      const preRanked = [...pool]
        .map((t) => {
          const range24hPct =
            t.low24h > 0 && t.high24h >= t.low24h
              ? ((t.high24h - t.low24h) / t.low24h) * 100
              : Math.abs(t.priceChange24hPct);
          const flow = this.tradeFlows.get(this.key(exchange, market, t.symbol));
          const tpm = flow?.tradesPerMin ?? 0;
          const volLog = Math.log10(Math.max(10, t.volume24hUsd));
          const spreadPct = calcSpreadPct(t);
          const spreadFactor = spreadPct <= 0.05 ? 1.08 : spreadPct <= 0.15 ? 1.0 : 0.85;
          const activityBoost = tpm > 0 ? 1 + Math.min(0.55, Math.log10(1 + tpm) * 0.18) : 1;
          const preScore = range24hPct * volLog * spreadFactor * activityBoost;
          return { t, preScore, spreadPct };
        })
        .sort((a, b) => b.preScore - a.preScore)
        .slice(0, TOP10_SCAN_LIMIT);

      const tf: KlineInterval = this.config.ultraScalpEnabled
        ? '1m'
        : this.config.waveTimeframe || '1m';
      const rows: Array<VolatileCoinRow & { score: number }> = [];
      const CHUNK = 8;
      for (let i = 0; i < preRanked.length; i += CHUNK) {
        const batch = preRanked.slice(i, i + CHUNK);
        const results = await Promise.allSettled(
          batch.map(async ({ t, spreadPct }) => {
            // Load 100 candles on active wave timeframe per coin, rank by last 60
            const candles = await fetchKlines(exchange, market, t.symbol, tf, 100);
            if (candles.length < 20) return null;
            this.klineCache.set(`${exchange}:${market}:${tf}:${t.symbol}`, {
              candles,
              fetchedAt: Date.now(),
            });
            const win = candles.slice(-60);
            let spikes15 = 0;
            let spikes20 = 0;
            let sumRange = 0;
            let maxRange = 0;
            for (const c of win) {
              if (c.low <= 0) continue;
              const rangePct = ((c.high - c.low) / c.low) * 100;
              sumRange += rangePct;
              if (rangePct >= volThresholdPct) spikes15 += 1;
              if (rangePct >= 2.0) spikes20 += 1;
              if (rangePct > maxRange) maxRange = rangePct;
            }
            const avgRange = win.length > 0 ? sumRange / win.length : 0;

            // Real tradable multi-factor score:
            // 1) Ongoing candle volatility (cap maxRange so one freak wick cannot hijack Top-1)
            const volScore =
              spikes15 * 12 + spikes20 * 16 + avgRange * 34 + Math.min(maxRange, 12) * 4;
            // 2) Liquidity / 24h turnover multiplier
            const volLog = Math.log10(Math.max(1_000_000, t.volume24hUsd));
            const volumeMultiplier = 0.75 + Math.max(0, volLog - 6.5) * 0.22;
            // 3) Live trade activity (trades/min) + dead-coin penalty
            const flow = this.tradeFlows.get(this.key(exchange, market, t.symbol));
            const tradesPerMin = flow?.tradesPerMin ?? 0;
            const tradesBonus =
              tradesPerMin > 0 ? Math.min(0.65, Math.log10(1 + tradesPerMin) * 0.22) : 0;
            const deadPenalty = flow && tradesPerMin < 15 ? 0.55 : 1;
            // 4) Bid-ask spread tradability multiplier
            const spreadMultiplier = spreadPct <= 0.05 ? 1.06 : spreadPct <= 0.15 ? 1.0 : 0.85;

            const score =
              volScore * volumeMultiplier * (1 + tradesBonus) * spreadMultiplier * deadPenalty;

            const sparkline = candles.slice(-24).map((c) => c.close);
            const analysis = analyzeWavesAndLevels(candles, {
              preset: this.config.wavePreset,
              customWaveMinPct: this.config.customWaveMinPct,
              entryOffsetPct: this.config.entryOffsetPct,
              takeProfitPct: this.config.takeProfitPct,
              stopLossPct: this.config.stopLossPct,
              rulerMode: this.config.rulerMode,
              tradeDirection: this.config.tradeDirection,
              includeFormingCandle: this.config.enterIntrabar,
            });
            const latestSig = analysis.signals[0] ?? null;

            return {
              rank: 0,
              symbol: t.symbol,
              baseAsset: t.baseAsset,
              price: t.lastPrice,
              priceChange24hPct: t.priceChange24hPct,
              candles15Count: spikes15,
              candles20Count: spikes20,
              avg1mPct: Math.round(avgRange * 100) / 100,
              max1mPct: Math.round(maxRange * 100) / 100,
              volume24hUsd: t.volume24hUsd,
              tradesPerMin,
              spreadPct: Math.round(spreadPct * 1000) / 1000,
              activityScore: Math.round(score),
              sparkline,
              score,
              lastSignal: latestSig
                ? {
                    tradeSide: latestSig.tradeSide,
                    measuredPct: Math.round(latestSig.measuredPct * 100) / 100,
                    time: latestSig.time,
                    outcome: latestSig.outcome,
                  }
                : null,
              hasOpenPosition: this.openPositions.some(
                (p) => p.exchange === exchange && p.symbol === t.symbol
              ),
            };
          })
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) rows.push(r.value);
        }
        if (i + CHUNK < preRanked.length) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }

      rows.sort((a, b) => b.score - a.score);

      this.scannedPairsCount = preRanked.length;
      this.volatileTop10 = rows.slice(0, VOLATILE_POOL_SIZE).map(({ score: _s, ...row }, idx) => ({
        ...row,
        rank: idx + 1,
      }));
      this.top10UpdatedAt = Date.now();
      this.syncPositionWsWatchers();
      if (this.config.ultraScalpEnabled && this.config.ultraScalpAutoVolatilityEnabled) {
        this.analyzeUltraScalpVolatility(false);
      }
      return this.volatileTop10;
    } finally {
      this.top10Busy = false;
    }
  }

  private async scanWaveBreakouts() {
    if (this.circuitBreakerError || this.config.ultraScalpEnabled) return;
    const {
      exchange,
      market,
      wavePreset,
      waveTimeframe,
      customWaveMinPct,
      entryOffsetPct,
      takeProfitPct,
      stopLossPct,
      rulerMode,
      tradeDirection,
      enterIntrabar,
    } = this.config;
    const tf: KlineInterval = waveTimeframe || '1m';
    const maxSigAgeMs = this.getWaveSignalMaxAgeMs(tf);

    // Bot trades strictly on the Top-20 from the screener using the selected timeframe
    const poolSymbols = this.volatileTop10.map((r) => r.symbol);
    if (!poolSymbols.length) return;

    const now = Date.now();
    // Fetch 280 candles on active timeframe per Top-20 coin for fresh signal scan
    const fetched = await Promise.allSettled(
      poolSymbols.map(async (symbol) => ({
        symbol,
        candles: await fetchKlines(exchange, market, symbol, tf, 280),
      }))
    );

    for (const item of fetched) {
      if (this.circuitBreakerError || !this.config.running) return;
      if (item.status !== 'fulfilled' || item.value.candles.length < 18) continue;
      const { symbol, candles } = item.value;
      this.klineCache.set(`${exchange}:${market}:${tf}:${symbol}`, {
        candles,
        fetchedAt: Date.now(),
      });

      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol)) continue;
      if ((this.cooldownUntil.get(`${exchange}:${symbol}`) ?? 0) > now) continue;

      const ticker = this.latestTickers.get(this.key(exchange, market, symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      // Always update existing trailing-entry tracker on this symbol first
      const trailingHandled = await this.checkPendingWaveTrailingTick(
        exchange,
        market,
        symbol,
        ticker.lastPrice,
        now,
        Math.max(0, now - ticker.timestamp)
      );
      if (trailingHandled) continue;

      const liveCandles = this.withLiveCandle(candles, tf, ticker.lastPrice, now);
      const analysis = analyzeWavesAndLevels(liveCandles, {
        preset: wavePreset,
        customWaveMinPct,
        entryOffsetPct,
        takeProfitPct,
        stopLossPct,
        rulerMode,
        tradeDirection,
        includeFormingCandle: enterIntrabar,
      });

      // Strictly 1 signal per symbol per scan; ignore signals already traded or expired for this TF
      const freshSig = analysis.signals.find((s) => {
        if (s.outcome !== 'OPEN') return false;
        if (now - s.time > maxSigAgeMs) return false;
        if (this.tradedWaveLevels.has(s.id)) return false;
        return true;
      });
      if (!freshSig) continue;
      if (market === 'spot' && freshSig.tradeSide === 'SHORT') continue;

      await this.handleWaveSignalEntry({
        exchange,
        market,
        symbol,
        price: ticker.lastPrice,
        freshSig,
        priceAgeMs: Math.max(0, now - ticker.timestamp),
        now,
      });
      if (this.circuitBreakerError) return;
    }
  }

  /** Handles wave breakout entry immediately OR arms trailing pullback entry when entryPullbackPct > 0. */
  private async handleWaveSignalEntry(params: {
    exchange: ExchangeId;
    market: MarketType;
    symbol: string;
    price: number;
    freshSig: {
      id: string;
      tradeSide: PositionSide;
      levelPrice: number;
      measuredPct: number;
    };
    priceAgeMs: number;
    now: number;
    batchMinPrice?: number;
    batchMaxPrice?: number;
  }) {
    const { exchange, market, symbol, price, freshSig, priceAgeMs, now, batchMinPrice, batchMaxPrice } = params;
    const { entryOffsetPct, takeProfitPct, stopLossPct, entryPullbackPct } = this.config;
    const trailKey = `wave:${exchange}:${symbol}`;

    // Smart hybrid mode:
    // - If move is between default entryOffsetPct and minMoveForTrailing -> fall through and open IMMEDIATELY at default entry!
    // - If a sharp spike hits >= minMoveForTrailing (or minMoveForTrailing === 0) -> automatically switch to Entry Trailing (unlimited peak)!
    const minMoveForTrailing = Math.max(0, this.config.entryPullbackMinMovePct ?? 0);
    const trailingConfigured = entryPullbackPct > 0 || Boolean(this.config.entryAutoPullback);
    if (trailingConfigured) {
      const peakPrice =
        freshSig.tradeSide === 'SHORT'
          ? batchMaxPrice && batchMaxPrice > 0
            ? Math.max(price, batchMaxPrice)
            : price
          : batchMinPrice && batchMinPrice > 0
          ? Math.min(price, batchMinPrice)
          : price;
      const peakMovePct =
        freshSig.levelPrice > 0
          ? freshSig.tradeSide === 'SHORT'
            ? ((peakPrice - freshSig.levelPrice) / freshSig.levelPrice) * 100
            : ((freshSig.levelPrice - peakPrice) / freshSig.levelPrice) * 100
          : freshSig.measuredPct;
      const effBestMove = Math.max(freshSig.measuredPct, peakMovePct);
      const shouldArmTrailing = minMoveForTrailing <= 0 || effBestMove >= minMoveForTrailing;

      if (shouldArmTrailing) {
        const existing = this.pendingBreakouts.get(trailKey);
        if (existing) return;
        const effTargetPullback = this.config.entryAutoPullback
          ? Math.round(Math.min(2.5, Math.max(0.3, effBestMove * 0.12)) * 100) / 100
          : entryPullbackPct;
        const immediatePullbackPct =
          peakPrice > 0
            ? freshSig.tradeSide === 'SHORT'
              ? ((peakPrice - price) / peakPrice) * 100
              : ((price - peakPrice) / peakPrice) * 100
            : 0;

        const collapsedPastLevel =
          freshSig.levelPrice > 0 &&
          (freshSig.tradeSide === 'SHORT'
            ? price <= freshSig.levelPrice
            : price >= freshSig.levelPrice);
        const overshotMove =
          freshSig.levelPrice > 0 &&
          immediatePullbackPct > effTargetPullback * 4 &&
          Math.abs((price - freshSig.levelPrice) / freshSig.levelPrice) * 100 < effTargetPullback;

        if (collapsedPastLevel || overshotMove) {
          const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
          this.logEvent(
            'info',
            `Отмена трейлинга входа: ${baseAsset} резко вернулся за уровень (${immediatePullbackPct.toFixed(2)}% откат) — пропуск плохого входа.`
          );
          return;
        }

        // If the very same WS batch both pierced the threshold AND already pulled back >= effTargetPullback, open now
        if (immediatePullbackPct >= effTargetPullback && (this.config.trailingConfirmSec || 0) <= 0) {
          const tfNow: KlineInterval = this.config.waveTimeframe || '1m';
          const tfSecNow = Math.round(this.getKlineDurationMs(tfNow) / 1000);
          const resFast = await this.openPositionInternal({
            exchange,
            market,
            symbol,
            side: freshSig.tradeSide,
            price,
            triggerSpikePct: freshSig.tradeSide === 'SHORT' ? effBestMove : -effBestMove,
            triggerWindowSec: tfSecNow,
            takeProfitPctOverride: takeProfitPct,
            trailingTpEnabledOverride: this.config.trailingTpEnabled,
            trailingActivationPctOverride: this.config.trailingActivationPct,
            trailingCallbackPctOverride: this.config.trailingCallbackPct,
            trailingAutoCallbackOverride: this.config.trailingAutoCallback,
            trailingConfirmSecOverride: this.config.trailingConfirmSec,
            trailingPartialEnabledOverride: this.config.trailingPartialEnabled,
            trailingPartialPctOverride: this.config.trailingPartialPct,
            stopLossPctOverride: stopLossPct,
            levelPriceOverride: freshSig.levelPrice,
            skipFreshPriceFetch: priceAgeMs < 1500,
            triggerLabelOverride: `трейлинг входа${this.config.entryAutoPullback ? ' (авто)' : ''}: пик ${effBestMove.toFixed(2)}% от ${Number(freshSig.levelPrice.toPrecision(6))}, откат ${immediatePullbackPct.toFixed(2)}%`,
          });
          if (resFast.ok) {
            if (this.tradedWaveLevels.size > 1000) {
              const oldest = this.tradedWaveLevels.values().next().value;
              if (oldest) this.tradedWaveLevels.delete(oldest);
            }
            this.tradedWaveLevels.add(freshSig.id);
            this.cooldownUntil.set(`${exchange}:${symbol}`, Date.now() + this.config.cooldownSec * 1000);
          }
          return;
        }

        this.pendingBreakouts.set(trailKey, {
          key: trailKey,
          exchange,
          market,
          symbol,
          kind: 'wave',
          tradeSide: freshSig.tradeSide,
          refPrice: freshSig.levelPrice,
          currentPrice: price,
          bestPrice: peakPrice,
          bestMovePct: effBestMove,
          thresholdPct: entryOffsetPct,
          armedAt: now,
          lastPeakAt: now,
          levelKey: freshSig.id,
          takeProfitPctOverride: takeProfitPct,
          stopLossPctOverride: stopLossPct,
        });
        const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
        this.logEvent(
          'info',
          `Трейлинг входа: ${baseAsset} пробой ${effBestMove.toFixed(2)}% (уровень ${Number(freshSig.levelPrice.toPrecision(6))}) — тянем пик и ждём ${this.config.entryAutoPullback ? 'авто-' : ''}откат ${effTargetPullback}% для входа в ${freshSig.tradeSide}.`
        );
        return;
      }
    }

    const tf: KlineInterval = this.config.waveTimeframe || '1m';
    const tfSec = Math.round(this.getKlineDurationMs(tf) / 1000);
    const res = await this.openPositionInternal({
      exchange,
      market,
      symbol,
      side: freshSig.tradeSide,
      price,
      triggerSpikePct:
        freshSig.tradeSide === 'SHORT' ? freshSig.measuredPct : -freshSig.measuredPct,
      triggerWindowSec: tfSec,
      takeProfitPctOverride: takeProfitPct,
      trailingTpEnabledOverride: this.config.trailingTpEnabled,
      trailingActivationPctOverride: this.config.trailingActivationPct,
      trailingCallbackPctOverride: this.config.trailingCallbackPct,
      trailingAutoCallbackOverride: this.config.trailingAutoCallback,
      trailingConfirmSecOverride: this.config.trailingConfirmSec,
      trailingPartialEnabledOverride: this.config.trailingPartialEnabled,
      trailingPartialPctOverride: this.config.trailingPartialPct,
      stopLossPctOverride: stopLossPct,
      levelPriceOverride: freshSig.levelPrice,
      skipFreshPriceFetch: priceAgeMs < 1500,
      triggerLabelOverride: `пробой волны [${tf}] ${Number(freshSig.levelPrice.toPrecision(6))} (линейка ${freshSig.measuredPct.toFixed(2)}% ≥ ${entryOffsetPct}%)`,
    });
    if (res.ok) {
      if (this.tradedWaveLevels.size > 1000) {
        const oldest = this.tradedWaveLevels.values().next().value;
        if (oldest) this.tradedWaveLevels.delete(oldest);
      }
      this.tradedWaveLevels.add(freshSig.id);
      this.cooldownUntil.set(`${exchange}:${symbol}`, Date.now() + this.config.cooldownSec * 1000);
    }
  }

  /** Sub-second check for an armed wave trailing-entry tracker. Returns true if tracker handled this symbol. */
  private async checkPendingWaveTrailingTick(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    price: number,
    now: number,
    priceAgeMs: number,
    batchMinPrice?: number,
    batchMaxPrice?: number
  ): Promise<boolean> {
    const trailKey = `wave:${exchange}:${symbol}`;
    const pb = this.pendingBreakouts.get(trailKey);
    if (!pb) return false;

    const tf: KlineInterval = this.config.waveTimeframe || '1m';
    if (
      !this.config.running ||
      this.circuitBreakerError ||
      this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol) ||
      this.openPositions.length >= this.config.maxOpenPositions ||
      now - pb.armedAt > this.getWaveSignalMaxAgeMs(tf) * 2
    ) {
      this.pendingBreakouts.delete(trailKey);
      return true;
    }

    pb.currentPrice = price;
    if (pb.tradeSide === 'SHORT') {
      const peakCand =
        batchMaxPrice && batchMaxPrice > 0 ? Math.max(price, batchMaxPrice) : price;
      if (peakCand > pb.bestPrice) {
        pb.bestPrice = peakCand;
        pb.lastPeakAt = now;
      }
      pb.bestMovePct = Math.max(pb.bestMovePct, ((pb.bestPrice - pb.refPrice) / pb.refPrice) * 100);
    } else {
      const troughCand =
        batchMinPrice && batchMinPrice > 0 ? Math.min(price, batchMinPrice) : price;
      if (troughCand < pb.bestPrice) {
        pb.bestPrice = troughCand;
        pb.lastPeakAt = now;
      }
      pb.bestMovePct = Math.max(pb.bestMovePct, ((pb.refPrice - pb.bestPrice) / pb.refPrice) * 100);
    }

    const pullbackPct =
      pb.tradeSide === 'SHORT'
        ? ((pb.bestPrice - price) / pb.bestPrice) * 100
        : ((price - pb.bestPrice) / pb.bestPrice) * 100;
    const targetPullback = this.config.entryAutoPullback
      ? Math.round(Math.min(2.5, Math.max(0.3, pb.bestMovePct * 0.12)) * 100) / 100
      : Math.max(0, this.config.entryPullbackPct);
    const collapsedPastLevel =
      pb.refPrice > 0 &&
      (pb.tradeSide === 'SHORT' ? price <= pb.refPrice : price >= pb.refPrice);
    const remainingExtPct =
      pb.refPrice > 0
        ? pb.tradeSide === 'SHORT'
          ? ((price - pb.refPrice) / pb.refPrice) * 100
          : ((pb.refPrice - price) / pb.refPrice) * 100
        : 999;
    const overshotMove =
      targetPullback > 0 && pullbackPct > targetPullback * 4 && remainingExtPct < targetPullback;
    const allowSoftEntry =
      Boolean(this.config.entrySoftCancelEnabled) &&
      !collapsedPastLevel &&
      overshotMove &&
      remainingExtPct >= pb.bestMovePct * 0.5;

    if (collapsedPastLevel || (overshotMove && !allowSoftEntry)) {
      this.pendingBreakouts.delete(trailKey);
      const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
      this.logEvent(
        'info',
        `Отмена трейлинга входа: ${baseAsset} резко провалился обратно за уровень (откат ${pullbackPct.toFixed(2)}%) — сделка пропущена, чтобы не войти плохо.`
      );
      return true;
    }

    const confirmMs = Math.max(0, (this.config.trailingConfirmSec || 0) * 1000);
    const pullbackHit = targetPullback <= 0 || pullbackPct >= targetPullback;
    if (!pullbackHit) {
      pb.pullbackBreachedAt = undefined;
    } else if (!allowSoftEntry && targetPullback > 0 && confirmMs > 0) {
      if (!pb.pullbackBreachedAt) {
        pb.pullbackBreachedAt = now;
        return true;
      }
      if (now - pb.pullbackBreachedAt < confirmMs) {
        return true;
      }
    }

    if (pullbackHit || allowSoftEntry) {
      if (this.openInFlight.has(`${exchange}:${symbol}`)) return true;
      this.pendingBreakouts.delete(trailKey);
      const res = await this.openPositionInternal({
        exchange,
        market,
        symbol,
        side: pb.tradeSide,
        price,
        triggerSpikePct: pb.tradeSide === 'SHORT' ? pb.bestMovePct : -pb.bestMovePct,
        triggerWindowSec: 60,
        takeProfitPctOverride: pb.takeProfitPctOverride ?? this.config.takeProfitPct,
        trailingTpEnabledOverride: this.config.trailingTpEnabled,
        trailingActivationPctOverride: this.config.trailingActivationPct,
        trailingCallbackPctOverride: this.config.trailingCallbackPct,
        trailingAutoCallbackOverride: this.config.trailingAutoCallback,
        trailingConfirmSecOverride: this.config.trailingConfirmSec,
        trailingPartialEnabledOverride: this.config.trailingPartialEnabled,
        trailingPartialPctOverride: this.config.trailingPartialPct,
        stopLossPctOverride: pb.stopLossPctOverride ?? this.config.stopLossPct,
        levelPriceOverride: pb.refPrice,
        skipFreshPriceFetch: priceAgeMs < 1500,
        triggerLabelOverride: `трейлинг входа${allowSoftEntry ? ' (мягкий вход)' : ''}: пик ${pb.bestMovePct.toFixed(2)}% от ${Number(pb.refPrice.toPrecision(6))}, откат ${pullbackPct.toFixed(2)}%`,
      });
      if (res.ok) {
        if (pb.levelKey) {
          if (this.tradedWaveLevels.size > 1000) {
            const oldest = this.tradedWaveLevels.values().next().value;
            if (oldest) this.tradedWaveLevels.delete(oldest);
          }
          this.tradedWaveLevels.add(pb.levelKey);
        }
        this.cooldownUntil.set(`${exchange}:${symbol}`, Date.now() + this.config.cooldownSec * 1000);
      }
    }
    return true;
  }

  /** Fast <= 250ms breakout check on cached 280 1m candles + live WebSocket ticker price (zero extra REST kline requests). */
  private async runFastWaveScan() {
    if (
      this.fastScanBusy ||
      !this.config.running ||
      this.circuitBreakerError ||
      this.config.ultraScalpEnabled
    ) {
      return;
    }
    const poolSymbols = this.volatileTop10.map((r) => r.symbol);
    if (!poolSymbols.length) return;
    this.fastScanBusy = true;
    try {
      const { exchange, market } = this.config;
      for (const symbol of poolSymbols) {
        if (!this.config.running || this.circuitBreakerError || this.config.ultraScalpEnabled) return;
        if (this.openPositions.length >= this.config.maxOpenPositions) return;
        await this.evaluateFastWaveSymbol(exchange, market, symbol);
      }
    } finally {
      this.fastScanBusy = false;
    }
  }

  /**
   * Computes a real-time per-coin volatility multiplier (0.85x..2.5x) from recent
   * 3-minute live tick range (falling back to 24h range if few samples exist yet).
   */
  private computeVolatilityMultiplier(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    nowMs = Date.now()
  ): number {
    const k = this.key(exchange, market, symbol);
    const arr = this.priceHistory.get(k);
    let recentRangePct = 0;
    let count = 0;
    if (arr && arr.length > 0) {
      const cutoff = nowMs - 180_000;
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = arr.length - 1; i >= 0; i--) {
        const s = arr[i];
        if (s.time < cutoff) break;
        if (s.price <= 0) continue;
        if (s.price < minP) minP = s.price;
        if (s.price > maxP) maxP = s.price;
        count++;
      }
      if (count >= 6 && Number.isFinite(minP) && minP > 0 && maxP >= minP) {
        recentRangePct = ((maxP - minP) / minP) * 100;
      }
    }
    let rawMult = 1;
    if (recentRangePct > 0) {
      rawMult = recentRangePct / 1.8;
    } else {
      const t = this.latestTickers.get(k);
      const vol24h =
        t && t.low24h > 0 && t.high24h >= t.low24h
          ? ((t.high24h - t.low24h) / t.low24h) * 100
          : 0;
      if (vol24h > 0) rawMult = vol24h / 18;
    }
    return Math.round(Math.min(2.5, Math.max(0.85, rawMult)) * 100) / 100;
  }

  private getUltraScalpAdaptiveParams(
    _exchange: ExchangeId,
    _market: MarketType,
    _symbol: string,
    _nowMs = Date.now()
  ) {
    // Silent auto-scaling is disabled: the volatility analyzer now ONLY proposes
    // optimal settings via notifications and applies them solely on user approval.
    return {
      enabled: false,
      volMult: 1,
      triggerPct: this.config.ultraScalpTriggerPct,
      pullbackPct: Math.max(0, this.config.ultraScalpPullbackPct),
      pullbackMinMovePct: Math.max(0, this.config.ultraScalpPullbackMinMovePct ?? 0),
      tpPct: this.config.ultraScalpTpPct,
      trailingActivationPct: Math.max(0, this.config.ultraScalpTrailingActivationPct ?? 0),
      trailingCallbackPct: Math.max(0.05, this.config.ultraScalpTrailingCallbackPct ?? 0.25),
      dcaStepPct: this.config.ultraScalpDcaStepPct,
    };
  }

  private normalizeVolWindow(val: unknown): 5 | 10 | 15 | 60 {
    const n = Number(val);
    if (n === 5 || n === 10 || n === 15 || n === 60) return n;
    return 15;
  }

  /**
   * Analyzes real 1m candles across Top-25 coins over the selected window (5/10/15/60m),
   * groups every candle into 4 volatility cycles, and builds an optional proposal
   * strictly for Ultra-Scalp percentage settings (never margin, leverage, or DCA amounts).
   */
  public analyzeUltraScalpVolatility(force = false): VolatilityAnalysisPayload {
    const now = Date.now();
    this.lastVolAnalyzeAt = now;
    const windowMin = this.normalizeVolWindow(this.config.ultraScalpVolWindowMin);
    const enabled = Boolean(this.config.ultraScalpAutoVolatilityEnabled);
    const { exchange, market } = this.config;
    const cutoff = now - windowMin * 60_000;
    const windowLabel = windowMin === 60 ? '1ч' : `${windowMin}м`;

    const symbolSet = new Set<string>(this.volatileTop10.map((r) => r.symbol));
    const cachePrefix = `${exchange}:${market}:1m:`;
    const ranges: number[] = [];
    const firstHalfRanges: number[] = [];
    const secondHalfRanges: number[] = [];
    const midTime = now - (windowMin * 60_000) / 2;
    let coinsCount = 0;

    let calmCount = 0;
    let normalCount = 0;
    let activeCount = 0;
    let extremeCount = 0;

    const processSymbolCandles = (candles: Candle[]) => {
      let used = 0;
      for (const c of candles) {
        if (c.time < cutoff || c.low <= 0 || c.high < c.low) continue;
        const rPct = ((c.high - c.low) / c.low) * 100;
        if (!Number.isFinite(rPct)) continue;
        ranges.push(rPct);
        if (c.time < midTime) firstHalfRanges.push(rPct);
        else secondHalfRanges.push(rPct);
        if (rPct < 1) calmCount++;
        else if (rPct < 2) normalCount++;
        else if (rPct < 5) activeCount++;
        else extremeCount++;
        used++;
      }
      if (used > 0) coinsCount++;
    };

    if (symbolSet.size > 0) {
      for (const sym of symbolSet) {
        const entry = this.klineCache.get(`${cachePrefix}${sym}`);
        if (entry?.candles?.length) processSymbolCandles(entry.candles);
      }
    }
    if (ranges.length === 0) {
      for (const [k, entry] of this.klineCache.entries()) {
        if (!k.startsWith(cachePrefix)) continue;
        if (entry?.candles?.length) processSymbolCandles(entry.candles);
      }
    }

    const total = ranges.length;
    const round1 = (v: number) => Math.round(v * 10) / 10;
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const clampVal = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

    const cycles: VolatilityCycleBucket[] = [
      {
        kind: 'calm',
        label: 'Спокойно',
        rangeLabel: '< 1%',
        count: calmCount,
        pct: total > 0 ? Math.round((calmCount / total) * 100) : 0,
      },
      {
        kind: 'normal',
        label: 'Средне',
        rangeLabel: '1–2%',
        count: normalCount,
        pct: total > 0 ? Math.round((normalCount / total) * 100) : 0,
      },
      {
        kind: 'active',
        label: 'Активно',
        rangeLabel: '2–5%',
        count: activeCount,
        pct: total > 0 ? Math.round((activeCount / total) * 100) : 0,
      },
      {
        kind: 'extreme',
        label: 'Бурно',
        rangeLabel: '> 5%',
        count: extremeCount,
        pct: total > 0 ? Math.round((extremeCount / total) * 100) : 0,
      },
    ];

    if (total === 0) {
      const emptyPayload: VolatilityAnalysisPayload = {
        enabled,
        windowMin,
        analyzedAt: now,
        coinsCount: 0,
        candlesCount: 0,
        avgRangePct: 0,
        p75RangePct: 0,
        maxRangePct: 0,
        dominantCycle: 'normal',
        dominantLabel: 'Загрузка свечей...',
        trend: 'steady',
        cycles,
        proposal: null,
        optimalNote: 'Загружаем 1м-свечи по Топ-25 монетам для анализа циклов...',
      };
      this.volatilityAnalysis = emptyPayload;
      return emptyPayload;
    }

    const sorted = [...ranges].sort((a, b) => a - b);
    const avgRangePct = round2(ranges.reduce((a, b) => a + b, 0) / total);
    const p75Idx = Math.min(total - 1, Math.floor(total * 0.75));
    const p75RangePct = round2(sorted[p75Idx]);
    const maxRangePct = round2(sorted[total - 1]);

    const firstAvg =
      firstHalfRanges.length > 0
        ? firstHalfRanges.reduce((a, b) => a + b, 0) / firstHalfRanges.length
        : avgRangePct;
    const secondAvg =
      secondHalfRanges.length > 0
        ? secondHalfRanges.reduce((a, b) => a + b, 0) / secondHalfRanges.length
        : avgRangePct;
    const trend: 'rising' | 'falling' | 'steady' =
      firstAvg > 0 && secondAvg > firstAvg * 1.18
        ? 'rising'
        : firstAvg > 0 && secondAvg < firstAvg * 0.85
          ? 'falling'
          : 'steady';

    let dominant: VolatilityCycleBucket = cycles[0];
    for (const c of cycles) {
      if (c.count >= dominant.count) dominant = c;
    }
    const dominantCycle: VolatilityCycleKind = dominant.kind;
    const extremeShare = total > 0 ? extremeCount / total : 0;
    const trendText =
      trend === 'rising'
        ? 'волатильность растёт'
        : trend === 'falling'
          ? 'волатильность спадает'
          : 'фон стабильный';

    // Optimal Ultra-Scalp % parameters based strictly on measured 1m candle cycles
    const minSafeTp = Math.max(0.3, this.getEffectiveFeePct() * 2.5);
    const trendFactor = trend === 'rising' ? 1.1 : trend === 'falling' ? 0.92 : 1;
    const extremeBoost = extremeShare >= 0.15 ? 1.12 : 1;
    const effVol = p75RangePct * trendFactor * extremeBoost;

    const recTrigger = round1(clampVal(effVol * 1.65, 0.8, 8.0));
    const recTp = round1(clampVal(Math.max(minSafeTp, recTrigger * 0.5), 0.4, 5.0));
    const recPullback = round2(clampVal(recTrigger * 0.2, 0.15, 1.5));
    const recCallback = round2(clampVal(recTp * 0.35, 0.15, 1.5));
    const recDcaStep = round1(clampVal(recTrigger * 1.7, 1.5, 12.0));

    const changes: VolatilityProposalChange[] = [];
    const patch: Partial<BotConfig> = {};

    if (Math.abs(recTrigger - this.config.ultraScalpTriggerPct) >= 0.2) {
      changes.push({
        field: 'ultraScalpTriggerPct',
        label: 'Мин. скачок входа',
        currentValue: round1(this.config.ultraScalpTriggerPct),
        proposedValue: recTrigger,
        unit: '%',
      });
      patch.ultraScalpTriggerPct = recTrigger;
    }
    if (Math.abs(recTp - this.config.ultraScalpTpPct) >= 0.15) {
      changes.push({
        field: 'ultraScalpTpPct',
        label: this.config.ultraScalpTrailingTpEnabled ? 'TP / SL-страховка' : 'Тейк-профит',
        currentValue: round2(this.config.ultraScalpTpPct),
        proposedValue: recTp,
        unit: '%',
      });
      patch.ultraScalpTpPct = recTp;
    }
    if (
      this.config.ultraScalpEntryTrailingEnabled &&
      Math.abs(recPullback - this.config.ultraScalpPullbackPct) >= 0.15
    ) {
      changes.push({
        field: 'ultraScalpPullbackPct',
        label: 'Откат трейлинга входа',
        currentValue: round2(this.config.ultraScalpPullbackPct),
        proposedValue: recPullback,
        unit: '%',
      });
      patch.ultraScalpPullbackPct = recPullback;
    }
    if (
      this.config.ultraScalpTrailingTpEnabled &&
      Math.abs(recCallback - this.config.ultraScalpTrailingCallbackPct) >= 0.15
    ) {
      changes.push({
        field: 'ultraScalpTrailingCallbackPct',
        label: 'Откат трейлинга прибыли',
        currentValue: round2(this.config.ultraScalpTrailingCallbackPct),
        proposedValue: recCallback,
        unit: '%',
      });
      patch.ultraScalpTrailingCallbackPct = recCallback;
    }
    if (
      this.config.ultraScalpUseDca &&
      Math.abs(recDcaStep - this.config.ultraScalpDcaStepPct) >= 0.2
    ) {
      changes.push({
        field: 'ultraScalpDcaStepPct',
        label: 'Шаг усреднения',
        currentValue: round1(this.config.ultraScalpDcaStepPct),
        proposedValue: recDcaStep,
        unit: '%',
      });
      patch.ultraScalpDcaStepPct = recDcaStep;
    }

    let proposal: VolatilityProposal | null = null;
    let optimalNote = `Текущие настройки оптимальны для цикла «${dominant.label}» (${trendText}).`;

    if (changes.length > 0 && enabled) {
      const sig = `${windowMin}:${changes.map((c) => `${c.field}=${c.proposedValue}`).join('|')}`;
      const isDismissed =
        !force &&
        this.dismissedVolSignature &&
        this.dismissedVolSignature.sig === sig &&
        now < this.dismissedVolSignature.until;

      if (isDismissed) {
        optimalNote = 'Предложение отклонено. Следующее появится при смене цикла.';
      } else {
        const existing = this.volatilityAnalysis?.proposal;
        const summary = changes
          .map((c) => `${c.label}: ${c.currentValue}% → ${c.proposedValue}%`)
          .join(' · ');
        const reason = `За ${windowLabel} преобладает цикл «${dominant.label}» (${dominant.pct}% свечей, 75% ходов ≤ ${p75RangePct}%, ${trendText}${extremeShare >= 0.15 ? `, бурных >5% уже ${Math.round(extremeShare * 100)}%` : ''}).`;

        if (!force && existing && existing.signature === sig) {
          proposal = existing;
        } else {
          proposal = {
            id: `vol-${now}-${Math.random().toString(36).slice(2, 7)}`,
            createdAt: now,
            signature: sig,
            windowMin,
            dominantCycle,
            summary,
            reason,
            patch,
            changes,
          };
          this.logEvent(
            'info',
            `Предложение по волатильности (${windowLabel}): ${summary}`,
            'Настройки не изменены автоматически — подтвердите кнопкой «Применить» в разделе Стратегия.'
          );
        }
      }
    }

    const payload: VolatilityAnalysisPayload = {
      enabled,
      windowMin,
      analyzedAt: now,
      coinsCount,
      candlesCount: total,
      avgRangePct,
      p75RangePct,
      maxRangePct,
      dominantCycle,
      dominantLabel: dominant.label,
      trend,
      cycles,
      proposal,
      optimalNote,
    };
    this.volatilityAnalysis = payload;
    return payload;
  }

  public applyVolatilityProposal(): {
    ok: boolean;
    error?: string;
    applied?: VolatilityProposalChange[];
  } {
    const p = this.volatilityAnalysis?.proposal;
    if (!p || !p.changes.length) {
      return { ok: false, error: 'Нет активного предложения по волатильности.' };
    }
    const allowedKeys: Array<VolatilityProposalChange['field']> = [
      'ultraScalpTriggerPct',
      'ultraScalpTpPct',
      'ultraScalpPullbackPct',
      'ultraScalpTrailingCallbackPct',
      'ultraScalpDcaStepPct',
    ];
    const safePatch: Partial<BotConfig> = {};
    for (const k of allowedKeys) {
      if (p.patch[k] !== undefined) {
        safePatch[k] = p.patch[k];
      }
    }
    this.dismissedVolSignature = null;
    this.updateConfig(safePatch);
    if (this.volatilityAnalysis) {
      this.volatilityAnalysis = {
        ...this.volatilityAnalysis,
        proposal: null,
        optimalNote: 'Предложенные настройки применены.',
      };
    }
    const windowLabel = p.windowMin === 60 ? '1ч' : `${p.windowMin}м`;
    this.logEvent(
      'info',
      `Применено предложение по волатильности (${windowLabel}): ${p.summary}`
    );
    return { ok: true, applied: p.changes };
  }

  public dismissVolatilityProposal(): { ok: boolean } {
    const p = this.volatilityAnalysis?.proposal;
    if (p) {
      this.dismissedVolSignature = {
        sig: p.signature,
        until: Date.now() + 5 * 60_000,
      };
    }
    if (this.volatilityAnalysis) {
      this.volatilityAnalysis = {
        ...this.volatilityAnalysis,
        proposal: null,
        optimalNote: 'Предложение отклонено. Следующее появится при смене цикла.',
      };
    }
    return { ok: true };
  }

  /**
   * Computes the reference High and Low strictly from the PREVIOUS 3 completed
   * 1-minute candles (excluding the current live spike candle completely!).
   * Combines exact 1m OHLC wicks from klineCache with recent pre-minute live ticks
   * from priceHistory for zero-latency accuracy across all Top-25 coins.
   */
  private getUltraScalpPrevCandleBounds(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    nowMs: number
  ): { prevHigh: number; prevLow: number; source: 'kline' | 'ticks' | 'both' } | null {
    const curCandleStart = Math.floor(nowMs / 60_000) * 60_000;
    const lookbackStart = curCandleStart - 3 * 60_000;
    let prevHigh = -Infinity;
    let prevLow = Infinity;
    let hasKline = false;
    let hasTicks = false;

    const cached1m = this.klineCache.get(`${exchange}:${market}:1m:${symbol}`);
    if (cached1m && Date.now() - cached1m.fetchedAt < 180_000 && cached1m.candles.length > 0) {
      const completed: Candle[] = [];
      for (let i = cached1m.candles.length - 1; i >= 0 && completed.length < 3; i--) {
        const c = cached1m.candles[i];
        if (c.time < curCandleStart && c.high > 0 && c.low > 0) {
          completed.push(c);
        }
      }
      if (completed.length > 0) {
        hasKline = true;
        for (const c of completed) {
          if (c.high > prevHigh) prevHigh = c.high;
          if (c.low < prevLow) prevLow = c.low;
        }
      }
    }

    const k = this.key(exchange, market, symbol);
    const arr = this.priceHistory.get(k);
    if (arr && arr.length > 0) {
      let tickCount = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        const s = arr[i];
        if (s.time >= curCandleStart) continue;
        if (s.time < lookbackStart) break;
        if (s.price <= 0) continue;
        if (s.price > prevHigh) prevHigh = s.price;
        if (s.price < prevLow) prevLow = s.price;
        tickCount++;
      }
      if (tickCount >= 2) hasTicks = true;
    }

    if ((!hasKline && !hasTicks) || !Number.isFinite(prevHigh) || !Number.isFinite(prevLow) || prevLow <= 0) {
      return null;
    }
    return {
      prevHigh,
      prevLow,
      source: hasKline && hasTicks ? 'both' : hasKline ? 'kline' : 'ticks',
    };
  }

  /**
   * Returns the executable side of the orderbook for immediate entry verification:
   * bidPrice for SHORT (sell), askPrice for LONG (buy).
   */
  private getExecutableEntryPrice(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    tradeSide: PositionSide,
    fallbackPrice: number,
    nowMs = Date.now()
  ): number {
    const tk = this.latestTickers.get(this.key(exchange, market, symbol));
    if (tk && nowMs - tk.timestamp <= 15_000) {
      if (tradeSide === 'SHORT' && tk.bidPrice > 0) return tk.bidPrice;
      if (tradeSide === 'LONG' && tk.askPrice > 0) return tk.askPrice;
    }
    return fallbackPrice;
  }

  private getUltraScalpMove(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    livePrice: number,
    nowMs: number,
    _windowSec: number,
    triggerPctOverride?: number
  ): {
    side: PositionSide;
    movePct: number;
    refPrice: number;
    limitPrice: number;
    execPrice: number;
  } | null {
    if (livePrice <= 0) return null;
    const bounds = this.getUltraScalpPrevCandleBounds(exchange, market, symbol, nowMs);
    if (!bounds) return null;

    const { prevHigh, prevLow } = bounds;
    const triggerPct =
      triggerPctOverride !== undefined && triggerPctOverride > 0
        ? triggerPctOverride
        : this.config.ultraScalpTriggerPct;
    const dir = this.config.ultraScalpDirection;

    const upTradeSide: PositionSide = dir === 'rebound' ? 'SHORT' : 'LONG';
    const downTradeSide: PositionSide = dir === 'rebound' ? 'LONG' : 'SHORT';

    const upExec = this.getExecutableEntryPrice(exchange, market, symbol, upTradeSide, livePrice, nowMs);
    const downExec = this.getExecutableEntryPrice(exchange, market, symbol, downTradeSide, livePrice, nowMs);

    const upPct = prevHigh > 0 ? ((upExec - prevHigh) / prevHigh) * 100 : 0;
    const downPct = prevLow > 0 ? ((prevLow - downExec) / prevLow) * 100 : 0;

    if (upPct >= triggerPct && upPct >= downPct) {
      return {
        side: upTradeSide,
        movePct: upPct,
        refPrice: prevHigh,
        limitPrice: prevHigh * (1 + triggerPct / 100),
        execPrice: upExec,
      };
    }
    if (downPct >= triggerPct) {
      return {
        side: downTradeSide,
        movePct: downPct,
        refPrice: prevLow,
        limitPrice: prevLow * (1 - triggerPct / 100),
        execPrice: downExec,
      };
    }
    return null;
  }

  private async checkPendingUltraTrailingTick(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    price: number,
    now: number,
    batchMinPrice?: number,
    batchMaxPrice?: number
  ): Promise<boolean> {
    const trailKey = `ultra:${exchange}:${symbol}`;
    const pb = this.pendingBreakouts.get(trailKey);
    if (!pb) return false;

    if (
      !this.config.running ||
      !this.config.ultraScalpEnabled ||
      this.circuitBreakerError ||
      this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol) ||
      this.openPositions.length >= this.config.maxOpenPositions ||
      now - pb.armedAt > Math.max(60_000, this.config.ultraScalpWindowSec * 2000)
    ) {
      this.pendingBreakouts.delete(trailKey);
      return true;
    }

    const execPrice = this.getExecutableEntryPrice(exchange, market, symbol, pb.tradeSide, price, now);
    pb.currentPrice = execPrice;
    if (pb.tradeSide === 'SHORT') {
      const peakCand =
        batchMaxPrice && batchMaxPrice > 0 ? Math.max(price, batchMaxPrice) : price;
      if (peakCand > pb.bestPrice) {
        pb.bestPrice = peakCand;
        pb.lastPeakAt = now;
      }
      pb.bestMovePct = Math.max(pb.bestMovePct, ((pb.bestPrice - pb.refPrice) / pb.refPrice) * 100);
    } else {
      const troughCand =
        batchMinPrice && batchMinPrice > 0 ? Math.min(price, batchMinPrice) : price;
      if (troughCand < pb.bestPrice) {
        pb.bestPrice = troughCand;
        pb.lastPeakAt = now;
      }
      pb.bestMovePct = Math.max(pb.bestMovePct, ((pb.refPrice - pb.bestPrice) / pb.refPrice) * 100);
    }

    const pullbackPct =
      pb.tradeSide === 'SHORT'
        ? ((pb.bestPrice - execPrice) / pb.bestPrice) * 100
        : ((execPrice - pb.bestPrice) / pb.bestPrice) * 100;
    const adapt = this.getUltraScalpAdaptiveParams(exchange, market, symbol, now);
    const targetPullback = Math.max(0.05, adapt.pullbackPct > 0 ? adapt.pullbackPct : 0.5);
    const isRebound = this.config.ultraScalpDirection === 'rebound';

    const remainingExtPct =
      pb.refPrice > 0
        ? pb.tradeSide === 'SHORT'
          ? ((execPrice - pb.refPrice) / pb.refPrice) * 100
          : ((pb.refPrice - execPrice) / pb.refPrice) * 100
        : 0;
    // Strict hard floor: NEVER open below thresholdPct measured from previous 3 completed 1m candles' High/Low!
    const belowHardFloor = isRebound && pb.refPrice > 0 && remainingExtPct < pb.thresholdPct;
    const collapsedPastRef =
      isRebound &&
      pb.refPrice > 0 &&
      (pb.tradeSide === 'SHORT' ? execPrice <= pb.refPrice : execPrice >= pb.refPrice);

    if (belowHardFloor || collapsedPastRef) {
      this.pendingBreakouts.delete(trailKey);
      const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
      const refWord = pb.tradeSide === 'SHORT' ? 'хая' : 'лоя';
      this.logEvent(
        'info',
        belowHardFloor
          ? `Пропуск ${baseAsset}: цена откатила ниже мин. порога ${pb.thresholdPct.toFixed(2)}% от ${refWord} пред. свечей (осталось ${remainingExtPct.toFixed(2)}%) — сделка не открыта.`
          : `Отмена трейлинга входа: ${baseAsset} резко вернулся к ${refWord} пред. свечей (откат ${pullbackPct.toFixed(2)}%) — сделка не открыта.`
      );
      return true;
    }

    const pullbackHit = pullbackPct >= targetPullback;

    if (pullbackHit) {
      if (this.openInFlight.has(`${exchange}:${symbol}`)) return true;
      const hardFloorPrice =
        pb.refPrice > 0
          ? pb.tradeSide === 'SHORT'
            ? pb.refPrice * (1 + pb.thresholdPct / 100)
            : pb.refPrice * (1 - pb.thresholdPct / 100)
          : undefined;
      this.pendingBreakouts.delete(trailKey);
      const effMargin = this.config.ultraScalpMarginUsdt > 0 ? this.config.ultraScalpMarginUsdt : 10;
      const res = await this.openPositionInternal({
        exchange,
        market,
        symbol,
        side: pb.tradeSide,
        price: execPrice,
        minExecPrice: isRebound && pb.tradeSide === 'SHORT' ? hardFloorPrice : undefined,
        maxExecPrice: isRebound && pb.tradeSide === 'LONG' ? hardFloorPrice : undefined,
        triggerSpikePct: pb.tradeSide === 'SHORT' ? pb.bestMovePct : -pb.bestMovePct,
        triggerWindowSec: this.config.ultraScalpWindowSec,
        marginUsdtOverride: effMargin,
        leverageOverride: 1,
        takeProfitPctOverride: pb.takeProfitPctOverride ?? adapt.tpPct,
        trailingTpEnabledOverride: this.config.ultraScalpTrailingTpEnabled,
        trailingActivationPctOverride: adapt.tpPct,
        trailingCallbackPctOverride: Math.max(0.05, adapt.trailingCallbackPct),
        trailingAutoCallbackOverride: false,
        trailingConfirmSecOverride: 0,
        trailingPartialEnabledOverride: false,
        trailingPartialPctOverride: 0,
        stopLossPctOverride: this.config.ultraScalpSlPct,
        dcaEnabledOverride: this.config.ultraScalpUseDca,
        dcaStepPctOverride: adapt.dcaStepPct,
        dcaCountOverride: this.config.ultraScalpDcaCount,
        dcaOrderUsdtOverride:
          this.config.ultraScalpDcaOrderUsdt > 0 ? this.config.ultraScalpDcaOrderUsdt : effMargin,
        dcaScheduleOverride: this.buildUltraScalpDcaSchedule(effMargin),
        tradeDirectionOverride: this.config.ultraScalpDirection,
        levelPriceOverride: undefined,
        skipFreshPriceFetch: true,
        triggerLabelOverride: `ультра-скальпинг (трейлинг входа, откат ${pullbackPct.toFixed(2)}% от ${pb.tradeSide === 'SHORT' ? 'хая' : 'лоя'} пред. свечей${adapt.enabled ? `, волат. ${adapt.volMult.toFixed(2)}×` : ''}): пик ${pb.bestMovePct.toFixed(2)}%`,
      });
      if (res.ok) {
        this.cooldownUntil.set(
          `${exchange}:${symbol}`,
          Date.now() + this.config.ultraScalpCooldownSec * 1000
        );
      }
    }
    return true;
  }

  private async handleUltraScalpTick(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    livePrice: number,
    now = Date.now(),
    batchMinPrice?: number,
    batchMaxPrice?: number
  ) {
    if (!this.config.running || !this.config.ultraScalpEnabled || this.circuitBreakerError) return;
    if (exchange !== this.config.exchange || market !== this.config.market) return;
    if (this.openPositions.length >= this.config.maxOpenPositions) return;
    const inFlightKey = `${exchange}:${symbol}`;
    if (this.openInFlight.has(inFlightKey)) return;
    if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol)) {
      this.pendingBreakouts.delete(`ultra:${exchange}:${symbol}`);
      return;
    }
    if ((this.cooldownUntil.get(inFlightKey) ?? 0) > now) return;

    const handled = await this.checkPendingUltraTrailingTick(
      exchange,
      market,
      symbol,
      livePrice,
      now,
      batchMinPrice,
      batchMaxPrice
    );
    if (handled) return;

    const adapt = this.getUltraScalpAdaptiveParams(exchange, market, symbol, now);
    const sig = this.getUltraScalpMove(
      exchange,
      market,
      symbol,
      livePrice,
      now,
      this.config.ultraScalpWindowSec,
      adapt.triggerPct
    );
    if (!sig) return;
    if (market === 'spot' && sig.side === 'SHORT') return;

    // Spread guard: skip illiquid wide-spread ticks so entry doesn't immediately start deep in the red
    const tkNow = this.latestTickers.get(this.key(exchange, market, symbol));
    if (tkNow && tkNow.bidPrice > 0 && tkNow.askPrice > 0 && tkNow.askPrice >= tkNow.bidPrice) {
      const spreadPct = ((tkNow.askPrice - tkNow.bidPrice) / tkNow.askPrice) * 100;
      if (spreadPct > 0.30) {
        return;
      }
    }

    // Priority entry trailing ("Трейлинг движения"): NEVER open immediately at triggerPct when enabled!
    // Arm server-side peak tracker on the current 1m impulse and open strictly on pullback% from peak.
    const entryTrailEnabled = Boolean(this.config.ultraScalpEntryTrailingEnabled);
    const isRebound = this.config.ultraScalpDirection === 'rebound';
    if (entryTrailEnabled && isRebound) {
      const targetPullback = Math.max(0.05, adapt.pullbackPct > 0 ? adapt.pullbackPct : 0.5);
      const peakPrice =
        sig.side === 'SHORT'
          ? batchMaxPrice && batchMaxPrice > 0
            ? Math.max(livePrice, batchMaxPrice)
            : livePrice
          : batchMinPrice && batchMinPrice > 0
          ? Math.min(livePrice, batchMinPrice)
          : livePrice;
      const peakMovePct =
        sig.refPrice > 0
          ? sig.side === 'SHORT'
            ? ((peakPrice - sig.refPrice) / sig.refPrice) * 100
            : ((sig.refPrice - peakPrice) / sig.refPrice) * 100
          : sig.movePct;
      const effBestMove = Math.max(sig.movePct, peakMovePct);
      const trailKey = `ultra:${exchange}:${symbol}`;
      this.pendingBreakouts.set(trailKey, {
        key: trailKey,
        exchange,
        market,
        symbol,
        kind: 'ultra_scalp',
        tradeSide: sig.side,
        refPrice: sig.refPrice,
        currentPrice: sig.execPrice,
        bestPrice: peakPrice,
        bestMovePct: effBestMove,
        thresholdPct: adapt.triggerPct,
        armedAt: now,
        lastPeakAt: now,
        takeProfitPctOverride: adapt.tpPct,
        stopLossPctOverride: this.config.ultraScalpSlPct,
      });
      const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
      this.logEvent(
        'info',
        `Трейлинг движения запущен: ${baseAsset} пробил ${adapt.triggerPct}% (+${effBestMove.toFixed(2)}% от ${sig.side === 'SHORT' ? 'хая' : 'лоя'} пред. свечей) — ждём пик и откат ${targetPullback.toFixed(2)}% (не ниже ${adapt.triggerPct}%).`
      );
      return;
    }

    const effMargin = this.config.ultraScalpMarginUsdt > 0 ? this.config.ultraScalpMarginUsdt : 10;
    const res = await this.openPositionInternal({
      exchange,
      market,
      symbol,
      side: sig.side,
      price: sig.execPrice,
      minExecPrice: isRebound && sig.side === 'SHORT' ? sig.limitPrice : undefined,
      maxExecPrice: isRebound && sig.side === 'LONG' ? sig.limitPrice : undefined,
      triggerSpikePct: sig.side === 'SHORT' ? sig.movePct : -sig.movePct,
      triggerWindowSec: this.config.ultraScalpWindowSec,
      marginUsdtOverride: effMargin,
      leverageOverride: 1,
      takeProfitPctOverride: adapt.tpPct,
      trailingTpEnabledOverride: this.config.ultraScalpTrailingTpEnabled,
      trailingActivationPctOverride: adapt.tpPct,
      trailingCallbackPctOverride: Math.max(0.05, adapt.trailingCallbackPct),
      trailingAutoCallbackOverride: false,
      trailingConfirmSecOverride: 0,
      trailingPartialEnabledOverride: false,
      trailingPartialPctOverride: 0,
      stopLossPctOverride: this.config.ultraScalpSlPct,
      dcaEnabledOverride: this.config.ultraScalpUseDca,
      dcaStepPctOverride: adapt.dcaStepPct,
      dcaCountOverride: this.config.ultraScalpDcaCount,
      dcaOrderUsdtOverride:
        this.config.ultraScalpDcaOrderUsdt > 0 ? this.config.ultraScalpDcaOrderUsdt : effMargin,
      dcaScheduleOverride: this.buildUltraScalpDcaSchedule(effMargin),
      tradeDirectionOverride: this.config.ultraScalpDirection,
      levelPriceOverride: undefined,
      skipFreshPriceFetch: true,
      triggerLabelOverride: `ультра-скальпинг: ${sig.movePct.toFixed(2)}% от ${sig.side === 'SHORT' ? 'хая' : 'лоя'} пред. свечей (порог ${adapt.triggerPct}%${adapt.enabled ? `, волат. ${adapt.volMult.toFixed(2)}×` : ''})`,
    });
    if (res.ok) {
      this.cooldownUntil.set(
        inFlightKey,
        Date.now() + this.config.ultraScalpCooldownSec * 1000
      );
    }
  }

  private buildUltraScalpDcaSchedule(entryMargin: number): number[] {
    if (!this.config.ultraScalpUseDca) return [];
    const count = Math.max(0, Math.min(10, Math.floor(this.config.ultraScalpDcaCount)));
    const fallback =
      this.config.ultraScalpDcaOrderUsdt > 0 ? this.config.ultraScalpDcaOrderUsdt : entryMargin;
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const custom = Number(this.config.ultraScalpDcaManualAmounts?.[i]);
      const val = Number.isFinite(custom) && custom > 0 ? custom : fallback;
      out.push(Math.round(Math.max(1, val) * 100) / 100);
    }
    return out;
  }

  private async scanUltraScalp() {
    if (!this.config.running || !this.config.ultraScalpEnabled || this.circuitBreakerError) return;
    const { exchange, market } = this.config;
    const pool = this.volatileTop10.map((r) => r.symbol);
    const now = Date.now();
    for (const symbol of pool) {
      if (!this.config.running || !this.config.ultraScalpEnabled || this.circuitBreakerError) return;
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      const ticker = this.latestTickers.get(this.key(exchange, market, symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;
      await this.handleUltraScalpTick(exchange, market, symbol, ticker.lastPrice, now);
    }
  }

  private async evaluateFastWaveSymbol(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    livePriceOverride?: number,
    batchMinPrice?: number,
    batchMaxPrice?: number
  ) {
    if (!this.config.running || this.circuitBreakerError || this.config.ultraScalpEnabled) return;
    if (this.openPositions.length >= this.config.maxOpenPositions) return;
    const inFlightKey = `${exchange}:${symbol}`;
    if (this.openInFlight.has(inFlightKey)) return;
    if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol)) {
      this.pendingBreakouts.delete(`wave:${exchange}:${symbol}`);
      return;
    }
    const now = Date.now();
    if ((this.cooldownUntil.get(inFlightKey) ?? 0) > now) return;

    const ticker = this.latestTickers.get(this.key(exchange, market, symbol));
    const price = livePriceOverride && livePriceOverride > 0 ? livePriceOverride : ticker?.lastPrice ?? 0;
    if (!price || price <= 0) return;
    const priceAgeMs = ticker ? Math.max(0, now - ticker.timestamp) : 9999;

    // Prioritize sub-second updates for any armed trailing-entry tracker (no throttle!)
    const handled = await this.checkPendingWaveTrailingTick(
      exchange,
      market,
      symbol,
      price,
      now,
      priceAgeMs,
      batchMinPrice,
      batchMaxPrice
    );
    if (handled) return;

    const lastChk = this.lastFastCheckAt.get(inFlightKey) ?? 0;
    if (now - lastChk < 35) return;
    this.lastFastCheckAt.set(inFlightKey, now);

    const tf: KlineInterval = this.config.waveTimeframe || '1m';
    const maxSigAgeMs = this.getWaveSignalMaxAgeMs(tf);
    const cached = this.klineCache.get(`${exchange}:${market}:${tf}:${symbol}`);
    if (!cached || cached.candles.length < 18) return;

    const {
      wavePreset,
      customWaveMinPct,
      entryOffsetPct,
      takeProfitPct,
      stopLossPct,
      rulerMode,
      tradeDirection,
      enterIntrabar,
    } = this.config;

    const liveCandles = this.withLiveCandle(
      cached.candles,
      tf,
      price,
      now,
      batchMinPrice,
      batchMaxPrice
    );
    const analysis = analyzeWavesAndLevels(liveCandles, {
      preset: wavePreset,
      customWaveMinPct,
      entryOffsetPct,
      takeProfitPct,
      stopLossPct,
      rulerMode,
      tradeDirection,
      includeFormingCandle: enterIntrabar,
    });

    const freshSig = analysis.signals.find((s) => {
      if (s.outcome !== 'OPEN') return false;
      if (now - s.time > maxSigAgeMs) return false;
      if (this.tradedWaveLevels.has(s.id)) return false;
      return true;
    });
    if (!freshSig) return;
    if (market === 'spot' && freshSig.tradeSide === 'SHORT') return;

    await this.handleWaveSignalEntry({
      exchange,
      market,
      symbol,
      price,
      freshSig,
      priceAgeMs,
      now,
      batchMinPrice,
      batchMaxPrice,
    });
  }

  private getTodayKey(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private getTodayRealizedPnl(): number {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const startMs = d.getTime();
    let sum = 0;
    for (const t of this.tradeHistory) {
      if (t.closedAt >= startMs) sum += t.netPnlUsd;
    }
    return sum;
  }

  private checkDailyLossLimit() {
    const limit = this.config.dailyLossLimitUsd;
    if (limit <= 0) return;
    const todayPnl = this.getTodayRealizedPnl();
    const todayKey = this.getTodayKey();
    if (todayPnl <= -limit && this.config.running) {
      this.config.running = false;
      this.dailyLossTriggeredDate = todayKey;
      this.logEvent(
        'warn',
        `Дневной лимит убытка достигнут ($${todayPnl.toFixed(2)} / −$${limit.toFixed(2)}). Бот автоматически остановлен для защиты депозита.`
      );
    }
  }

  private getPositionLastEntryAt(pos: OpenPosition): number {
    const lastEntry = pos.entries[pos.entries.length - 1];
    return lastEntry?.time ?? pos.openedAt;
  }

  private getNextDcaAmount(pos: OpenPosition): number {
    if (pos.dcaSchedule && pos.dcaSchedule.length > pos.dcaCount) {
      return Math.max(0, pos.dcaSchedule[pos.dcaCount]);
    }
    return pos.dcaOrderUsdt;
  }

  private isDcaEligible(pos: OpenPosition): boolean {
    const nextAmt = this.getNextDcaAmount(pos);
    return (
      pos.dcaEnabled &&
      pos.dcaStepPct > 0 &&
      nextAmt > 0 &&
      pos.dcaCount < pos.dcaMaxOrders &&
      pos.marginUsdt < pos.dcaMaxTotalUsdt - 0.5
    );
  }

  private computeNextDcaPrice(pos: OpenPosition): number | undefined {
    if (!this.isDcaEligible(pos) || pos.lastEntryPrice <= 0) return undefined;
    return pos.side === 'LONG'
      ? pos.lastEntryPrice * (1 - pos.dcaStepPct / 100)
      : pos.lastEntryPrice * (1 + pos.dcaStepPct / 100);
  }

  private isPriceBreachingDca(side: PositionSide, price: number, targetPrice: number): boolean {
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(targetPrice) || targetPrice <= 0) {
      return false;
    }
    return side === 'LONG'
      ? price <= targetPrice * (1 + PRICE_TOUCH_EPS)
      : price >= targetPrice * (1 - PRICE_TOUCH_EPS);
  }

  private updateExchangeClockOffset(exchange: ExchangeId, exchangeTsMs: number) {
    if (!Number.isFinite(exchangeTsMs) || exchangeTsMs <= 0) return;
    const sample = exchangeTsMs - Date.now();
    // Ignore obviously bad timestamps (more than 5 minutes off)
    if (Math.abs(sample) > 5 * 60 * 1000) return;
    const prev = this.exchangeClockOffsetMs.get(exchange);
    this.exchangeClockOffsetMs.set(exchange, prev === undefined ? sample : prev * 0.8 + sample * 0.2);
  }

  private recordDcaBreach(
    pos: OpenPosition,
    targetPrice: number,
    breachPrice: number,
    source: DcaBreachState['source']
  ): DcaBreachState {
    const existing = this.dcaBreaches.get(pos.id);
    if (
      existing &&
      Math.abs(existing.targetPrice - targetPrice) / Math.max(1e-12, targetPrice) < 1e-6
    ) {
      const isMoreExtreme =
        pos.side === 'LONG'
          ? breachPrice < existing.breachPrice
          : breachPrice > existing.breachPrice;
      if (isMoreExtreme) {
        existing.breachPrice = breachPrice;
      }
      return existing;
    }
    const next: DcaBreachState = {
      targetPrice,
      breachPrice,
      breachedAt: Date.now(),
      source,
    };
    this.dcaBreaches.set(pos.id, next);
    return next;
  }

  private getActiveDcaBreach(pos: OpenPosition, targetPrice: number): DcaBreachState | undefined {
    const existing = this.dcaBreaches.get(pos.id);
    if (!existing) return undefined;
    if (Math.abs(existing.targetPrice - targetPrice) / Math.max(1e-12, targetPrice) >= 1e-6) {
      this.dcaBreaches.delete(pos.id);
      return undefined;
    }
    return existing;
  }

  private closeWsWatcher(key: string) {
    const watcher = this.wsWatchers.get(key);
    if (!watcher) return;
    watcher.closing = true;
    if (watcher.pingTimer) {
      clearInterval(watcher.pingTimer);
      watcher.pingTimer = null;
    }
    if (watcher.reconnectTimer) {
      clearTimeout(watcher.reconnectTimer);
      watcher.reconnectTimer = null;
    }
    try {
      watcher.socket?.close();
    } catch {
      // ignore close errors
    }
    watcher.socket = null;
    this.wsWatchers.delete(key);
  }

  private syncPositionWsWatchers() {
    if (typeof globalThis.WebSocket !== 'function') return;

    const needed = new Map<string, { exchange: ExchangeId; market: MarketType; symbols: Set<string> }>();
    for (const pos of this.openPositions) {
      const k = `${pos.exchange}:${pos.market}`;
      let entry = needed.get(k);
      if (!entry) {
        entry = { exchange: pos.exchange, market: pos.market, symbols: new Set() };
        needed.set(k, entry);
      }
      entry.symbols.add(pos.symbol);
    }

    // While bot is running, also stream ALL Top-10 volatile coins over WebSocket for sub-0.5s breakout detection
    if (this.config.running && this.volatileTop10.length > 0) {
      const k = `${this.config.exchange}:${this.config.market}`;
      let entry = needed.get(k);
      if (!entry) {
        entry = { exchange: this.config.exchange, market: this.config.market, symbols: new Set() };
        needed.set(k, entry);
      }
      for (const r of this.volatileTop10) {
        entry.symbols.add(r.symbol);
      }
    }

    // Close watchers that are no longer needed
    for (const k of Array.from(this.wsWatchers.keys())) {
      if (!needed.has(k)) {
        this.closeWsWatcher(k);
      }
    }

    // Create or update watchers for active position markets
    for (const [k, info] of needed.entries()) {
      const symbolsSorted = Array.from(info.symbols).sort();
      const symbolsKey = symbolsSorted.join(',');
      const existing = this.wsWatchers.get(k);
      if (existing && existing.symbolsKey === symbolsKey && !existing.closing) {
        continue;
      }

      if (existing && info.exchange === 'bybit' && existing.socket && existing.socket.readyState === 1) {
        // Dynamic subscribe / unsubscribe on Bybit without reconnect
        const toSub = symbolsSorted.filter((s) => !existing.symbols.has(s));
        const toUnsub = Array.from(existing.symbols).filter((s) => !info.symbols.has(s));
        try {
          if (toSub.length) {
            existing.socket.send(
              JSON.stringify({ op: 'subscribe', args: toSub.map((s) => `publicTrade.${s}`) })
            );
          }
          if (toUnsub.length) {
            existing.socket.send(
              JSON.stringify({ op: 'unsubscribe', args: toUnsub.map((s) => `publicTrade.${s}`) })
            );
          }
          existing.symbols = new Set(symbolsSorted);
          existing.symbolsKey = symbolsKey;
          continue;
        } catch {
          // Fall through to reconnect
        }
      }

      if (existing) {
        this.closeWsWatcher(k);
      }

      this.openWsWatcher(k, info.exchange, info.market, new Set(symbolsSorted), symbolsKey);
    }
  }

  private openWsWatcher(
    key: string,
    exchange: ExchangeId,
    market: MarketType,
    symbols: Set<string>,
    symbolsKey: string,
    retryCount = 0
  ) {
    const symbolsList = Array.from(symbols);
    if (!symbolsList.length || typeof globalThis.WebSocket !== 'function') return;

    const url =
      exchange === 'bybit'
        ? market === 'futures'
          ? 'wss://stream.bybit.com/v5/public/linear'
          : 'wss://stream.bybit.com/v5/public/spot'
        : market === 'futures'
        ? `wss://fstream.binance.com/stream?streams=${symbolsList
            .map((s) => `${s.toLowerCase()}@aggTrade`)
            .join('/')}`
        : `wss://data-stream.binance.vision/stream?streams=${symbolsList
            .map((s) => `${s.toLowerCase()}@aggTrade`)
            .join('/')}`;

    const watcher: WsWatcherState = {
      socket: null,
      exchange,
      market,
      symbolsKey,
      symbols,
      pingTimer: null,
      reconnectTimer: null,
      closing: false,
      retryCount,
    };
    this.wsWatchers.set(key, watcher);

    let ws: WebSocket;
    try {
      ws = new globalThis.WebSocket(url);
      watcher.socket = ws;
    } catch {
      this.scheduleWsReconnect(key, watcher);
      return;
    }

    ws.addEventListener('open', () => {
      if (watcher.closing || this.wsWatchers.get(key) !== watcher) return;
      watcher.retryCount = 0;
      if (exchange === 'bybit') {
        try {
          ws.send(
            JSON.stringify({
              op: 'subscribe',
              args: Array.from(watcher.symbols).map((s) => `publicTrade.${s}`),
            })
          );
        } catch {
          // ignore
        }
        watcher.pingTimer = setInterval(() => {
          if (watcher.closing || ws.readyState !== 1) return;
          try {
            ws.send(JSON.stringify({ op: 'ping' }));
          } catch {
            // ignore
          }
        }, 20_000);
      }
    });

    ws.addEventListener('message', (event) => {
      if (watcher.closing || this.wsWatchers.get(key) !== watcher) return;
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data ?? '');
        if (!raw) return;
        const msg = JSON.parse(raw) as Record<string, unknown>;

        if (exchange === 'bybit') {
          const topic = String(msg.topic ?? '');
          if (!topic.startsWith('publicTrade.')) return;
          const symbol = topic.slice('publicTrade.'.length);
          const data = msg.data;
          if (!Array.isArray(data) || !data.length) return;
          let minP = Infinity;
          let maxP = -Infinity;
          let lastP = 0;
          let maxTs = 0;
          for (const item of data) {
            const p = Number((item as { p?: string }).p);
            const t = Number((item as { T?: number }).T);
            if (!Number.isFinite(p) || p <= 0) continue;
            if (p < minP) minP = p;
            if (p > maxP) maxP = p;
            lastP = p;
            if (Number.isFinite(t) && t > maxTs) maxTs = t;
          }
          if (lastP > 0) {
            this.onRealtimeTradeBatch(exchange, market, symbol, minP, maxP, lastP, maxTs);
          }
        } else {
          const data = (msg.data ?? msg) as { s?: string; p?: string; T?: number };
          const symbol = String(data?.s ?? '').toUpperCase();
          const p = Number(data?.p);
          const t = Number(data?.T ?? 0);
          if (symbol && Number.isFinite(p) && p > 0) {
            this.onRealtimeTradeBatch(exchange, market, symbol, p, p, p, t);
          }
        }
      } catch {
        // ignore malformed frames
      }
    });

    const handleCloseOrError = () => {
      if (watcher.pingTimer) {
        clearInterval(watcher.pingTimer);
        watcher.pingTimer = null;
      }
      if (watcher.closing || this.wsWatchers.get(key) !== watcher) return;
      this.scheduleWsReconnect(key, watcher);
    };

    ws.addEventListener('close', handleCloseOrError);
    ws.addEventListener('error', handleCloseOrError);
  }

  private scheduleWsReconnect(key: string, watcher: WsWatcherState) {
    if (watcher.closing || watcher.reconnectTimer) return;
    const hasOpen = this.openPositions.some(
      (p) => p.exchange === watcher.exchange && p.market === watcher.market
    );
    const hasTop10 =
      this.config.running &&
      watcher.exchange === this.config.exchange &&
      watcher.market === this.config.market &&
      this.volatileTop10.length > 0;
    const stillNeeded = hasOpen || hasTop10;
    if (!stillNeeded) {
      this.closeWsWatcher(key);
      return;
    }
    const nextRetry = watcher.retryCount + 1;
    const delayMs = nextRetry === 1 ? 1500 : nextRetry === 2 ? 4000 : 10_000;
    watcher.reconnectTimer = setTimeout(() => {
      watcher.reconnectTimer = null;
      if (watcher.closing || this.wsWatchers.get(key) !== watcher) return;
      const activeSymbols = new Set(
        this.openPositions
          .filter((p) => p.exchange === watcher.exchange && p.market === watcher.market)
          .map((p) => p.symbol)
      );
      if (
        this.config.running &&
        watcher.exchange === this.config.exchange &&
        watcher.market === this.config.market
      ) {
        for (const r of this.volatileTop10) {
          activeSymbols.add(r.symbol);
        }
      }
      if (!activeSymbols.size) {
        this.closeWsWatcher(key);
        return;
      }
      const nextKey = Array.from(activeSymbols).sort().join(',');
      this.closeWsWatcher(key);
      this.openWsWatcher(key, watcher.exchange, watcher.market, activeSymbols, nextKey, nextRetry);
    }, delayMs);
  }

  private onRealtimeTradeBatch(
    exchange: ExchangeId,
    market: MarketType,
    symbol: string,
    minPrice: number,
    maxPrice: number,
    lastPrice: number,
    exchangeTsMs: number
  ) {
    const receivedAt = Date.now();
    const prevOffset = this.exchangeClockOffsetMs.get(exchange);
    const hasOffset = prevOffset !== undefined;
    if (exchangeTsMs > 0) {
      this.updateExchangeClockOffset(exchange, exchangeTsMs);
    }
    const offsetMs = this.exchangeClockOffsetMs.get(exchange) ?? 0;

    const tickerKey = this.key(exchange, market, symbol);
    const existingTicker = this.latestTickers.get(tickerKey);
    if (existingTicker) {
      existingTicker.lastPrice = lastPrice;
      existingTicker.timestamp = receivedAt;
    }
    // Keep rolling WS price history fresh (throttled >= 200ms per symbol) for instant ultra-scalp spikes
    let hist = this.priceHistory.get(tickerKey);
    if (!hist) {
      hist = [];
      this.priceHistory.set(tickerKey, hist);
    }
    const lastSample = hist[hist.length - 1];
    if (!lastSample || receivedAt - lastSample.time >= 200) {
      hist.push({ time: receivedAt, price: lastPrice });
      const cutoff = receivedAt - MAX_SAMPLE_AGE_MS;
      while (hist.length > 0 && hist[0].time < cutoff) hist.shift();
    }

    const matched = this.openPositions.filter(
      (p) => p.exchange === exchange && p.market === market && p.symbol === symbol
    );
    if (!matched.length) {
      // Trigger sub-second entry evaluation right as the live WebSocket trade arrives
      if (
        this.config.running &&
        !this.circuitBreakerError &&
        exchange === this.config.exchange &&
        market === this.config.market
      ) {
        if (this.config.ultraScalpEnabled) {
          void this.handleUltraScalpTick(
            exchange,
            market,
            symbol,
            lastPrice,
            receivedAt,
            minPrice,
            maxPrice
          );
        } else {
          void this.evaluateFastWaveSymbol(
            exchange,
            market,
            symbol,
            lastPrice,
            minPrice,
            maxPrice
          );
        }
      }
      return;
    }

    for (const pos of matched) {
      const lastEntryAt = this.getPositionLastEntryAt(pos);
      if (receivedAt < lastEntryAt) continue;
      if (exchangeTsMs > 0 && hasOffset && exchangeTsMs < lastEntryAt + offsetMs - 40) {
        continue;
      }

      this.lastPositionPriceAt.set(pos.id, receivedAt);
      pos.currentPrice = lastPrice;

      // Check instant TP/SL wick touch inside the WS trade batch (sub-50ms reaction — never miss a wick!)
      if (!this.closeInFlight.has(pos.id) && pos.entryPrice > 0) {
        const clampedTp = clampTpBeforeLevel({
          tradeSide: pos.side,
          direction: pos.tradeDirection ?? this.config.tradeDirection,
          levelPrice: pos.levelPrice,
          entryPrice: pos.entryPrice,
          takeProfitPct: pos.takeProfitPct,
        });
        const favorableExtreme = pos.side === 'LONG' ? maxPrice : minPrice;
        if (pos.trailingTpEnabled) {
          const favMovePct =
            pos.side === 'LONG'
              ? ((favorableExtreme - pos.entryPrice) / pos.entryPrice) * 100
              : ((pos.entryPrice - favorableExtreme) / pos.entryPrice) * 100;
          const curMovePct =
            pos.side === 'LONG'
              ? ((lastPrice - pos.entryPrice) / pos.entryPrice) * 100
              : ((pos.entryPrice - lastPrice) / pos.entryPrice) * 100;
          if (favMovePct > pos.peakMovePct) {
            pos.peakMovePct = favMovePct;
          }
          const activationPct =
            pos.trailingActivationPct && pos.trailingActivationPct > 0
              ? pos.trailingActivationPct
              : clampedTp.effectiveTpPct > 0
              ? clampedTp.effectiveTpPct
              : pos.takeProfitPct;
          if (activationPct > 0 && !pos.trailingActive && favMovePct >= activationPct) {
            this.activateTrailingProfitFloor(pos, activationPct, favMovePct);
          }
          if (pos.trailingActive) {
            const effCb = this.getEffectiveTpCallbackPct(pos);
            pos.trailingCallbackPct = effCb;
            const floorPct = pos.trailingFloorPct ?? activationPct;
            // Ironclad profit floor: lockMovePct NEVER drops below the TP% Stop-Loss insurance (e.g. +1.0%)!
            const lockMovePct = Math.max(floorPct, pos.peakMovePct - effCb);
            pos.trailingStopPrice =
              pos.side === 'LONG'
                ? pos.entryPrice * (1 + lockMovePct / 100)
                : pos.entryPrice * (1 - lockMovePct / 100);
            if (!pos.trailingFloorSynced && pos.mode === 'live' && pos.exchange === 'bybit' && pos.market === 'futures' && curMovePct >= floorPct + 0.03) {
              void this.syncTrailingProfitLockSl(pos);
            }
            if (curMovePct <= lockMovePct) {
              this.dcaBreaches.delete(pos.id);
              void this.closePositionInternal(pos.id, 'trailing_tp').then(() => {
                this.checkDailyLossLimit();
              });
              continue;
            }
          }
        } else {
          const tpHit =
            clampedTp.effectiveTpPct > 0 &&
            (pos.side === 'LONG'
              ? favorableExtreme >= clampedTp.tpPrice * (1 - PRICE_TOUCH_EPS)
              : favorableExtreme <= clampedTp.tpPrice * (1 + PRICE_TOUCH_EPS));
          if (tpHit) {
            this.dcaBreaches.delete(pos.id);
            void this.closePositionInternal(pos.id, 'take_profit').then(() => {
              this.checkDailyLossLimit();
            });
            continue;
          }
        }
        if (pos.stopLossPct > 0) {
          const adverseExtreme = pos.side === 'LONG' ? minPrice : maxPrice;
          const slPrice =
            pos.side === 'LONG'
              ? pos.entryPrice * (1 - pos.stopLossPct / 100)
              : pos.entryPrice * (1 + pos.stopLossPct / 100);
          const slHit =
            pos.side === 'LONG' ? adverseExtreme <= slPrice : adverseExtreme >= slPrice;
          if (slHit) {
            this.dcaBreaches.delete(pos.id);
            void this.closePositionInternal(pos.id, 'stop_loss').then(() => {
              this.checkDailyLossLimit();
            });
            continue;
          }
        }
      }

      // Check instant DCA wick breach inside the WS trade batch
      const nextDca = this.computeNextDcaPrice(pos);
      pos.nextDcaPrice = nextDca;
      if (nextDca !== undefined && !this.dcaInFlight.has(pos.id) && !this.closeInFlight.has(pos.id)) {
        const extreme = pos.side === 'LONG' ? minPrice : maxPrice;
        if (this.isPriceBreachingDca(pos.side, extreme, nextDca)) {
          this.recordDcaBreach(pos, nextDca, extreme, 'ws');
        }
      }

      // Trigger immediate evaluation (TP/SL/DCA) without waiting for the main loop
      void this.evaluateSinglePosition(pos).then((closeReason) => {
        if (closeReason) {
          void this.closePositionInternal(pos.id, closeReason).then(() => {
            this.checkDailyLossLimit();
          });
        }
      });
    }
  }

  private async positionMonitorTick() {
    if (this.positionTickBusy) return;
    if (!this.openPositions.length) {
      if (this.wsWatchers.size > 0) this.syncPositionWsWatchers();
      return;
    }
    this.positionTickBusy = true;
    try {
      this.syncPositionWsWatchers();
      const now = Date.now();
      const snapshot = [...this.openPositions];

      // Refresh stale prices directly per symbol (works even if main tick is busy or on another exchange)
      const stalePositions = snapshot.filter((pos) => {
        const lastAt = this.lastPositionPriceAt.get(pos.id) ?? 0;
        const tickerAt = this.latestTickers.get(this.key(pos.exchange, pos.market, pos.symbol))?.timestamp ?? 0;
        return now - Math.max(lastAt, tickerAt) >= POSITION_PRICE_STALE_MS;
      });

      if (stalePositions.length > 0) {
        await Promise.allSettled(
          stalePositions.map(async (pos) => {
            const freshPrice = await fetchSingleSymbolPrice(pos.exchange, pos.market, pos.symbol);
            if (freshPrice !== null && this.openPositions.some((p) => p.id === pos.id)) {
              const tNow = Date.now();
              this.lastPositionPriceAt.set(pos.id, tNow);
              pos.currentPrice = freshPrice;
              const tk = this.latestTickers.get(this.key(pos.exchange, pos.market, pos.symbol));
              if (tk) {
                tk.lastPrice = freshPrice;
                tk.timestamp = tNow;
              }
            }
          })
        );
      }

      // Safety-net wick checks (recent public trades + 1m candles) so no spike between polls is ever missed
      for (const pos of snapshot) {
        if (!this.openPositions.some((p) => p.id === pos.id)) continue;
        if (!this.isDcaEligible(pos) || this.dcaInFlight.has(pos.id) || this.closeInFlight.has(pos.id)) {
          continue;
        }
        const nextDca = this.computeNextDcaPrice(pos);
        if (nextDca === undefined) continue;
        if (this.getActiveDcaBreach(pos, nextDca)) continue;

        const lastWickAt = this.lastWickCheckAt.get(pos.id) ?? 0;
        if (now - lastWickAt >= DCA_WICK_CHECK_INTERVAL_MS && !this.wickCheckBusy.has(pos.id)) {
          void this.checkDcaWicksForPosition(pos, nextDca);
        }
      }

      await this.evaluateOpenPositions();
    } finally {
      this.positionTickBusy = false;
    }
  }

  private async checkDcaWicksForPosition(pos: OpenPosition, targetPrice: number) {
    if (this.wickCheckBusy.has(pos.id)) return;
    this.wickCheckBusy.add(pos.id);
    this.lastWickCheckAt.set(pos.id, Date.now());
    try {
      const lastEntryAt = this.getPositionLastEntryAt(pos);
      const offsetMs = this.exchangeClockOffsetMs.get(pos.exchange) ?? 0;
      const sinceExchangeMs = lastEntryAt + offsetMs + 250;

      // 1. Check recent public trades strictly after the last entry fill
      const extremes = await fetchRecentTradeExtremes(
        pos.exchange,
        pos.market,
        pos.symbol,
        sinceExchangeMs
      );
      if (!this.openPositions.some((p) => p.id === pos.id)) return;
      if (extremes) {
        if (extremes.maxTime > 0) this.updateExchangeClockOffset(pos.exchange, extremes.maxTime);
        const currentTarget = this.computeNextDcaPrice(pos);
        if (
          currentTarget !== undefined &&
          Math.abs(currentTarget - targetPrice) / Math.max(1e-12, targetPrice) < 1e-6
        ) {
          const extreme = pos.side === 'LONG' ? extremes.minPrice : extremes.maxPrice;
          if (this.isPriceBreachingDca(pos.side, extreme, currentTarget)) {
            this.recordDcaBreach(pos, currentTarget, extreme, 'trades');
            const closeReason = await this.evaluateSinglePosition(pos);
            if (closeReason) {
              await this.closePositionInternal(pos.id, closeReason);
              this.checkDailyLossLimit();
            }
            return;
          }
        }
      }

      // 2. If position has been open across at least one full minute since last fill, check 1m candle high/low
      if (Date.now() - lastEntryAt >= 60_000) {
        const candles = await fetchKlines(pos.exchange, pos.market, pos.symbol, '1m', 20);
        if (!this.openPositions.some((p) => p.id === pos.id)) return;
        const currentTarget = this.computeNextDcaPrice(pos);
        if (
          currentTarget === undefined ||
          Math.abs(currentTarget - targetPrice) / Math.max(1e-12, targetPrice) >= 1e-6
        ) {
          return;
        }
        let worstCandleExtreme: number | null = null;
        for (const c of candles) {
          // Only trust candles that strictly OPENED after the last entry fill (zero false pre-entry triggers)
          if (c.time < sinceExchangeMs) continue;
          const extreme = pos.side === 'LONG' ? c.low : c.high;
          if (this.isPriceBreachingDca(pos.side, extreme, currentTarget)) {
            if (
              worstCandleExtreme === null ||
              (pos.side === 'LONG' ? extreme < worstCandleExtreme : extreme > worstCandleExtreme)
            ) {
              worstCandleExtreme = extreme;
            }
          }
        }
        if (worstCandleExtreme !== null) {
          this.recordDcaBreach(pos, currentTarget, worstCandleExtreme, 'candle');
          const closeReason = await this.evaluateSinglePosition(pos);
          if (closeReason) {
            await this.closePositionInternal(pos.id, closeReason);
            this.checkDailyLossLimit();
          }
        }
      }
    } finally {
      this.wickCheckBusy.delete(pos.id);
    }
  }

  private trailingFloorSyncInFlight = new Set<string>();

  private activateTrailingProfitFloor(pos: OpenPosition, activationPct: number, curMovePct: number) {
    pos.trailingActive = true;
    pos.trailingFloorPct = activationPct;
    pos.trailingFloorPrice =
      pos.side === 'LONG'
        ? pos.entryPrice * (1 + activationPct / 100)
        : pos.entryPrice * (1 - activationPct / 100);
    pos.trailingFloorSynced = false;
    const effCb = this.getEffectiveTpCallbackPct(pos);
    this.logEvent(
      'info',
      `Трейлинг прибыли активирован по ${pos.baseAsset} (${pos.side}) на +${curMovePct.toFixed(2)}% — стоп-страховка зафиксирована на +${activationPct.toFixed(2)}% (откат закрытия ${effCb.toFixed(2)}%).`
    );
    if (pos.mode === 'live' && pos.exchange === 'bybit' && pos.market === 'futures') {
      void this.syncTrailingProfitLockSl(pos);
    }
  }

  private async syncTrailingProfitLockSl(pos: OpenPosition) {
    if (pos.trailingFloorSynced || !pos.trailingFloorPrice || pos.trailingFloorPrice <= 0) return;
    if (this.trailingFloorSyncInFlight.has(pos.id)) return;
    this.trailingFloorSyncInFlight.add(pos.id);
    try {
      const res = await setBybitProfitLockStopLoss({
        symbol: pos.symbol,
        side: pos.side,
        slPrice: pos.trailingFloorPrice,
        bybitEnv: this.config.bybitEnv,
        positionIdx: pos.positionIdx,
      });
      if (res.ok) {
        pos.trailingFloorSynced = true;
        if (res.slPriceUsed && res.slPriceUsed > 0) pos.trailingFloorPrice = res.slPriceUsed;
        this.logEvent(
          'info',
          `[${pos.exchange.toUpperCase()}] Биржевая SL-страховка прибыли установлена по ${pos.baseAsset}: ${pos.trailingFloorPrice} (+${(pos.trailingFloorPct ?? pos.takeProfitPct).toFixed(2)}%).`
        );
      }
    } finally {
      this.trailingFloorSyncInFlight.delete(pos.id);
    }
  }

  private async evaluateSinglePosition(pos: OpenPosition): Promise<CloseReason | null> {
    if (!this.openPositions.some((p) => p.id === pos.id)) return null;
    if (this.closeInFlight.has(pos.id)) return null;

    const ticker = this.latestTickers.get(this.key(pos.exchange, pos.market, pos.symbol));
    const lastPriceAt = this.lastPositionPriceAt.get(pos.id) ?? 0;
    if (ticker && ticker.timestamp >= lastPriceAt && ticker.lastPrice > 0) {
      pos.currentPrice = ticker.lastPrice;
      this.lastPositionPriceAt.set(pos.id, ticker.timestamp);
    }
    if (!Number.isFinite(pos.currentPrice) || pos.currentPrice <= 0) return null;

    const rawMovePct =
      pos.side === 'LONG'
        ? ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100
        : ((pos.entryPrice - pos.currentPrice) / pos.entryPrice) * 100;

    const grossPnlUsd = (rawMovePct / 100) * pos.notionalUsdt;
    const estFeesUsd = pos.notionalUsdt * (this.getEffectiveFeePct() / 100) * 2;
    pos.unrealizedMovePct = rawMovePct;
    pos.unrealizedPnlUsd = grossPnlUsd - estFeesUsd;
    pos.unrealizedRoePct = pos.marginUsdt > 0 ? (pos.unrealizedPnlUsd / pos.marginUsdt) * 100 : 0;

    if (rawMovePct > pos.peakMovePct) {
      pos.peakMovePct = rawMovePct;
    }

    // 1. Check exits FIRST — always run local TP check as an instant backup even in live Bybit mode
    // (if Bybit's server TP already fired, isPositionAlreadyClosedError marks it cleanly with zero lag)
    const clampedTp = clampTpBeforeLevel({
      tradeSide: pos.side,
      direction: pos.tradeDirection ?? this.config.tradeDirection,
      levelPrice: pos.levelPrice,
      entryPrice: pos.entryPrice,
      takeProfitPct: pos.takeProfitPct,
    });
    const targetTpPct = clampedTp.effectiveTpPct;
    if (pos.trailingTpEnabled) {
      const activationPct =
        pos.trailingActivationPct && pos.trailingActivationPct > 0
          ? pos.trailingActivationPct
          : targetTpPct > 0
          ? targetTpPct
          : pos.takeProfitPct;
      if (activationPct > 0 && !pos.trailingActive && rawMovePct >= activationPct) {
        this.activateTrailingProfitFloor(pos, activationPct, rawMovePct);
      }
      if (pos.trailingActive) {
        const effCb = this.getEffectiveTpCallbackPct(pos);
        pos.trailingCallbackPct = effCb;
        const floorPct = pos.trailingFloorPct ?? activationPct;
        // Ironclad profit floor: lockMovePct NEVER drops below the TP% Stop-Loss insurance (e.g. +1.0%)!
        const lockMovePct = Math.max(floorPct, pos.peakMovePct - effCb);
        pos.trailingStopPrice =
          pos.side === 'LONG'
            ? pos.entryPrice * (1 + lockMovePct / 100)
            : pos.entryPrice * (1 - lockMovePct / 100);
        if (!pos.trailingFloorSynced && pos.mode === 'live' && pos.exchange === 'bybit' && pos.market === 'futures' && rawMovePct >= floorPct + 0.03) {
          void this.syncTrailingProfitLockSl(pos);
        }
        if (rawMovePct <= lockMovePct) {
          this.dcaBreaches.delete(pos.id);
          return 'trailing_tp';
        }
      }
    } else if (targetTpPct > 0 && rawMovePct >= targetTpPct - 1e-6) {
      this.dcaBreaches.delete(pos.id);
      return 'take_profit';
    }

    if (pos.stopLossPct > 0 && rawMovePct <= -pos.stopLossPct) {
      this.dcaBreaches.delete(pos.id);
      return 'stop_loss';
    }
    if (this.config.maxHoldSec > 0 && Date.now() - pos.openedAt >= this.config.maxHoldSec * 1000) {
      this.dcaBreaches.delete(pos.id);
      return 'timeout';
    }

    // 2. Auto-averaging (DCA): instant touch check + latched breach check (catches fast spikes & retries)
    const nextDca = this.computeNextDcaPrice(pos);
    pos.nextDcaPrice = nextDca;
    if (nextDca !== undefined) {
      let breach = this.getActiveDcaBreach(pos, nextDca);
      if (this.isPriceBreachingDca(pos.side, pos.currentPrice, nextDca)) {
        breach = this.recordDcaBreach(pos, nextDca, pos.currentPrice, 'tick');
      }
      if (breach && !this.dcaInFlight.has(pos.id)) {
        const remainingBudget = Math.max(0, pos.dcaMaxTotalUsdt - pos.marginUsdt);
        const addMargin = Math.min(this.getNextDcaAmount(pos), remainingBudget);
        if (addMargin >= 1) {
          await this.executeDcaOrder(pos, addMargin, breach);
        }
      }
    } else {
      this.dcaBreaches.delete(pos.id);
    }

    return null;
  }

  private async evaluateOpenPositions() {
    const toClose: Array<{ pos: OpenPosition; reason: CloseReason }> = [];
    const snapshot = [...this.openPositions];

    for (const pos of snapshot) {
      const reason = await this.evaluateSinglePosition(pos);
      if (reason) {
        toClose.push({ pos, reason });
      }
    }

    if (toClose.length > 0) {
      await Promise.allSettled(
        toClose.map((item) => this.closePositionInternal(item.pos.id, item.reason))
      );
      this.checkDailyLossLimit();
    }
  }

  private async executeDcaOrder(
    pos: OpenPosition,
    addMargin: number,
    breach?: DcaBreachState
  ) {
    if (this.dcaInFlight.has(pos.id) || this.closeInFlight.has(pos.id)) return;
    if (!this.openPositions.some((p) => p.id === pos.id)) return;
    const dcaKey = `dca:${pos.id}`;
    if (this.isErrorCoolingDown(dcaKey)) {
      return;
    }

    this.dcaInFlight.add(pos.id);
    try {
      let fillPrice = pos.currentPrice;
      const addNotional = addMargin * pos.leverage;
      let addQty = addNotional / fillPrice;

      if (pos.mode === 'demo') {
        if (this.demoBalance < addMargin) {
          const msg = `Недостаточно демо-баланса ($${this.demoBalance.toFixed(2)}) для усреднения ${pos.baseAsset} на $${addMargin.toFixed(2)}.`;
          const hint = 'Уменьшите сумму усреднения, закройте часть сделок или сбросьте демо-счёт.';
          const waitSec = Math.round(this.recordOrderError(dcaKey, msg) / 1000);
          this.logEvent('warn', `${msg} Пауза по ${pos.baseAsset} ${waitSec}с.`, hint);
          return;
        }
        this.demoBalance -= addMargin;
        this.clearOrderError(dcaKey);
      } else {
        const apiRes = await executeLiveMarketOrder({
          exchange: pos.exchange,
          market: pos.market,
          symbol: pos.symbol,
          side: pos.side === 'LONG' ? 'BUY' : 'SELL',
          qty: addQty,
          price: fillPrice,
          leverage: pos.leverage,
          reduceOnly: false,
          bybitEnv: this.config.bybitEnv,
          positionSide: pos.side,
          positionIdx: pos.positionIdx,
          skipFreshPriceFetch: fillPrice > 0,
        });
        if (!apiRes.ok) {
          if (
            pos.market === 'futures' &&
            isPositionAlreadyClosedError(apiRes.rawError || apiRes.error || '')
          ) {
            this.clearOrderError(dcaKey);
            this.recordClosedPosition(
              pos,
              fillPrice,
              'external',
              `[${pos.exchange.toUpperCase()}] Позиция ${pos.side} ${pos.baseAsset} уже закрыта на бирже — усреднение отменено, сделка снята из отслеживания.`
            );
            return;
          }
          const errText = apiRes.error || 'Неизвестная ошибка биржи';
          // Circuit breaker: pause bot immediately on ANY live DCA error
          this.config.running = false;
          this.circuitBreakerError = {
            message: `Аварийный стоп: усреднение ${pos.side} ${pos.baseAsset} — ${errText}`,
            hint: apiRes.errorHint,
            symbol: pos.symbol,
            time: Date.now(),
          };
          this.logEvent(
            'error',
            `[${pos.exchange.toUpperCase()}] Аварийный стоп! Усреднение ${pos.side} ${pos.baseAsset}: ${errText}`,
            apiRes.errorHint
          );
          return;
        }
        this.clearOrderError(dcaKey);
        if (apiRes.qtyUsed) addQty = apiRes.qtyUsed;
        if (apiRes.fillPrice && apiRes.fillPrice > 0) fillPrice = apiRes.fillPrice;
        if (apiRes.positionIdxUsed !== undefined) pos.positionIdx = apiRes.positionIdxUsed;
      }

      if (!this.openPositions.some((p) => p.id === pos.id)) return;

      const actualAddedNotional = addQty * fillPrice;
      const newQty = pos.qty + addQty;
      const newNotional = pos.notionalUsdt + actualAddedNotional;
      const newAvgPrice = (pos.qty * pos.entryPrice + addQty * fillPrice) / newQty;
      const now = Date.now();

      pos.qty = newQty;
      pos.notionalUsdt = newNotional;
      pos.entryPrice = newAvgPrice;
      pos.marginUsdt += addMargin;
      pos.lastEntryPrice = fillPrice;
      pos.dcaCount += 1;
      pos.peakMovePct = 0;
      pos.trailingActive = false;
      pos.trailingStopPrice = undefined;
      pos.entries.push({ time: now, price: fillPrice, marginUsdt: addMargin, qty: addQty });
      this.dcaBreaches.delete(pos.id);
      this.lastWickCheckAt.delete(pos.id);
      pos.nextDcaPrice = this.computeNextDcaPrice(pos);

      // Live Bybit: update position TP only when trailing TP is OFF (trailing TP tracks peak profit locally without a fixed cap)
      if (
        !pos.trailingTpEnabled &&
        pos.mode === 'live' &&
        pos.exchange === 'bybit' &&
        pos.market === 'futures' &&
        pos.takeProfitPct > 0
      ) {
        void this.syncAndPlaceBybitTp(pos.id, { isDcaUpdate: true });
      }

      const breachRecovered =
        breach &&
        (pos.side === 'LONG' ? fillPrice > breach.targetPrice : fillPrice < breach.targetPrice);
      const breachNote = breachRecovered
        ? ` · уровень ${Number(breach.targetPrice.toPrecision(6))} пробит прострелом до ${Number(breach.breachPrice.toPrecision(6))}`
        : '';

      // Recalculate current PnL immediately against new average price
      const updatedMovePct =
        pos.side === 'LONG'
          ? ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100
          : ((pos.entryPrice - pos.currentPrice) / pos.entryPrice) * 100;
      const grossPnlUsd = (updatedMovePct / 100) * pos.notionalUsdt;
      const estFeesUsd = pos.notionalUsdt * (this.getEffectiveFeePct() / 100) * 2;
      pos.unrealizedMovePct = updatedMovePct;
      pos.unrealizedPnlUsd = grossPnlUsd - estFeesUsd;
      pos.unrealizedRoePct = pos.marginUsdt > 0 ? (pos.unrealizedPnlUsd / pos.marginUsdt) * 100 : 0;

      this.logEvent(
        'trade',
        `${pos.mode === 'live' ? '[LIVE]' : '[ДЕМО]'} Усреднение #${pos.dcaCount} ${pos.side} ${pos.baseAsset} по ${fillPrice} (+$${addMargin.toFixed(0)} · в сделке $${pos.marginUsdt.toFixed(0)} / $${pos.dcaMaxTotalUsdt.toFixed(0)} · новая ср. цена ${Number(newAvgPrice.toPrecision(6))}${breachNote})`
      );
      this.persistState();
    } finally {
      this.dcaInFlight.delete(pos.id);
    }
  }

  private async evaluateBreakoutSignal(params: {
    key: string;
    exchange: ExchangeId;
    market: MarketType;
    symbol: string;
    kind: PendingBreakout['kind'];
    tradeSide: PositionSide;
    refPrice: number;
    price: number;
    thresholdPct: number;
    levelKey?: string;
    cascadeId?: string;
    cascadeSide?: PositionSide;
    cascadeTf?: KlineInterval;
    takeProfitPctOverride?: number;
    stopLossPctOverride?: number;
    triggerWindowSec?: number;
    maxArmPct?: number;
    tpBufferPct?: number;
    levelQuality?: number;
  }): Promise<{
    fired: boolean;
    ok: boolean;
    error?: string;
    errorHint?: string;
    skippedCooldown?: boolean;
  }> {
    const {
      key,
      exchange,
      market,
      symbol,
      kind,
      tradeSide,
      refPrice,
      price,
      thresholdPct,
    } = params;
    const now = Date.now();
    const baseAsset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
    // Signed extension in the breakout direction (positive when moving past level)
    const favExtPct =
      tradeSide === 'SHORT'
        ? ((price - refPrice) / refPrice) * 100
        : ((refPrice - price) / refPrice) * 100;
    const targetPullback = Math.max(0, this.config.entryPullbackPct);

    const existing = this.pendingBreakouts.get(key);

    const computeLevelTp = (
      entryP: number,
      levelP: number,
      side: PositionSide,
      bufPct?: number
    ): { tpPct?: number; tpPrice?: number } => {
      if (bufPct === undefined || levelP <= 0 || entryP <= 0) return {};
      const tpPrice =
        side === 'SHORT' ? levelP * (1 + bufPct / 100) : levelP * (1 - bufPct / 100);
      const rawTpPct =
        side === 'SHORT'
          ? ((entryP - tpPrice) / entryP) * 100
          : ((tpPrice - entryP) / entryP) * 100;
      if (!Number.isFinite(rawTpPct) || rawTpPct < 0.15) return {};
      return { tpPct: Math.round(rawTpPct * 100) / 100, tpPrice };
    };

    // Instant entry mode when pullback confirmation is disabled (0%)
    if (targetPullback <= 0) {
      if (existing) this.pendingBreakouts.delete(key);
      if (favExtPct < thresholdPct) return { fired: false, ok: false };
      if (params.maxArmPct && favExtPct > params.maxArmPct) return { fired: false, ok: false };

      const scTp =
        kind === 'single_candle'
          ? computeLevelTp(price, refPrice, tradeSide, params.tpBufferPct)
          : {};
      if (kind === 'single_candle' && !scTp.tpPct) {
        return { fired: false, ok: false };
      }

      const signedExt = tradeSide === 'SHORT' ? favExtPct : -favExtPct;
      const res = await this.openPositionInternal({
        exchange,
        market,
        symbol,
        side: tradeSide,
        price,
        triggerSpikePct: signedExt,
        triggerWindowSec: params.triggerWindowSec ?? 0,
        takeProfitPctOverride:
          kind === 'single_candle' ? scTp.tpPct : params.takeProfitPctOverride,
        trailingTpEnabledOverride: kind === 'single_candle' ? false : undefined,
        stopLossPctOverride: params.stopLossPctOverride,
        triggerLabelOverride:
          kind === 'single_candle'
            ? `1-свеча пробой уровня ${Number(refPrice.toPrecision(6))} (${signedExt >= 0 ? '+' : ''}${signedExt.toFixed(2)}% за уровнем, ТФ ${params.cascadeTf ?? this.config.singleCandleTf}${params.levelQuality ? `, кач. ${params.levelQuality}` : ''} → фикс. TP ${scTp.tpPrice ? Number(scTp.tpPrice.toPrecision(6)) : ''} (+${scTp.tpPct?.toFixed(2)}%))`
            : kind === 'auto_cascade'
            ? `прострел ${params.cascadeSide === 'LONG' ? 'ЛОНГ' : 'ШОРТ'}-уровня ${Number(refPrice.toPrecision(6))} (${signedExt >= 0 ? '+' : ''}${signedExt.toFixed(2)}%, порог ${thresholdPct}%, ТФ ${params.cascadeTf ?? this.config.cascadeTf})`
            : kind === 'manual_cascade'
            ? `каскад ${params.cascadeSide === 'LONG' ? 'ЛОНГ' : 'ШОРТ'} ${Number(refPrice.toPrecision(6))} (${signedExt >= 0 ? '+' : ''}${signedExt.toFixed(2)}%, порог ${thresholdPct}%)`
            : undefined,
      });
      if (res.ok && params.levelKey) {
        const targetSet =
          kind === 'single_candle' ? this.tradedSingleLevels : this.tradedAutoLevels;
        if (targetSet.size > 500) {
          const oldest = targetSet.values().next().value;
          if (oldest) targetSet.delete(oldest);
        }
        targetSet.add(params.levelKey);
      }
      return {
        fired: true,
        ok: res.ok,
        error: res.error,
        errorHint: res.errorHint,
        skippedCooldown: res.skippedCooldown,
      };
    }

    // Peak-momentum mode: do NOT enter blindly at 2% while candle keeps surging 2->4->6%+
    if (!existing) {
      if (favExtPct < thresholdPct) return { fired: false, ok: false };
      if (params.maxArmPct && favExtPct > params.maxArmPct) return { fired: false, ok: false };

      this.pendingBreakouts.set(key, {
        key,
        exchange,
        market,
        symbol,
        kind,
        tradeSide,
        refPrice,
        currentPrice: price,
        bestPrice: price,
        bestMovePct: favExtPct,
        thresholdPct,
        armedAt: now,
        lastPeakAt: now,
        levelKey: params.levelKey,
        cascadeId: params.cascadeId,
        cascadeSide: params.cascadeSide,
        cascadeTf: params.cascadeTf,
        takeProfitPctOverride: params.takeProfitPctOverride,
        stopLossPctOverride: params.stopLossPctOverride,
        triggerWindowSec: params.triggerWindowSec,
        tpBufferPct: params.tpBufferPct,
        levelQuality: params.levelQuality,
      });

      const signedStr = `${tradeSide === 'SHORT' ? '+' : '−'}${favExtPct.toFixed(2)}%`;
      const tag = kind === 'single_candle' ? '[1-СВЕЧА]' : '[ПИК]';
      this.logEvent(
        'info',
        `${tag} ${baseAsset}: пробой ${signedStr} за уровнем ${Number(refPrice.toPrecision(6))} (≥${thresholdPct}%) — ждём пик свечи (откат ${targetPullback}%) для входа в ${tradeSide}.`
      );
      return { fired: false, ok: false };
    }

    // Update live tracker
    existing.currentPrice = price;
    existing.thresholdPct = thresholdPct;

    // Cancel if price collapsed completely back inside the level before we filled
    const minKeepPct = kind === 'spike' ? thresholdPct * 0.25 : 0;
    if (favExtPct <= minKeepPct) {
      this.pendingBreakouts.delete(key);
      return { fired: false, ok: false };
    }

    // Keep riding the rocket further! (no upper cap once armed)
    const isNewPeak =
      tradeSide === 'SHORT' ? price > existing.bestPrice : price < existing.bestPrice;
    if (isNewPeak) {
      existing.bestPrice = price;
      existing.bestMovePct = favExtPct;
      existing.lastPeakAt = now;
      return { fired: false, ok: false };
    }

    const pullbackPct =
      tradeSide === 'SHORT'
        ? ((existing.bestPrice - price) / existing.bestPrice) * 100
        : ((price - existing.bestPrice) / existing.bestPrice) * 100;

    const hitPullback = pullbackPct >= targetPullback;
    const hitStall = now - existing.lastPeakAt >= PEAK_STALL_CONFIRM_MS && favExtPct >= thresholdPct;

    if (!hitPullback && !hitStall) {
      return { fired: false, ok: false };
    }

    this.pendingBreakouts.delete(key);

    const scTp =
      kind === 'single_candle'
        ? computeLevelTp(price, existing.refPrice, tradeSide, existing.tpBufferPct)
        : {};
    if (kind === 'single_candle' && !scTp.tpPct) {
      return { fired: false, ok: false };
    }

    const signedExt = tradeSide === 'SHORT' ? favExtPct : -favExtPct;
    const peakStr = `${tradeSide === 'SHORT' ? '+' : '−'}${existing.bestMovePct.toFixed(2)}%`;
    const curStr = `${signedExt >= 0 ? '+' : ''}${signedExt.toFixed(2)}%`;
    const reasonText = hitPullback
      ? `пик ${peakStr} → вход ${curStr}, откат ${pullbackPct.toFixed(2)}%`
      : `пик ${peakStr} зафиксирован (${Math.round((now - existing.lastPeakAt) / 1000)}с)`;

    const res = await this.openPositionInternal({
      exchange,
      market,
      symbol,
      side: tradeSide,
      price,
      triggerSpikePct: signedExt,
      triggerWindowSec: existing.triggerWindowSec ?? 0,
      takeProfitPctOverride:
        kind === 'single_candle' ? scTp.tpPct : existing.takeProfitPctOverride,
      trailingTpEnabledOverride: kind === 'single_candle' ? false : undefined,
      stopLossPctOverride: existing.stopLossPctOverride,
      triggerLabelOverride:
        kind === 'single_candle'
          ? `1-свеча пробой уровня ${Number(existing.refPrice.toPrecision(6))} (${reasonText}, ТФ ${existing.cascadeTf ?? this.config.singleCandleTf}${existing.levelQuality ? `, кач. ${existing.levelQuality}` : ''} → фикс. TP ${scTp.tpPrice ? Number(scTp.tpPrice.toPrecision(6)) : ''} (+${scTp.tpPct?.toFixed(2)}%))`
          : kind === 'auto_cascade'
          ? `прострел ${existing.cascadeSide === 'LONG' ? 'ЛОНГ' : 'ШОРТ'}-уровня ${Number(existing.refPrice.toPrecision(6))} (${reasonText}, порог ${thresholdPct}%, ТФ ${existing.cascadeTf ?? this.config.cascadeTf})`
          : kind === 'manual_cascade'
          ? `каскад ${existing.cascadeSide === 'LONG' ? 'ЛОНГ' : 'ШОРТ'} ${Number(existing.refPrice.toPrecision(6))} (${reasonText}, порог ${thresholdPct}%)`
          : `скачок (${reasonText}, порог ${thresholdPct}% за ${existing.triggerWindowSec ?? this.config.spikeWindowSec}с)`,
    });

    if (res.ok) {
      if (existing.levelKey) {
        const targetSet =
          kind === 'single_candle' ? this.tradedSingleLevels : this.tradedAutoLevels;
        if (targetSet.size > 500) {
          const oldest = targetSet.values().next().value;
          if (oldest) targetSet.delete(oldest);
        }
        targetSet.add(existing.levelKey);
      }
      if (kind === 'auto_cascade') {
        this.logEvent(
          'info',
          `[КАСКАД-ПИК] ${baseAsset}: ${reasonText} → открыт ${tradeSide}.`
        );
      } else if (kind === 'single_candle') {
        this.logEvent(
          'info',
          `[1-СВЕЧА] ${baseAsset}: ${reasonText} → открыт ${tradeSide} с TP перед уровнем (+${scTp.tpPct?.toFixed(2)}%).`
        );
      }
    }
    return {
      fired: true,
      ok: res.ok,
      error: res.error,
      errorHint: res.errorHint,
      skippedCooldown: res.skippedCooldown,
    };
  }

  /**
   * Обычная торговля (строго 1-свечной пробой качественного горизонтального уровня):
   * - Берётся только часть свечи ПОСЛЕ пробоя уровня (не вся свеча!)
   * - Тейк-профит ставится перед уровнем с отступом singleCandleTpBufferPct (напр. пробой 2.00%, отступ 0.20% → цель ~1.80%)
   */
  private async scanForEntries() {
    const {
      exchange,
      market,
      singleCandleTf,
      singleCandleStyle,
      singleCandleMinBreakPct,
      singleCandleTpBufferPct,
      singleCandleMinQuality,
      directionMode,
    } = this.config;
    const symbols = this.getMonitoredSymbols();
    if (!symbols.length) return;

    // Fast non-blocking background refresh using the 1-candle timeframe
    void this.refreshCascadeKlines(exchange, market, singleCandleTf, symbols, 2000, 10);

    const now = Date.now();
    const minBreakPct = Math.max(1.0, singleCandleMinBreakPct);

    // 1. Continue already-armed 1-candle peak trackers first
    for (const [k, pb] of Array.from(this.pendingBreakouts.entries())) {
      if (pb.kind !== 'single_candle' || pb.exchange !== exchange || pb.market !== market) continue;
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.isErrorCoolingDown(`open:${exchange}:${market}:${pb.symbol}`)) continue;
      const cdKey = `${exchange}:${pb.symbol}`;
      if ((this.cooldownUntil.get(cdKey) ?? 0) > now) {
        this.pendingBreakouts.delete(k);
        continue;
      }
      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === pb.symbol)) {
        this.pendingBreakouts.delete(k);
        continue;
      }
      const ticker = this.latestTickers.get(this.key(exchange, market, pb.symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      await this.evaluateBreakoutSignal({
        key: k,
        exchange,
        market,
        symbol: pb.symbol,
        kind: 'single_candle',
        tradeSide: pb.tradeSide,
        refPrice: pb.refPrice,
        price: ticker.lastPrice,
        thresholdPct: minBreakPct,
        levelKey: pb.levelKey,
        cascadeTf: pb.cascadeTf ?? singleCandleTf,
        tpBufferPct: pb.tpBufferPct ?? singleCandleTpBufferPct,
        levelQuality: pb.levelQuality,
      });
    }

    // 2. Scan monitored coins for clean quality 1-candle level breakouts
    const preset = SINGLE_STYLE_PRESETS[singleCandleStyle];
    for (const symbol of symbols) {
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.isErrorCoolingDown(`open:${exchange}:${market}:${symbol}`)) continue;

      const cdKey = `${exchange}:${symbol}`;
      if ((this.cooldownUntil.get(cdKey) ?? 0) > now) continue;
      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol)) continue;

      const ticker = this.latestTickers.get(this.key(exchange, market, symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      const cached = this.klineCache.get(`${exchange}:${market}:${singleCandleTf}:${symbol}`);
      if (!cached || cached.candles.length < (singleCandleStyle === 'active' ? 12 : 18)) continue;

      const liveCandles = this.withLiveCandle(
        cached.candles,
        singleCandleTf,
        ticker.lastPrice,
        now
      );

      const levels = detectSingleCandleLevels(liveCandles, {
        style: singleCandleStyle,
        minQuality: singleCandleMinQuality,
        maxLevelsPerSide: preset.maxLevelsPerSide,
      });
      if (!levels.length) continue;

      const matches = evaluateSingleCandleBreakout({
        candles: liveCandles,
        levels,
        livePrice: ticker.lastPrice,
        minBreakPct,
        tpBufferPct: singleCandleTpBufferPct,
        directionMode,
      });
      if (!matches.length) continue;

      for (const m of matches) {
        if (market === 'spot' && m.tradeSide === 'SHORT') continue;
        const levelKey = `${exchange}:${market}:${singleCandleTf}:${singleCandleStyle}:${symbol}:${m.level.side}:${m.level.time}`;
        if (this.tradedSingleLevels.has(levelKey)) continue;
        const pbKey = `sc:${levelKey}`;
        if (this.pendingBreakouts.has(pbKey)) continue;

        await this.evaluateBreakoutSignal({
          key: pbKey,
          exchange,
          market,
          symbol,
          kind: 'single_candle',
          tradeSide: m.tradeSide,
          refPrice: m.level.price,
          price: ticker.lastPrice,
          thresholdPct: minBreakPct,
          levelKey,
          cascadeTf: singleCandleTf,
          tpBufferPct: singleCandleTpBufferPct,
          levelQuality: m.level.quality,
        });
        break;
      }
    }
  }

  private getKlineDurationMs(tf: KlineInterval): number {
    switch (tf) {
      case '1m':
        return 60_000;
      case '3m':
        return 180_000;
      case '5m':
        return 300_000;
      case '15m':
        return 900_000;
      case '30m':
        return 1_800_000;
      case '1h':
        return 3_600_000;
      case '4h':
        return 14_400_000;
      case '1d':
        return 86_400_000;
      default:
        return 60_000;
    }
  }

  private getWaveSignalMaxAgeMs(tf: KlineInterval): number {
    return Math.max(SIGNAL_MAX_AGE_MS, this.getKlineDurationMs(tf) * 2);
  }

  /**
   * Синхронизирует последнюю (живую) свечу с мгновенной ценой тикера,
   * чтобы сканер видел реальный пробой каждые ~0.65с даже между REST-запросами свечей.
   */
  private withLiveCandle(
    candles: Candle[],
    tf: KlineInterval,
    livePrice: number,
    nowMs: number,
    batchMinPrice?: number,
    batchMaxPrice?: number
  ): Candle[] {
    if (!candles.length || livePrice <= 0) return candles;
    const tfMs = this.getKlineDurationMs(tf);
    const bucketStart = Math.floor(nowMs / tfMs) * tfMs;
    const last = candles[candles.length - 1];
    const hiExt =
      batchMaxPrice && batchMaxPrice > 0 ? Math.max(livePrice, batchMaxPrice) : livePrice;
    const loExt =
      batchMinPrice && batchMinPrice > 0 ? Math.min(livePrice, batchMinPrice) : livePrice;
    if (bucketStart > last.time) {
      return [
        ...candles,
        {
          time: bucketStart,
          open: last.close,
          high: Math.max(last.close, hiExt),
          low: Math.min(last.close, loExt),
          close: livePrice,
          volume: 0,
        },
      ];
    }
    const updatedLast: Candle = {
      ...last,
      high: Math.max(last.high, hiExt),
      low: Math.min(last.low, loExt),
      close: livePrice,
    };
    return [...candles.slice(0, -1), updatedLast];
  }

  private async refreshCascadeKlines(
    exchange: ExchangeId,
    market: MarketType,
    tf: KlineInterval,
    symbols: string[],
    staleMs = 15_000,
    batchSize = 6
  ) {
    if (this.klineBusy || !symbols.length) return;
    const now = Date.now();
    const BATCH = Math.max(1, Math.min(12, batchSize));
    const toFetch: string[] = [];

    for (let i = 0; i < symbols.length && toFetch.length < BATCH; i++) {
      const sym = symbols[(this.klineCursor + i) % symbols.length];
      const cacheKey = `${exchange}:${market}:${tf}:${sym}`;
      const entry = this.klineCache.get(cacheKey);
      if (!entry || now - entry.fetchedAt >= staleMs) {
        toFetch.push(sym);
      }
    }
    this.klineCursor = (this.klineCursor + BATCH) % Math.max(1, symbols.length);
    if (!toFetch.length) return;

    this.klineBusy = true;
    try {
      await Promise.allSettled(
        toFetch.map(async (sym) => {
          const candles = await fetchKlines(exchange, market, sym, tf, 180);
          if (candles.length >= 12) {
            this.klineCache.set(`${exchange}:${market}:${tf}:${sym}`, {
              candles,
              fetchedAt: Date.now(),
            });
          }
        })
      );
    } finally {
      this.klineBusy = false;
    }
  }

  /**
   * Strict cascade sweep strategy with peak-momentum tracking:
   * - LONG level swept UP >= threshold% -> arms SHORT peak tracker (rides 3->5->7%+), enters on pullback
   * - SHORT level swept DOWN >= threshold% -> arms LONG peak tracker (rides -3->-5->-7%+), enters on bounce
   */
  private async scanCascadeBreakouts() {
    const {
      exchange,
      market,
      cascadeTf,
      cascadeSensitivity,
      cascadeMaxLevels,
      cascadeReversalPct,
      spikeThresholdPct,
      directionMode,
    } = this.config;
    const symbols = this.getMonitoredSymbols();
    if (!symbols.length) return;

    // Non-blocking background refresh so fast 850ms price ticks NEVER stall waiting for klines
    void this.refreshCascadeKlines(exchange, market, cascadeTf, symbols);

    const now = Date.now();
    const maxArmPct = Math.max(spikeThresholdPct * 12, 40);

    // 1. Update already-armed auto-cascade peak trackers FIRST (fastest possible fill!)
    for (const [k, pb] of Array.from(this.pendingBreakouts.entries())) {
      if (pb.kind !== 'auto_cascade' || pb.exchange !== exchange || pb.market !== market) continue;
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.isErrorCoolingDown(`open:${exchange}:${market}:${pb.symbol}`)) continue;

      const cdKey = `${exchange}:${pb.symbol}`;
      if ((this.cooldownUntil.get(cdKey) ?? 0) > now) {
        this.pendingBreakouts.delete(k);
        continue;
      }
      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === pb.symbol)) {
        this.pendingBreakouts.delete(k);
        continue;
      }
      const ticker = this.latestTickers.get(this.key(exchange, market, pb.symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      await this.evaluateBreakoutSignal({
        key: k,
        exchange,
        market,
        symbol: pb.symbol,
        kind: 'auto_cascade',
        tradeSide: pb.tradeSide,
        refPrice: pb.refPrice,
        price: ticker.lastPrice,
        thresholdPct: spikeThresholdPct,
        levelKey: pb.levelKey,
        cascadeSide: pb.cascadeSide,
        cascadeTf: pb.cascadeTf,
      });
    }

    // 2. Scan monitored symbols for new breakouts
    for (const symbol of symbols) {
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.isErrorCoolingDown(`open:${exchange}:${market}:${symbol}`)) continue;

      const cdKey = `${exchange}:${symbol}`;
      if ((this.cooldownUntil.get(cdKey) ?? 0) > now) continue;
      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol)) continue;

      const ticker = this.latestTickers.get(this.key(exchange, market, symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      const cached = this.klineCache.get(`${exchange}:${market}:${cascadeTf}:${symbol}`);
      if (!cached || cached.candles.length < 12) continue;

      const candidates = detectBreakoutCandidateLevels(cached.candles, {
        maxLevels: cascadeMaxLevels,
        reversalPct: cascadeReversalPct,
        sensitivity: cascadeSensitivity,
      });
      if (!candidates.length) continue;

      const price = ticker.lastPrice;

      for (const lv of candidates) {
        const levelKey = `${exchange}:${market}:${cascadeTf}:${symbol}:${lv.side}:${lv.time}`;
        if (this.tradedAutoLevels.has(levelKey)) continue;
        const pbKey = `auto:${levelKey}`;
        if (this.pendingBreakouts.has(pbKey)) continue;

        const extPct = ((price - lv.price) / lv.price) * 100;
        let tradeSide: PositionSide | null = null;

        if (lv.side === 'LONG') {
          if (
            (directionMode === 'pump_short' || directionMode === 'contrarian') &&
            extPct >= spikeThresholdPct &&
            extPct <= maxArmPct
          ) {
            tradeSide = 'SHORT';
          }
        } else if (
          (directionMode === 'dip_long' || directionMode === 'contrarian') &&
          extPct <= -spikeThresholdPct &&
          extPct >= -maxArmPct
        ) {
          tradeSide = 'LONG';
        }

        if (!tradeSide) continue;
        if (market === 'spot' && tradeSide === 'SHORT') continue;

        await this.evaluateBreakoutSignal({
          key: pbKey,
          exchange,
          market,
          symbol,
          kind: 'auto_cascade',
          tradeSide,
          refPrice: lv.price,
          price,
          thresholdPct: spikeThresholdPct,
          levelKey,
          cascadeSide: lv.side,
          cascadeTf,
          maxArmPct,
        });
        break;
      }
    }
  }

  private async scanManualCascades() {
    const { exchange, market } = this.config;
    const armed = this.manualCascades.filter(
      (c) => c.status === 'armed' && c.exchange === exchange && c.market === market
    );
    if (!armed.length) return;

    const now = Date.now();
    for (const c of armed) {
      if (this.openPositions.length >= this.config.maxOpenPositions) return;
      if (this.isErrorCoolingDown(`open:${exchange}:${market}:${c.symbol}`)) continue;

      const ticker = this.latestTickers.get(this.key(exchange, market, c.symbol));
      if (!ticker || ticker.lastPrice <= 0) continue;

      const lastAttempt = this.manualCascadeAttempts.get(c.id) ?? 0;
      if (now - lastAttempt < ERROR_RETRY_BASE_MS) continue;

      if (this.openPositions.some((p) => p.exchange === exchange && p.symbol === c.symbol)) continue;

      const price = ticker.lastPrice;
      const moveFromLevelPct = ((price - c.price) / c.price) * 100;
      const tradeSide: PositionSide = c.side === 'LONG' ? 'SHORT' : 'LONG';

      const pbKey = `manual:${c.id}`;
      const isTracked = this.pendingBreakouts.has(pbKey);
      const crossedThreshold =
        c.side === 'LONG' ? moveFromLevelPct >= c.triggerPct : moveFromLevelPct <= -c.triggerPct;

      if (!isTracked && !crossedThreshold) continue;

      if (market === 'spot' && tradeSide === 'SHORT') {
        this.manualCascadeAttempts.set(c.id, now);
        this.pendingBreakouts.delete(pbKey);
        c.lastError = 'На споте нельзя открыть продажу (шорт) от лонг-каскада.';
        c.lastErrorHint = 'Переключите рынок на «Фьючерсы» для открытия сделок на продажу или поставьте шорт-каскад (он открывает покупку).';
        this.logEvent(
          'warn',
          `[КАСКАД] ${c.baseAsset}: пробит ЛОНГ-каскад ${c.price} (${moveFromLevelPct >= 0 ? '+' : ''}${moveFromLevelPct.toFixed(2)}%), но на споте SHORT недоступен.`,
          c.lastErrorHint
        );
        continue;
      }

      const result = await this.evaluateBreakoutSignal({
        key: pbKey,
        exchange,
        market,
        symbol: c.symbol,
        kind: 'manual_cascade',
        tradeSide,
        refPrice: c.price,
        price,
        thresholdPct: c.triggerPct,
        cascadeId: c.id,
        cascadeSide: c.side,
        takeProfitPctOverride: c.takeProfitPct,
        stopLossPctOverride: c.stopLossPct,
      });

      if (result.fired && !result.skippedCooldown) {
        this.manualCascadeAttempts.set(c.id, now);
        if (result.ok) {
          c.status = 'triggered';
          c.triggeredAt = now;
          c.triggeredPrice = price;
          c.lastError = undefined;
          c.lastErrorHint = undefined;
        } else if (result.error) {
          c.lastError = result.error;
          c.lastErrorHint = result.errorHint;
        }
      }
    }
  }

  public addManualCascade(params: {
    exchange: ExchangeId;
    market: MarketType;
    symbol: string;
    side: PositionSide;
    price: number;
    triggerPct: number;
    takeProfitPct: number;
    stopLossPct?: number;
    anchorTime?: number;
  }): { ok: boolean; cascade?: ManualCascade; error?: string } {
    const cleanBase = String(params.symbol || '')
      .trim()
      .toUpperCase()
      .replace(/\/?USDT$/, '');
    if (!/^[A-Z0-9]{1,12}$/.test(cleanBase)) {
      return { ok: false, error: 'Некорректный тикер монеты.' };
    }
    const price = Number(params.price);
    if (!Number.isFinite(price) || price <= 0) {
      return { ok: false, error: 'Укажите корректную цену каскада.' };
    }
    if (this.manualCascades.length >= 50) {
      return { ok: false, error: 'Достигнут лимит ручных каскадов (50). Удалите старые.' };
    }

    const clamp = (val: unknown, min: number, max: number, fb: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
    };

    const anchorTime =
      params.anchorTime !== undefined && Number.isFinite(Number(params.anchorTime)) && Number(params.anchorTime) > 0
        ? Math.floor(Number(params.anchorTime))
        : Date.now();

    const cascade: ManualCascade = {
      id: `mc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      exchange: params.exchange === 'binance' ? 'binance' : 'bybit',
      market: params.market === 'spot' ? 'spot' : 'futures',
      symbol: `${cleanBase}USDT`,
      baseAsset: cleanBase,
      side: params.side === 'SHORT' ? 'SHORT' : 'LONG',
      price,
      triggerPct: Math.round(clamp(params.triggerPct, 0.05, 50, 2.0) * 100) / 100,
      takeProfitPct: Math.round(clamp(params.takeProfitPct, 0.05, 100, this.config.takeProfitPct) * 100) / 100,
      stopLossPct: Math.round(clamp(params.stopLossPct ?? 0, 0, 100, 0) * 100) / 100,
      status: 'armed',
      createdAt: Date.now(),
      anchorTime,
    };

    this.manualCascades.unshift(cascade);
    const dirLabel = cascade.side === 'LONG' ? 'ЛОНГ-каскад (→ SHORT)' : 'ШОРТ-каскад (→ LONG)';
    this.logEvent(
      'info',
      `Добавлен ${dirLabel} ${cascade.baseAsset} по ${cascade.price} · вход при пробое ${cascade.triggerPct}% · TP +${cascade.takeProfitPct}%`
    );
    this.persistState();
    return { ok: true, cascade };
  }

  public updateManualCascade(
    id: string,
    patch: Partial<
      Pick<ManualCascade, 'price' | 'triggerPct' | 'takeProfitPct' | 'stopLossPct' | 'status' | 'anchorTime'>
    >
  ): { ok: boolean; cascade?: ManualCascade; error?: string } {
    const c = this.manualCascades.find((x) => x.id === id);
    if (!c) return { ok: false, error: 'Каскад не найден.' };

    const clamp = (val: unknown, min: number, max: number, fb: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
    };

    if (patch.price !== undefined) {
      const p = Number(patch.price);
      if (Number.isFinite(p) && p > 0) c.price = p;
    }
    if (patch.anchorTime !== undefined) {
      const t = Number(patch.anchorTime);
      if (Number.isFinite(t) && t > 0) c.anchorTime = Math.floor(t);
    }
    if (patch.triggerPct !== undefined) {
      c.triggerPct = Math.round(clamp(patch.triggerPct, 0.05, 50, c.triggerPct) * 100) / 100;
    }
    if (patch.takeProfitPct !== undefined) {
      c.takeProfitPct = Math.round(clamp(patch.takeProfitPct, 0.05, 100, c.takeProfitPct) * 100) / 100;
    }
    if (patch.stopLossPct !== undefined) {
      c.stopLossPct = Math.round(clamp(patch.stopLossPct, 0, 100, c.stopLossPct) * 100) / 100;
    }
    if (patch.status === 'armed' || patch.status === 'paused' || patch.status === 'triggered') {
      c.status = patch.status;
      if (patch.status === 'armed') {
        c.lastError = undefined;
        this.manualCascadeAttempts.delete(c.id);
        this.pendingBreakouts.delete(`manual:${c.id}`);
      } else {
        this.pendingBreakouts.delete(`manual:${c.id}`);
      }
    }
    if (patch.price !== undefined || patch.triggerPct !== undefined) {
      this.pendingBreakouts.delete(`manual:${c.id}`);
    }
    this.persistState();
    return { ok: true, cascade: c };
  }

  public deleteManualCascade(id: string): { ok: boolean; error?: string } {
    const idx = this.manualCascades.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, error: 'Каскад не найден.' };
    const [removed] = this.manualCascades.splice(idx, 1);
    this.manualCascadeAttempts.delete(id);
    this.pendingBreakouts.delete(`manual:${id}`);
    this.logEvent('info', `Удалён ручной каскад ${removed.side} ${removed.baseAsset} (${removed.price}).`);
    this.persistState();
    return { ok: true };
  }

  public async openPositionInternal(params: {
    exchange: ExchangeId;
    market: MarketType;
    symbol: string;
    side: PositionSide;
    price: number;
    triggerSpikePct: number;
    triggerWindowSec: number;
    takeProfitPctOverride?: number;
    trailingTpEnabledOverride?: boolean;
    trailingActivationPctOverride?: number;
    trailingCallbackPctOverride?: number;
    trailingAutoCallbackOverride?: boolean;
    trailingConfirmSecOverride?: number;
    trailingPartialEnabledOverride?: boolean;
    trailingPartialPctOverride?: number;
    stopLossPctOverride?: number;
    levelPriceOverride?: number;
    triggerLabelOverride?: string;
    marginUsdtOverride?: number;
    leverageOverride?: number;
    dcaEnabledOverride?: boolean;
    dcaStepPctOverride?: number;
    dcaCountOverride?: number;
    dcaOrderUsdtOverride?: number;
    dcaScheduleOverride?: number[];
    tradeDirectionOverride?: TradeDirectionMode;
    isManual?: boolean;
    skipFreshPriceFetch?: boolean;
    /** Strict price floor for SHORT entries (never open below this price) */
    minExecPrice?: number;
    /** Strict price ceiling for LONG entries (never open above this price) */
    maxExecPrice?: number;
  }): Promise<{
    ok: boolean;
    position?: OpenPosition;
    error?: string;
    errorHint?: string;
    skippedCooldown?: boolean;
  }> {
    const mode = this.config.mode;
    const effLeverage =
      params.market === 'futures'
        ? params.leverageOverride !== undefined
          ? Math.max(1, Math.floor(params.leverageOverride))
          : this.config.leverage
        : 1;
    const marginUsdt =
      params.marginUsdtOverride !== undefined && params.marginUsdtOverride > 0
        ? params.marginUsdtOverride
        : this.config.marginUsdt;
    const notionalUsdt = marginUsdt * effLeverage;
    let qty = notionalUsdt / params.price;
    const normSymbol = params.symbol.toUpperCase().endsWith('USDT')
      ? params.symbol.toUpperCase()
      : `${params.symbol.toUpperCase()}USDT`;
    const baseAsset = normSymbol.slice(0, -4);
    const symOpenKey = `open:${params.exchange}:${params.market}:${normSymbol}`;
    const symLockKey = `${params.exchange}:${normSymbol}`;

    if (this.openPositions.some((p) => p.exchange === params.exchange && p.symbol === normSymbol)) {
      return {
        ok: false,
        skippedCooldown: !params.isManual,
        error: `По ${baseAsset} уже открыта сделка — новые сигналы игнорируются до её закрытия.`,
      };
    }

    if (this.openInFlight.has(symLockKey)) {
      return {
        ok: false,
        skippedCooldown: true,
        error: `По ${baseAsset} уже отправляется ордер на открытие — дубликат заблокирован.`,
      };
    }

    this.openInFlight.add(symLockKey);
    try {

    if (!params.isManual && this.isErrorCoolingDown(symOpenKey)) {
      return {
        ok: false,
        skippedCooldown: true,
        error: this.getErrorCooldownMessage(symOpenKey),
      };
    }

    // Hard server-side threshold floor guard (applies identically to both demo and live)
    if (
      params.side === 'SHORT' &&
      params.minExecPrice &&
      params.minExecPrice > 0 &&
      params.price < params.minExecPrice
    ) {
      const msg = `Пропуск ${baseAsset}: цена ${params.price} ниже мин. порога ${params.minExecPrice} — вход отменён.`;
      this.logEvent('info', msg);
      return { ok: false, skippedCooldown: true, error: msg };
    }
    if (
      params.side === 'LONG' &&
      params.maxExecPrice &&
      params.maxExecPrice > 0 &&
      params.price > params.maxExecPrice
    ) {
      const msg = `Пропуск ${baseAsset}: цена ${params.price} выше макс. порога ${params.maxExecPrice} — вход отменён.`;
      this.logEvent('info', msg);
      return { ok: false, skippedCooldown: true, error: msg };
    }

    if (mode === 'demo' && this.demoBalance < marginUsdt) {
      const msg = `Недостаточно демо-баланса ($${this.demoBalance.toFixed(2)}) для входа в ${baseAsset} (нужно $${marginUsdt.toFixed(2)}).`;
      const hint = 'Уменьшите «Сумму сделки $», закройте часть открытых позиций или нажмите «Сбросить демо».';
      const waitSec = Math.round(this.recordOrderError(symOpenKey, msg) / 1000);
      this.logEvent('warn', `${msg} Пауза по ${baseAsset} ${waitSec}с.`, hint);
      return { ok: false, error: msg, errorHint: hint };
    }

    let orderId: string | undefined;
    let positionIdx: 0 | 1 | 2 | undefined;
    let fillPrice = params.price;
    let usedLeverage = effLeverage;
    if (mode === 'live') {
      await ensureLotRules();
      if (params.exchange === 'bybit' && !getLotRule('bybit', params.market, normSymbol)) {
        await fetchBybitSingleLotRule(normSymbol, params.market, this.config.bybitEnv);
      }
      const lotInfo = getSymbolLotInfo(params.exchange, params.market, params.symbol, params.price);
      if (notionalUsdt < lotInfo.minOrderUsd * 0.999) {
        const entryFieldName = this.config.ultraScalpEnabled
          ? '«Сумма входа $» в Ультра-скальпинге'
          : '«Первый вход $»';
        const hint = `Увеличьте ${entryFieldName} от $${lotInfo.minOrderUsd.toFixed(2)} (реальный минимум показан в колонке «Мин. вход» в Топ-25).`;
        const msg = `Пропуск ${baseAsset}: реальный мин. ордер ≈ $${lotInfo.minOrderUsd.toFixed(2)} (шаг лота), а ваш вход $${notionalUsdt.toFixed(2)}.`;
        this.recordOrderError(symOpenKey, msg);
        this.logEvent('warn', `[${params.exchange.toUpperCase()}] ${msg}`, hint);
        return { ok: false, error: msg, errorHint: hint };
      }

      const apiRes = await executeLiveMarketOrder({
        exchange: params.exchange,
        market: params.market,
        symbol: params.symbol,
        side: params.side === 'LONG' ? 'BUY' : 'SELL',
        qty,
        price: params.price,
        leverage: effLeverage,
        reduceOnly: false,
        bybitEnv: this.config.bybitEnv,
        positionSide: params.side,
        skipFreshPriceFetch: params.skipFreshPriceFetch,
        minExecPrice: params.minExecPrice,
        maxExecPrice: params.maxExecPrice,
      });
      if (!apiRes.ok) {
        let errText = apiRes.error || 'Неизвестная ошибка биржи';
        let errHint = apiRes.errorHint;
        // Slippage/floor guard rejection: skip ONLY this entry cleanly, never halt the bot
        if (apiRes.errorCategory === 'slippage_guard') {
          this.logEvent('info', `[${params.exchange.toUpperCase()}] ${errText}`);
          return { ok: false, skippedCooldown: true, error: errText };
        }
        // On margin/balance errors, fetch exact available balance so user knows precisely what to change
        if (apiRes.errorCategory === 'balance' && params.exchange === 'bybit') {
          try {
            const bal = await fetchExchangeAccountBalance('bybit', params.market, this.config.bybitEnv);
            const avail = bal.availableUsdt;
            if (avail !== undefined && Number.isFinite(avail)) {
              const safeMargin = Math.max(0, Math.floor(avail * 0.9 * 100) / 100);
              errText = `Недостаточно маржи на счёте Bybit: нужно ~$${marginUsdt.toFixed(2)}, а доступно $${avail.toFixed(2)}.`;
              errHint = `Пополните счёт / переведите USDT на Единый торговый аккаунт или уменьшите «Первый вход $»${
                safeMargin >= 1 ? ` до $${safeMargin.toFixed(0)} и меньше` : ''
              } (либо увеличьте плечо).`;
            }
          } catch {
            // keep translated balance message
          }
        }
        // On single-coin min-order mismatch, skip just that coin with warning instead of halting entire bot
        if (apiRes.errorCategory === 'min_order') {
          this.recordOrderError(symOpenKey, errText);
          this.logEvent('warn', `[${params.exchange.toUpperCase()}] Пропуск ${baseAsset}: ${errText}`, errHint);
          return { ok: false, error: errText, errorHint: errHint };
        }
        // Circuit breaker: immediately pause bot and surface error banner
        this.config.running = false;
        this.circuitBreakerError = {
          message: `Аварийный стоп: открытие ${params.side} ${baseAsset} — ${errText}`,
          hint: errHint,
          symbol: params.symbol,
          time: Date.now(),
        };
        this.logEvent(
          'error',
          `[${params.exchange.toUpperCase()}] Аварийный стоп! ${params.side} ${baseAsset}: ${errText}`,
          errHint
        );
        return { ok: false, error: errText, errorHint: errHint };
      }
      this.clearOrderError(symOpenKey);
      orderId = apiRes.orderId;
      positionIdx = apiRes.positionIdxUsed;
      if (apiRes.qtyUsed) qty = apiRes.qtyUsed;
      if (apiRes.fillPrice && apiRes.fillPrice > 0) fillPrice = apiRes.fillPrice;
      if (apiRes.leverageUsed && apiRes.leverageUsed >= 1) usedLeverage = apiRes.leverageUsed;
    } else {
      this.demoBalance -= marginUsdt;
      this.clearOrderError(symOpenKey);
    }

    const effTpPct =
      params.takeProfitPctOverride !== undefined && params.takeProfitPctOverride > 0
        ? params.takeProfitPctOverride
        : this.config.takeProfitPct;
    const effSlPct =
      params.stopLossPctOverride !== undefined
        ? params.stopLossPctOverride
        : this.config.stopLossPct;

    const effTrailingTpEnabled =
      params.trailingTpEnabledOverride !== undefined
        ? params.trailingTpEnabledOverride
        : this.config.trailingTpEnabled;
    const effTrailingActivationPct =
      params.trailingActivationPctOverride !== undefined
        ? params.trailingActivationPctOverride
        : this.config.trailingActivationPct;
    const effTrailingCallbackPct =
      params.trailingCallbackPctOverride !== undefined && params.trailingCallbackPctOverride > 0
        ? params.trailingCallbackPctOverride
        : this.config.trailingCallbackPct;
    const effTrailingAutoCallback =
      params.trailingAutoCallbackOverride !== undefined
        ? params.trailingAutoCallbackOverride
        : this.config.trailingAutoCallback;
    const effTrailingConfirmSec =
      params.trailingConfirmSecOverride !== undefined
        ? params.trailingConfirmSecOverride
        : this.config.trailingConfirmSec;
    const effTrailingPartialEnabled =
      params.trailingPartialEnabledOverride !== undefined
        ? params.trailingPartialEnabledOverride
        : this.config.trailingPartialEnabled;
    const effTrailingPartialPct =
      params.trailingPartialPctOverride !== undefined
        ? params.trailingPartialPctOverride
        : this.config.trailingPartialPct;

    const shouldSyncBybitTp =
      !effTrailingTpEnabled &&
      mode === 'live' &&
      params.exchange === 'bybit' &&
      params.market === 'futures' &&
      effTpPct > 0;

    const effDcaEnabled =
      params.dcaEnabledOverride !== undefined ? params.dcaEnabledOverride : this.config.dcaEnabled;
    const effDcaStepPct =
      params.dcaStepPctOverride !== undefined && params.dcaStepPctOverride > 0
        ? params.dcaStepPctOverride
        : this.config.dcaStepPct;
    const effDirection = params.tradeDirectionOverride ?? this.config.tradeDirection;
    const hasCustomDcaSchedule =
      params.dcaCountOverride !== undefined || params.dcaOrderUsdtOverride !== undefined;
    const dcaSchedule = effDcaEnabled
      ? params.dcaScheduleOverride && params.dcaScheduleOverride.length > 0
        ? params.dcaScheduleOverride.map((v) => Math.round(Math.max(1, v) * 100) / 100)
        : hasCustomDcaSchedule
          ? Array.from(
              {
                length: Math.max(
                  0,
                  Math.min(10, Math.floor(params.dcaCountOverride ?? this.config.dcaCount))
                ),
              },
              () =>
                Math.round(
                  (params.dcaOrderUsdtOverride && params.dcaOrderUsdtOverride > 0
                    ? params.dcaOrderUsdtOverride
                    : marginUsdt) * 100
                ) / 100
            )
          : computeDcaAmounts({
              baseMarginUsdt: marginUsdt,
              dcaEnabled: effDcaEnabled,
              dcaMode: this.config.dcaMode,
              dcaCount: this.config.dcaCount,
              dcaMultiplier: this.config.dcaMultiplier,
              dcaManualAmounts: this.config.dcaManualAmounts,
            })
      : [];
    const scheduledTotalMargin =
      marginUsdt + dcaSchedule.reduce((sum, amt) => sum + amt, 0);

    const pos: OpenPosition = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      mode,
      market: params.market,
      exchange: params.exchange,
      symbol: params.symbol,
      baseAsset,
      side: params.side,
      entryPrice: fillPrice,
      currentPrice: fillPrice,
      qty,
      marginUsdt,
      leverage: usedLeverage,
      notionalUsdt: qty * fillPrice,
      takeProfitPct: effTpPct,
      levelPrice: params.levelPriceOverride,
      tradeDirection: effDirection,
      trailingTpEnabled: effTrailingTpEnabled,
      trailingActivationPct: effTrailingActivationPct,
      trailingCallbackPct: effTrailingCallbackPct,
      trailingAutoCallback: Boolean(effTrailingAutoCallback),
      trailingConfirmSec: Math.max(0, effTrailingConfirmSec || 0),
      trailingPartialEnabled: Boolean(effTrailingPartialEnabled),
      trailingPartialPct: Math.min(90, Math.max(10, effTrailingPartialPct || 50)),
      trailingPartialTaken: false,
      trailingActive: false,
      peakMovePct: 0,
      stopLossPct: effSlPct,
      dcaEnabled: effDcaEnabled && dcaSchedule.length > 0,
      dcaStepPct: effDcaStepPct,
      dcaOrderUsdt:
        dcaSchedule[0] ?? (params.dcaEnabledOverride !== undefined ? 0 : this.config.dcaOrderUsdt),
      dcaSchedule,
      dcaMaxTotalUsdt: Math.max(marginUsdt, scheduledTotalMargin),
      dcaMaxOrders: dcaSchedule.length,
      dcaCount: 0,
      lastEntryPrice: fillPrice,
      nextDcaPrice:
        effDcaEnabled && dcaSchedule.length > 0
          ? params.side === 'LONG'
            ? fillPrice * (1 - effDcaStepPct / 100)
            : fillPrice * (1 + effDcaStepPct / 100)
          : undefined,
      entries: [{ time: Date.now(), price: fillPrice, marginUsdt, qty }],
      triggerSpikePct: params.triggerSpikePct,
      triggerWindowSec: params.triggerWindowSec,
      openedAt: Date.now(),
      unrealizedPnlUsd: 0,
      unrealizedMovePct: 0,
      unrealizedRoePct: 0,
      orderId,
      positionIdx,
    };

    this.openPositions.unshift(pos);
    this.lastPositionPriceAt.set(pos.id, Date.now());
    this.syncPositionWsWatchers();
    if (shouldSyncBybitTp) {
      void this.syncAndPlaceBybitTp(pos.id, { isDcaUpdate: false });
    }
    if (mode === 'live' && params.exchange === 'bybit') {
      if (orderId) {
        void this.reconcileLiveEntryFill(pos.id, orderId);
      }
      void this.refreshLiveWalletBalance(true);
    }
    const effFee = this.getEffectiveFeePct();
    const minFeeSafeTpPct = effFee * 2 + 0.08;
    const feeWarn =
      effTpPct > 0 && effTpPct < minFeeSafeTpPct
        ? ` ⚠ TP +${effTpPct}% близок к комиссиям ≈${(effFee * 2).toFixed(2)}%`
        : '';
    const exName = params.exchange === 'bybit' ? 'Bybit' : 'Binance';
    const triggerLabel =
      params.triggerLabelOverride ??
      (params.triggerWindowSec > 0
        ? `движение ${params.triggerSpikePct >= 0 ? '+' : ''}${params.triggerSpikePct.toFixed(2)}% за ${params.triggerWindowSec}с`
        : 'ручной вход');
    this.logEvent(
      'trade',
      `${mode === 'live' ? '[LIVE]' : '[ДЕМО]'} Открыт ${params.side} ${baseAsset} на ${exName} по ${fillPrice} ($${marginUsdt}${effLeverage > 1 ? ` × ${effLeverage}x` : ''} · ${triggerLabel} · TP +${effTpPct}%${feeWarn})`
    );
    this.persistState();
    return { ok: true, position: pos };
    } finally {
      this.openInFlight.delete(symLockKey);
    }
  }

  public async syncLivePositions(options?: {
    importMissing?: boolean;
    exchangeOverride?: ExchangeId;
  }): Promise<{ imported: number; updated: number; closed: number }> {
    const result = { imported: 0, updated: 0, closed: 0 };
    if (this.liveSyncBusy) return result;
    const importMissing = options?.importMissing ?? true;
    const env = getApiEnvStatus();

    const exchangesSet = new Set<ExchangeId>();
    for (const p of this.openPositions) {
      if (p.mode === 'live' && p.market === 'futures') {
        exchangesSet.add(p.exchange);
      }
    }
    if (importMissing && this.config.market === 'futures') {
      const targetEx = options?.exchangeOverride ?? this.config.exchange;
      if (
        (targetEx === 'bybit' && env.bybitConfigured) ||
        (targetEx === 'binance' && env.binanceConfigured)
      ) {
        exchangesSet.add(targetEx);
      }
    }
    if (exchangesSet.size === 0) return result;

    this.liveSyncBusy = true;
    this.lastLiveSyncAt = Date.now();
    try {
      for (const exchange of exchangesSet) {
        const res = await fetchOpenLivePositions(
          exchange,
          'futures',
          exchange === 'bybit' ? this.config.bybitEnv : undefined
        );
        if (!res.ok || !res.positions) continue;

        const now = Date.now();
        const exPositions = res.positions;

        // 1. Reconcile matched local live positions & close vanished ones
        const candidates = this.openPositions.filter(
          (p) =>
            p.mode === 'live' &&
            p.market === 'futures' &&
            p.exchange === exchange &&
            now - p.openedAt >= LIVE_SYNC_GRACE_MS
        );
        for (const pos of candidates) {
          const liveMatch = exPositions.find(
            (lp) => lp.symbol === pos.symbol && lp.side === pos.side && lp.qty > 0
          );
          if (!liveMatch) {
            const ticker = this.latestTickers.get(this.key(pos.exchange, pos.market, pos.symbol));
            const exitPrice = ticker?.lastPrice ?? pos.currentPrice;
            const exName = pos.exchange === 'bybit' ? 'Bybit' : 'Binance';
            const closedExt = this.recordClosedPosition(
              pos,
              exitPrice,
              'external',
              `[LIVE] ${pos.side} ${pos.baseAsset} уже закрыта на бирже ${exName} — убрана из активных сделок.`
            );
            if (closedExt && pos.exchange === 'bybit' && pos.market === 'futures') {
              void this.reconcileLiveClosedTrade(closedExt.id, pos.symbol, undefined, pos.openedAt);
              void this.refreshLiveWalletBalance(true);
            }
            result.closed += 1;
            continue;
          }

          // Gently reconcile qty / entryPrice / notional if exchange reports a fill change while offline
          const qtyDiff = Math.abs(liveMatch.qty - pos.qty) / Math.max(pos.qty, 1e-12);
          const entryDiff =
            liveMatch.entryPrice && liveMatch.entryPrice > 0
              ? Math.abs(liveMatch.entryPrice - pos.entryPrice) / Math.max(pos.entryPrice, 1e-12)
              : 0;
          if (qtyDiff > 0.005 || entryDiff > 0.001) {
            pos.qty = liveMatch.qty;
            if (liveMatch.entryPrice && liveMatch.entryPrice > 0) {
              pos.entryPrice = liveMatch.entryPrice;
            }
            pos.notionalUsdt = pos.qty * pos.entryPrice;
            pos.marginUsdt =
              liveMatch.marginUsdt && liveMatch.marginUsdt > 0
                ? liveMatch.marginUsdt
                : pos.notionalUsdt / Math.max(1, pos.leverage || 1);
            if (typeof liveMatch.unrealisedPnl === 'number' && Number.isFinite(liveMatch.unrealisedPnl)) {
              const estFeesUsd = pos.notionalUsdt * (this.getEffectiveFeePct() / 100) * 2;
              pos.unrealizedPnlUsd = liveMatch.unrealisedPnl - estFeesUsd;
              pos.unrealizedRoePct = pos.marginUsdt > 0 ? (pos.unrealizedPnlUsd / pos.marginUsdt) * 100 : 0;
            }
            result.updated += 1;
          }
        }

        // 2. Auto-import active exchange positions that aren't tracked locally (e.g. after server reset/reconnect)
        if (importMissing) {
          for (const lp of exPositions) {
            if (lp.qty <= 0 || !lp.symbol) continue;
            const exists = this.openPositions.some(
              (p) =>
                p.mode === 'live' &&
                p.exchange === exchange &&
                p.symbol === lp.symbol &&
                p.side === lp.side
            );
            if (exists) continue;

            const ticker = this.latestTickers.get(this.key(exchange, 'futures', lp.symbol));
            const entryPrice =
              lp.entryPrice && lp.entryPrice > 0 ? lp.entryPrice : ticker?.lastPrice ?? 0;
            if (entryPrice <= 0) continue;

            const currentPrice = ticker?.lastPrice ?? entryPrice;
            const notionalUsdt = lp.qty * entryPrice;
            const effLeverage = 1;
            const marginUsdt =
              lp.marginUsdt && lp.marginUsdt > 0
                ? Math.round(lp.marginUsdt * 100) / 100
                : Math.round((notionalUsdt / effLeverage) * 100) / 100;
            const baseAsset = lp.symbol.replace(/USDT$/, '');
            const openedAt = lp.createdTime && lp.createdTime > 0 ? lp.createdTime : now;

            // Respect take-profit already set on Bybit if available, otherwise fall back to strategy default
            let takeProfitPct = this.config.takeProfitPct;
            if (lp.takeProfit && lp.takeProfit > 0) {
              const distPct =
                lp.side === 'LONG'
                  ? ((lp.takeProfit - entryPrice) / entryPrice) * 100
                  : ((entryPrice - lp.takeProfit) / entryPrice) * 100;
              if (distPct > 0.05 && distPct < 50) {
                takeProfitPct = Math.round(distPct * 100) / 100;
              }
            }
            let stopLossPct = this.config.stopLossPct;
            if (lp.stopLoss && lp.stopLoss > 0) {
              const slDistPct =
                lp.side === 'LONG'
                  ? ((entryPrice - lp.stopLoss) / entryPrice) * 100
                  : ((lp.stopLoss - entryPrice) / entryPrice) * 100;
              if (slDistPct > 0.05 && slDistPct < 90) {
                stopLossPct = Math.round(slDistPct * 100) / 100;
              }
            }

            // For safety, NEVER auto-enable DCA on unknown positions imported from the exchange:
            // we don't know the original base entry size or how many DCAs already filled,
            // so computing a schedule from the current total margin could fire oversized orders.
            const dcaSchedule: number[] = [];
            const dcaMaxTotalUsdt = marginUsdt;
            const nextDcaPrice = undefined;

            const movePct =
              lp.side === 'LONG'
                ? ((currentPrice - entryPrice) / entryPrice) * 100
                : ((entryPrice - currentPrice) / entryPrice) * 100;
            const grossPnlUsd = (movePct / 100) * notionalUsdt;
            const estFeesUsd = notionalUsdt * (this.config.feePct / 100) * 2;
            const unrealizedPnlUsd =
              typeof lp.unrealisedPnl === 'number' && Number.isFinite(lp.unrealisedPnl)
                ? lp.unrealisedPnl
                : grossPnlUsd - estFeesUsd;

            const importedPos: OpenPosition = {
              id: `live-sync-${exchange}-${lp.symbol}-${lp.side}-${openedAt}`,
              mode: 'live',
              market: 'futures',
              exchange,
              symbol: lp.symbol,
              baseAsset,
              side: lp.side,
              entryPrice,
              currentPrice,
              qty: lp.qty,
              marginUsdt,
              leverage: effLeverage,
              notionalUsdt,
              takeProfitPct,
              trailingTpEnabled: this.config.trailingTpEnabled,
              trailingCallbackPct: this.config.trailingCallbackPct,
              trailingActive: false,
              peakMovePct: Math.max(0, movePct),
              stopLossPct,
              dcaEnabled: false,
              dcaStepPct: 0,
              dcaOrderUsdt: 0,
              dcaSchedule,
              dcaMaxTotalUsdt,
              dcaMaxOrders: 0,
              dcaCount: 0,
              lastEntryPrice: entryPrice,
              nextDcaPrice,
              entries: [{ time: openedAt, price: entryPrice, marginUsdt, qty: lp.qty }],
              triggerSpikePct: 0,
              triggerWindowSec: 0,
              openedAt,
              unrealizedPnlUsd,
              unrealizedMovePct: movePct,
              unrealizedRoePct: marginUsdt > 0 ? (unrealizedPnlUsd / marginUsdt) * 100 : 0,
              positionIdx: lp.positionIdx,
              tradeDirection: this.config.tradeDirection,
            };

            this.openPositions.unshift(importedPos);
            const exName = exchange === 'bybit' ? 'Bybit' : 'Binance';
            this.logEvent(
              'trade',
              `[LIVE] Подтянута активная сделка с ${exName}: ${lp.side} ${baseAsset} · вход ${entryPrice} ($${marginUsdt.toFixed(2)} · TP +${takeProfitPct}% · автоусреднение выкл. для безопасности)`
            );
            result.imported += 1;
          }
        }
      }

      if (result.imported > 0 || result.updated > 0 || result.closed > 0) {
        this.syncPositionWsWatchers();
        this.persistState();
      }
    } finally {
      this.liveSyncBusy = false;
    }
    return result;
  }

  private recordClosedPosition(
    pos: OpenPosition,
    exitPrice: number,
    reason: CloseReason,
    customLog?: string
  ): ClosedTrade | null {
    const idx = this.openPositions.findIndex((p) => p.id === pos.id);
    if (idx === -1) return null;

    const priceMovePct =
      pos.side === 'LONG'
        ? ((exitPrice - pos.entryPrice) / pos.entryPrice) * 100
        : ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;

    const grossPnlUsd = (priceMovePct / 100) * pos.notionalUsdt;
    const feesUsd = pos.notionalUsdt * (this.getEffectiveFeePct() / 100) * 2;
    const netPnlUsd = grossPnlUsd - feesUsd;
    const roePct = pos.marginUsdt > 0 ? (netPnlUsd / pos.marginUsdt) * 100 : 0;

    if (pos.mode === 'demo') {
      this.demoBalance += Math.max(0, pos.marginUsdt + netPnlUsd);
    }

    this.openPositions.splice(idx, 1);
    this.dcaBreaches.delete(pos.id);
    this.dcaInFlight.delete(pos.id);
    this.lastPositionPriceAt.delete(pos.id);
    this.lastWickCheckAt.delete(pos.id);
    this.wickCheckBusy.delete(pos.id);
    this.errorCooldowns.delete(`dca:${pos.id}`);
    this.errorCooldowns.delete(`close:${pos.id}`);
    this.syncPositionWsWatchers();
    this.cooldownUntil.set(
      `${pos.exchange}:${pos.symbol}`,
      Date.now() + this.config.cooldownSec * 1000
    );

    const closed: ClosedTrade = {
      id: pos.id,
      mode: pos.mode,
      market: pos.market,
      exchange: pos.exchange,
      symbol: pos.symbol,
      baseAsset: pos.baseAsset,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice,
      qty: pos.qty,
      marginUsdt: pos.marginUsdt,
      leverage: pos.leverage,
      grossPnlUsd,
      feesUsd,
      netPnlUsd,
      priceMovePct,
      roePct,
      triggerSpikePct: pos.triggerSpikePct,
      closeReason: reason,
      openedAt: pos.openedAt,
      closedAt: Date.now(),
    };

    this.tradeHistory.unshift(closed);
    if (this.tradeHistory.length > MAX_HISTORY) this.tradeHistory.length = MAX_HISTORY;

    if (customLog) {
      this.logEvent('warn', customLog);
    } else {
      const reasonRu: Record<CloseReason, string> = {
        take_profit: 'Прибыль достигнута (TP)',
        trailing_tp: 'Трейлинг тейк-профит',
        partial_tp: 'Частичная фиксация (TP)',
        stop_loss: 'Стоп-лосс',
        manual: 'Вручную',
        timeout: 'Таймаут',
        external: 'Закрыта на бирже',
      };
      const sideRu = pos.side === 'LONG' ? 'ЛОНГ' : 'ШОРТ';
      const outcomeRu = netPnlUsd >= 0 ? 'Сделка закрыта в плюс' : 'Сделка закрыта в минус';
      const sign = netPnlUsd >= 0 ? '+' : '-';
      this.logEvent(
        'trade',
        `${pos.mode === 'live' ? '[LIVE]' : '[ДЕМО]'} ${outcomeRu}: ${pos.baseAsset} (${sideRu}) ${sign}$${Math.abs(netPnlUsd).toFixed(2)} (${priceMovePct >= 0 ? '+' : ''}${priceMovePct.toFixed(2)}%) · ${reasonRu[reason]}`
      );
    }

    this.persistState();
    return closed;
  }

  private getEffectiveFeePct(): number {
    const base = Math.max(0, this.config.feePct || 0.055);
    if (this.detectedFeePct !== null && Number.isFinite(this.detectedFeePct) && this.detectedFeePct > 0) {
      return Math.max(base, this.detectedFeePct);
    }
    return base;
  }

  private recordObservedFeeRate(feeUsd: number, notionalUsd: number) {
    if (!Number.isFinite(feeUsd) || !Number.isFinite(notionalUsd) || feeUsd <= 0 || notionalUsd <= 0) {
      return;
    }
    const ratePct = (feeUsd / notionalUsd) * 100;
    // Ignore extreme outliers (funding, dust rounding)
    if (ratePct < 0.005 || ratePct > 0.5) return;
    const rounded = Math.round(ratePct * 1000) / 1000;
    this.detectedFeePct =
      this.detectedFeePct === null
        ? rounded
        : Math.round((this.detectedFeePct * 0.6 + rounded * 0.4) * 1000) / 1000;
  }

  private async refreshLiveWalletBalance(force = false): Promise<void> {
    if (this.liveBalanceBusy) return;
    const now = Date.now();
    if (!force && now - this.liveBalanceUpdatedAt < 1800) return;
    const env = getApiEnvStatus();
    if (this.config.exchange !== 'bybit' || !env.bybitConfigured) return;
    this.liveBalanceBusy = true;
    try {
      const bal = await fetchExchangeAccountBalance('bybit', this.config.market, this.config.bybitEnv);
      if (bal.ok && typeof bal.walletUsdt === 'number' && Number.isFinite(bal.walletUsdt)) {
        this.liveWalletUsdt = bal.walletUsdt;
        if (typeof bal.availableUsdt === 'number' && Number.isFinite(bal.availableUsdt)) {
          this.liveAvailableUsdt = bal.availableUsdt;
        }
        this.liveBalanceUpdatedAt = Date.now();
      }
    } catch {
      // keep last known wallet balance
    } finally {
      this.liveBalanceBusy = false;
    }
  }

  private async reconcileLiveEntryFill(posId: string, orderId: string): Promise<void> {
    for (const waitMs of [180, 450]) {
      await new Promise((r) => setTimeout(r, waitMs));
      const pos = this.openPositions.find((p) => p.id === posId);
      if (!pos) return;
      const exec = await fetchBybitOrderExecution({
        symbol: pos.symbol,
        market: pos.market,
        orderId,
        bybitEnv: this.config.bybitEnv,
      });
      if (exec.ok && exec.avgPrice && exec.avgPrice > 0) {
        const prevEntry = pos.entryPrice;
        pos.entryPrice = exec.avgPrice;
        pos.lastEntryPrice = exec.avgPrice;
        if (exec.cumExecQty && exec.cumExecQty > 0) pos.qty = exec.cumExecQty;
        pos.notionalUsdt = exec.cumExecValue && exec.cumExecValue > 0 ? exec.cumExecValue : pos.qty * pos.entryPrice;
        if (pos.entries.length > 0) {
          pos.entries[0].price = exec.avgPrice;
          pos.entries[0].qty = pos.qty;
        }
        if (pos.dcaEnabled && pos.dcaStepPct > 0) {
          pos.nextDcaPrice =
            pos.side === 'LONG'
              ? pos.entryPrice * (1 - pos.dcaStepPct / 100)
              : pos.entryPrice * (1 + pos.dcaStepPct / 100);
        }
        if (exec.cumExecFee && exec.cumExecFee > 0 && pos.notionalUsdt > 0) {
          this.recordObservedFeeRate(exec.cumExecFee, pos.notionalUsdt);
        }
        // Recalculate live unrealized PnL immediately against exact exchange fill
        const movePct =
          pos.side === 'LONG'
            ? ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100
            : ((pos.entryPrice - pos.currentPrice) / pos.entryPrice) * 100;
        const gross = (movePct / 100) * pos.notionalUsdt;
        const estFees = pos.notionalUsdt * (this.getEffectiveFeePct() / 100) * 2;
        pos.unrealizedMovePct = movePct;
        pos.unrealizedPnlUsd = gross - estFees;
        pos.unrealizedRoePct = pos.marginUsdt > 0 ? (pos.unrealizedPnlUsd / pos.marginUsdt) * 100 : 0;

        if (prevEntry > 0 && Math.abs(exec.avgPrice - prevEntry) / prevEntry > 0.0005) {
          this.persistState();
        }
        return;
      }
    }
  }

  private async reconcileLiveClosedTrade(
    tradeId: string,
    symbol: string,
    orderId: string | undefined,
    openedAt: number
  ): Promise<void> {
    for (const waitMs of [200, 600, 1400]) {
      await new Promise((r) => setTimeout(r, waitMs));
      const tr = this.tradeHistory.find((t) => t.id === tradeId);
      if (!tr || tr.verifiedOnExchange) return;
      const res = await fetchBybitClosedPnl({
        symbol,
        orderId,
        startTimeMs: openedAt,
        bybitEnv: this.config.bybitEnv,
      });
      if (!res.ok || !res.record) continue;
      const rec = res.record;
      const prevNet = tr.netPnlUsd;
      const prevSign = prevNet >= 0;
      const realNotional = rec.qty > 0 ? rec.qty * rec.avgEntryPrice : tr.qty * rec.avgEntryPrice;
      const priceMovePct =
        tr.side === 'LONG'
          ? ((rec.avgExitPrice - rec.avgEntryPrice) / rec.avgEntryPrice) * 100
          : ((rec.avgEntryPrice - rec.avgExitPrice) / rec.avgEntryPrice) * 100;
      const grossPnlUsd = (priceMovePct / 100) * realNotional;
      const realFeesUsd =
        rec.openFee !== undefined && rec.closeFee !== undefined
          ? rec.openFee + rec.closeFee
          : Math.max(0, grossPnlUsd - rec.closedPnl);

      tr.entryPrice = rec.avgEntryPrice;
      tr.exitPrice = rec.avgExitPrice;
      if (rec.qty > 0) tr.qty = rec.qty;
      tr.priceMovePct = priceMovePct;
      tr.grossPnlUsd = grossPnlUsd;
      tr.feesUsd = realFeesUsd;
      tr.netPnlUsd = rec.closedPnl;
      tr.roePct = tr.marginUsdt > 0 ? (rec.closedPnl / tr.marginUsdt) * 100 : 0;
      tr.entryFeeUsd = rec.openFee;
      tr.exitFeeUsd = rec.closeFee;
      tr.verifiedOnExchange = true;

      if (rec.openFee && realNotional > 0) this.recordObservedFeeRate(rec.openFee, realNotional);
      if (rec.closeFee && realNotional > 0) this.recordObservedFeeRate(rec.closeFee, realNotional);

      if (Math.abs(rec.closedPnl - prevNet) >= 0.01 || (rec.closedPnl >= 0) !== prevSign) {
        const s = rec.closedPnl >= 0 ? '+' : '-';
        this.logEvent(
          'info',
          `[LIVE] Сверка с Bybit: ${tr.baseAsset} факт ${s}$${Math.abs(rec.closedPnl).toFixed(2)} (комиссия $${realFeesUsd.toFixed(3)}, вход ${rec.avgEntryPrice} → выход ${rec.avgExitPrice}).`
        );
      }
      this.persistState();
      return;
    }
  }

  private getEffectiveTpCallbackPct(pos: OpenPosition): number {
    const widen = pos.trailingPartialTaken ? 1.35 : 1;
    if (pos.trailingAutoCallback) {
      const autoBase = Math.min(2.5, Math.max(0.2, pos.peakMovePct * 0.14));
      return Math.round(Math.min(3.5, autoBase * widen) * 100) / 100;
    }
    const manualBase = Math.max(0.05, pos.trailingCallbackPct || 0.25);
    return Math.round(Math.min(20, manualBase * widen) * 100) / 100;
  }

  private async executePartialTp(posId: string, exitPrice: number): Promise<void> {
    const lockKey = `partial:${posId}`;
    if (this.closeInFlight.has(lockKey) || this.closeInFlight.has(posId)) return;
    const pos = this.openPositions.find((p) => p.id === posId);
    if (!pos || pos.trailingPartialTaken) return;

    const pct = Math.min(90, Math.max(10, pos.trailingPartialPct || 50));
    const frac = pct / 100;
    const closeMargin = pos.marginUsdt * frac;
    const remMargin = pos.marginUsdt - closeMargin;
    const closeQty = pos.qty * frac;
    const remQty = pos.qty - closeQty;
    if (closeMargin < 1 || remMargin < 1 || closeQty <= 0 || remQty <= 0) {
      pos.trailingPartialTaken = true;
      this.logEvent(
        'info',
        `Частичное закрытие ${pos.baseAsset} пропущено: остаток меньше $1 — тянем всю сделку трейлингом.`
      );
      return;
    }

    this.closeInFlight.add(lockKey);
    try {
      if (pos.mode === 'live') {
        const res = await executeLiveMarketOrder({
          exchange: pos.exchange,
          market: pos.market,
          symbol: pos.symbol,
          side: pos.side === 'LONG' ? 'SELL' : 'BUY',
          qty: closeQty,
          price: exitPrice,
          leverage: pos.leverage,
          reduceOnly: true,
          bybitEnv: this.config.bybitEnv,
          positionSide: pos.side,
          positionIdx: pos.positionIdx,
          skipFreshPriceFetch: exitPrice > 0,
        });
        if (!res.ok) {
          pos.trailingPartialTaken = true;
          this.logEvent(
            'warn',
            `[LIVE] Частичное закрытие ${pos.baseAsset} (${pct}%) не удалось: ${res.error || 'ошибка ордера'} — тянем всю сделку.`
          );
          return;
        }
      }

      const closeNotional = closeQty * pos.entryPrice;
      const priceMovePct =
        pos.side === 'LONG'
          ? ((exitPrice - pos.entryPrice) / pos.entryPrice) * 100
          : ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;
      const grossPnlUsd = (priceMovePct / 100) * closeNotional;
      const feesUsd = closeNotional * (this.getEffectiveFeePct() / 100) * 2;
      const netPnlUsd = grossPnlUsd - feesUsd;
      const roePct = closeMargin > 0 ? (netPnlUsd / closeMargin) * 100 : 0;

      if (pos.mode === 'demo') {
        this.demoBalance += Math.max(0, closeMargin + netPnlUsd);
      }

      pos.qty = remQty;
      pos.marginUsdt = remMargin;
      pos.notionalUsdt = Math.max(0, pos.notionalUsdt - closeNotional);
      pos.trailingPartialTaken = true;

      const closedPart: ClosedTrade = {
        id: `${pos.id}-p1`,
        mode: pos.mode,
        market: pos.market,
        exchange: pos.exchange,
        symbol: pos.symbol,
        baseAsset: pos.baseAsset,
        side: pos.side,
        entryPrice: pos.entryPrice,
        exitPrice,
        qty: closeQty,
        marginUsdt: closeMargin,
        leverage: pos.leverage,
        grossPnlUsd,
        feesUsd,
        netPnlUsd,
        priceMovePct,
        roePct,
        triggerSpikePct: pos.triggerSpikePct,
        closeReason: 'partial_tp',
        openedAt: pos.openedAt,
        closedAt: Date.now(),
      };
      this.tradeHistory.unshift(closedPart);
      if (this.tradeHistory.length > MAX_HISTORY) this.tradeHistory.length = MAX_HISTORY;

      const sign = netPnlUsd >= 0 ? '+' : '-';
      this.logEvent(
        'trade',
        `${pos.mode === 'live' ? '[LIVE]' : '[ДЕМО]'} Лесенка TP: закрыто ${pct}% ${pos.baseAsset} (${sign}$${Math.abs(netPnlUsd).toFixed(2)}, ${priceMovePct >= 0 ? '+' : ''}${priceMovePct.toFixed(2)}%) — остаток $${remMargin.toFixed(2)} тянем шире!`
      );
      this.persistState();
    } finally {
      this.closeInFlight.delete(lockKey);
    }
  }

  private async syncAndPlaceBybitTp(
    posId: string,
    opts?: { isDcaUpdate?: boolean }
  ): Promise<void> {
    const getPos = () => this.openPositions.find((p) => p.id === posId);
    let pos = getPos();
    if (!pos || pos.trailingTpEnabled || pos.mode !== 'live' || pos.exchange !== 'bybit' || pos.market !== 'futures' || pos.takeProfitPct <= 0) {
      return;
    }

    // 1. Reconcile real fill entryPrice / qty from Bybit so TP is based on actual execution price
    try {
      const check = await fetchOpenLivePositions('bybit', 'futures', this.config.bybitEnv);
      pos = getPos();
      if (!pos) return;
      if (check.ok && check.positions) {
        const match = check.positions.find(
          (lp) => lp.symbol === pos!.symbol && lp.side === pos!.side && lp.qty > 0
        );
        if (match) {
          if (match.entryPrice && match.entryPrice > 0) {
            const diff = Math.abs(match.entryPrice - pos.entryPrice) / Math.max(pos.entryPrice, 1e-12);
            if (diff > 0.0005) {
              pos.entryPrice = match.entryPrice;
              pos.notionalUsdt = pos.qty * pos.entryPrice;
              pos.marginUsdt =
                match.marginUsdt && match.marginUsdt > 0
                  ? match.marginUsdt
                  : pos.notionalUsdt / Math.max(1, pos.leverage || 1);
            }
          }
          if (match.qty > 0) pos.qty = match.qty;
          if (match.positionIdx !== undefined) pos.positionIdx = match.positionIdx;
        }
      }
    } catch {
      // Proceed with local entryPrice if position/list temporarily unavailable
    }

    pos = getPos();
    if (!pos || pos.trailingTpEnabled || pos.takeProfitPct <= 0) return;

    const clampedTp = clampTpBeforeLevel({
      tradeSide: pos.side,
      direction: pos.tradeDirection ?? this.config.tradeDirection,
      levelPrice: pos.levelPrice,
      entryPrice: pos.entryPrice,
      takeProfitPct: pos.takeProfitPct,
    });
    if (!(clampedTp.tpPrice > 0)) return;

    const closePassedTp = async (reasonMsg: string) => {
      const curPos = getPos();
      if (!curPos || this.closeInFlight.has(curPos.id)) return;
      this.logEvent(
        'trade',
        `[LIVE] ${reasonMsg} — мгновенно закрываем ${curPos.side} ${curPos.baseAsset} по рынку для фиксации прибыли!`
      );
      for (let attempt = 1; attempt <= 3; attempt++) {
        const latest = getPos();
        if (!latest) return;
        const closeRes = await this.closePositionInternal(latest.id, 'take_profit');
        if (closeRes.ok || closeRes.alreadyClosedOnExchange) {
          this.checkDailyLossLimit();
          return;
        }
        const errLower = String(closeRes.error || '').toLowerCase();
        if (errLower.includes('лимит') || errLower.includes('rate limit') || errLower.includes('10006') || errLower.includes('429')) {
          return;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    };

    // 2. Try placing exchange-side TP (with 1 fast retry on transient non-alreadyPassed, non-rate-limit errors)
    const isRateLimitCode = (code?: number, msg?: string) => {
      if (code === 10006 || code === 10018 || code === 429) return true;
      const m = String(msg || '').toLowerCase();
      return m.includes('rate limit') || m.includes('too many visits') || m.includes('лимит');
    };
    let tpRes = await setBybitPositionTp({
      symbol: pos.symbol,
      side: pos.side,
      tpPrice: clampedTp.tpPrice,
      bybitEnv: this.config.bybitEnv,
      positionIdx: pos.positionIdx,
    });

    if (!tpRes.ok && !tpRes.alreadyPassed && !isRateLimitCode(tpRes.retCode, tpRes.error)) {
      await new Promise((r) => setTimeout(r, 350));
      pos = getPos();
      if (!pos || pos.trailingTpEnabled) return;
      tpRes = await setBybitPositionTp({
        symbol: pos.symbol,
        side: pos.side,
        tpPrice: clampedTp.tpPrice,
        bybitEnv: this.config.bybitEnv,
        positionIdx: pos.positionIdx,
      });
    }

    if (tpRes.ok) return;

    if (tpRes.alreadyPassed) {
      await closePassedTp(
        `Цена ${pos.baseAsset} уже прошла ${opts?.isDcaUpdate ? 'новый TP' : 'TP'} (${Number(clampedTp.tpPrice.toPrecision(6))})`
      );
      return;
    }

    this.logEvent(
      'warn',
      `[LIVE] Bybit не принял ${opts?.isDcaUpdate ? 'новый ордер TP' : 'ордер TP'} для ${pos.baseAsset} (${Number(clampedTp.tpPrice.toPrecision(6))}): ${tpRes.error}. Бот отслеживает и закроет сделку по тейку автоматически.`
    );
  }

  public async closePositionInternal(
    id: string,
    reason: CloseReason,
    options?: { forceLocal?: boolean }
  ): Promise<{
    ok: boolean;
    trade?: ClosedTrade;
    error?: string;
    forcedLocal?: boolean;
    alreadyClosedOnExchange?: boolean;
  }> {
    const idx = this.openPositions.findIndex((p) => p.id === id);
    if (idx === -1) return { ok: false, error: 'Позиция не найдена.' };
    if (this.closeInFlight.has(id)) {
      return { ok: false, error: 'Позиция уже закрывается.' };
    }

    const pos = this.openPositions[idx];
    const ticker = this.latestTickers.get(this.key(pos.exchange, pos.market, pos.symbol));
    const exitPrice = ticker?.lastPrice ?? pos.currentPrice;

    if (options?.forceLocal) {
      const closed = this.recordClosedPosition(
        pos,
        exitPrice,
        pos.mode === 'live' ? 'external' : 'manual',
        `${pos.mode === 'live' ? '[LIVE]' : '[ДЕМО]'} Сделка ${pos.side} ${pos.baseAsset} принудительно снята из списка (без отправки ордера на биржу).`
      );
      return closed
        ? { ok: true, trade: closed, forcedLocal: true }
        : { ok: false, error: 'Позиция уже удалена.' };
    }

    this.closeInFlight.add(id);
    try {
      if (pos.mode === 'live') {
        const closeKey = `close:${pos.id}`;
        if (reason !== 'manual' && this.isErrorCoolingDown(closeKey)) {
          return { ok: false, error: this.getErrorCooldownMessage(closeKey) };
        }
        const closeRes = await executeLiveMarketOrder({
          exchange: pos.exchange,
          market: pos.market,
          symbol: pos.symbol,
          side: pos.side === 'LONG' ? 'SELL' : 'BUY',
          qty: pos.qty,
          price: exitPrice,
          leverage: pos.leverage,
          reduceOnly: true,
          bybitEnv: this.config.bybitEnv,
          positionSide: pos.side,
          positionIdx: pos.positionIdx,
          skipFreshPriceFetch: exitPrice > 0,
        });
        if (!closeRes.ok) {
          let alreadyClosed = isPositionAlreadyClosedError(closeRes.rawError || closeRes.error || '');
          if (!alreadyClosed && pos.market === 'futures') {
            const check = await fetchOpenLivePositions(
              pos.exchange,
              'futures',
              pos.exchange === 'bybit' ? this.config.bybitEnv : undefined
            );
            if (check.ok && check.positions) {
              alreadyClosed = !check.positions.some(
                (lp) => lp.symbol === pos.symbol && lp.side === pos.side && lp.qty > 0
              );
            }
          }
          if (alreadyClosed) {
            this.clearOrderError(closeKey);
            const exName = pos.exchange === 'bybit' ? 'Bybit' : 'Binance';
            const closed = this.recordClosedPosition(
              pos,
              exitPrice,
              'external',
              `[LIVE] ${pos.side} ${pos.baseAsset} уже закрыта на бирже ${exName} — убрана из активных сделок.`
            );
            return closed
              ? { ok: true, trade: closed, alreadyClosedOnExchange: true }
              : { ok: false, error: 'Позиция уже удалена.' };
          }
          const errText = closeRes.error || 'Неизвестная ошибка закрытия';
          const waitSec = Math.round(this.recordOrderError(closeKey, errText) / 1000);
          this.logEvent(
            'error',
            `[${pos.exchange.toUpperCase()}] Закрытие ${pos.baseAsset}: ${errText} Пауза ${waitSec}с.`,
            closeRes.errorHint
          );
          return { ok: false, error: errText };
        }
        this.clearOrderError(closeKey);
        const realExitPx = closeRes.fillPrice && closeRes.fillPrice > 0 ? closeRes.fillPrice : exitPrice;
        const closed = this.recordClosedPosition(pos, realExitPx, reason);
        if (closed && pos.exchange === 'bybit' && pos.market === 'futures') {
          void this.reconcileLiveClosedTrade(closed.id, pos.symbol, closeRes.orderId, pos.openedAt);
          void this.refreshLiveWalletBalance(true);
        }
        return closed
          ? { ok: true, trade: closed }
          : { ok: false, error: 'Позиция уже удалена.' };
      }

      const closed = this.recordClosedPosition(pos, exitPrice, reason);
      return closed
        ? { ok: true, trade: closed }
        : { ok: false, error: 'Позиция уже удалена.' };
    } finally {
      this.closeInFlight.delete(id);
    }
  }

  public async closeAllPositions(options?: {
    forceLocal?: boolean;
  }): Promise<{ closedCount: number; errors: string[] }> {
    const ids = this.openPositions.map((p) => p.id);
    let closedCount = 0;
    const errors: string[] = [];
    for (const id of ids) {
      const res = await this.closePositionInternal(
        id,
        options?.forceLocal ? 'external' : 'manual',
        options
      );
      if (res.ok) closedCount += 1;
      else if (res.error) errors.push(res.error);
    }
    if (closedCount > 0) {
      this.logEvent(
        'warn',
        options?.forceLocal
          ? `Принудительное снятие: убрано сделок из списка — ${closedCount}.`
          : `Массовое закрытие: закрыто сделок — ${closedCount}.`
      );
    }
    return { closedCount, errors };
  }

  public async manualOpenTrade(params: {
    symbol: string;
    side: PositionSide;
    exchange?: ExchangeId;
  }) {
    const exchange = params.exchange ?? this.config.exchange;
    const cleanSymbol = params.symbol.toUpperCase().endsWith('USDT')
      ? params.symbol.toUpperCase()
      : `${params.symbol.toUpperCase()}USDT`;
    let ticker = this.latestTickers.get(this.key(exchange, this.config.market, cleanSymbol));
    if (!ticker) {
      const fresh = await fetchExchangeTickers(exchange, this.config.market);
      for (const t of fresh) this.pushSample(this.config.market, t);
      ticker = this.latestTickers.get(this.key(exchange, this.config.market, cleanSymbol));
    }
    if (!ticker) {
      return { ok: false, error: `Нет живой цены для ${cleanSymbol} на ${exchange === 'bybit' ? 'Bybit' : 'Binance'}.` };
    }
    return this.openPositionInternal({
      exchange,
      market: this.config.market,
      symbol: cleanSymbol,
      side: params.side,
      price: ticker.lastPrice,
      triggerSpikePct: 0,
      triggerWindowSec: 0,
      isManual: true,
    });
  }

  public updateConfig(patch: Partial<BotConfig>): BotConfig {
    const env = getApiEnvStatus();
    const next: BotConfig = { ...this.config };
    let marketOrExChanged = false;

    if (patch.exchange === 'bybit' || patch.exchange === 'binance') {
      if (next.exchange !== patch.exchange) {
        next.exchange = patch.exchange;
        next.feePct = patch.exchange === 'bybit' ? 0.055 : 0.05;
        marketOrExChanged = true;
      }
    }

    if (patch.market === 'futures' || patch.market === 'spot') {
      if (next.market !== patch.market) {
        next.market = patch.market;
        marketOrExChanged = true;
      }
    }

    if (patch.bybitEnv === 'demo' || patch.bybitEnv === 'testnet' || patch.bybitEnv === 'mainnet') {
      next.bybitEnv = patch.bybitEnv;
    }

    if (patch.mode === 'live') {
      const ok = next.exchange === 'bybit' ? env.bybitConfigured : env.binanceConfigured;
      if (ok) {
        next.mode = 'live';
      } else {
        this.logEvent(
          'warn',
          'Для реальной торговли задайте ключи BYBIT_API_KEY и BYBIT_API_SECRET в настройках сервера.',
          'Пока ключи не заданы на сервере, бот безопасно работает в демо-режиме по живым ценам Bybit.'
        );
        next.mode = 'demo';
      }
    } else if (patch.mode === 'demo') {
      next.mode = 'demo';
    }

    if (
      patch.watchMode === 'top10' ||
      patch.watchMode === 'custom' ||
      patch.watchMode === 'top10_plus_custom'
    ) {
      next.watchMode = patch.watchMode;
    }

    if (Array.isArray(patch.customSymbols)) {
      next.customSymbols = Array.from(
        new Set(
          patch.customSymbols
            .map((s) => String(s).trim().toUpperCase().replace(/\/?USDT$/, ''))
            .filter((s) => /^[A-Z0-9]{1,12}$/.test(s))
        )
      ).slice(0, 30);
    }

    if (
      patch.directionMode === 'dip_long' ||
      patch.directionMode === 'pump_short' ||
      patch.directionMode === 'contrarian'
    ) {
      next.directionMode = patch.directionMode;
    }

    if (patch.entryMode === 'cascade_only' || patch.entryMode === 'spike') {
      next.entryMode = patch.entryMode;
    }

    if (['1m', '3m', '5m', '15m', '30m', '1h'].includes(String(patch.cascadeTf))) {
      if (patch.cascadeTf !== next.cascadeTf) {
        this.klineCache.clear();
      }
      next.cascadeTf = patch.cascadeTf as KlineInterval;
    }

    if (['1m', '3m', '5m', '15m', '30m', '1h'].includes(String(patch.singleCandleTf))) {
      if (patch.singleCandleTf !== next.singleCandleTf) {
        this.klineCache.clear();
      }
      next.singleCandleTf = patch.singleCandleTf as KlineInterval;
    }

    if (patch.singleCandleStyle === 'quality' || patch.singleCandleStyle === 'active') {
      const styleChanged = patch.singleCandleStyle !== next.singleCandleStyle;
      next.singleCandleStyle = patch.singleCandleStyle;
      if (styleChanged && patch.singleCandleMinQuality === undefined) {
        next.singleCandleMinQuality = SINGLE_STYLE_PRESETS[patch.singleCandleStyle].defaultMinQuality;
      }
    }

    if (
      patch.cascadeSensitivity === 'fine' ||
      patch.cascadeSensitivity === 'normal' ||
      patch.cascadeSensitivity === 'major'
    ) {
      next.cascadeSensitivity = patch.cascadeSensitivity;
    }

    if ([10, 30, 60, 180, 300].includes(Number(patch.spikeWindowSec))) {
      next.spikeWindowSec = Number(patch.spikeWindowSec) as BotConfig['spikeWindowSec'];
    }

    if (
      patch.rankMode === 'hyper_volatile' ||
      patch.rankMode === 'active_volatile' ||
      patch.rankMode === 'volatility' ||
      patch.rankMode === 'change24h' ||
      patch.rankMode === 'volume'
    ) {
      next.rankMode = patch.rankMode;
    }

    const clamp = (val: unknown, min: number, max: number, fallback: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };

    if (patch.minVolume24hUsd !== undefined)
      next.minVolume24hUsd = clamp(patch.minVolume24hUsd, 0, 10_000_000_000, next.minVolume24hUsd);
    if (patch.maxVolume24hUsd !== undefined)
      next.maxVolume24hUsd = clamp(
        patch.maxVolume24hUsd,
        250_000,
        100_000_000_000,
        next.maxVolume24hUsd
      );
    if (next.maxVolume24hUsd < next.minVolume24hUsd) {
      next.maxVolume24hUsd = next.minVolume24hUsd;
    }
    if (patch.volatilityThresholdPct !== undefined) {
      next.volatilityThresholdPct =
        Math.round(clamp(patch.volatilityThresholdPct, 0.3, 15, next.volatilityThresholdPct ?? 1.5) * 100) /
        100;
    }
    if (patch.topLimit !== undefined)
      next.topLimit = Math.round(clamp(patch.topLimit, 5, 30, next.topLimit));
    if (patch.cascadeMaxLevels !== undefined)
      next.cascadeMaxLevels = Math.round(clamp(patch.cascadeMaxLevels, 1, 6, next.cascadeMaxLevels));
    if (patch.cascadeReversalPct !== undefined)
      next.cascadeReversalPct =
        Math.round(clamp(patch.cascadeReversalPct, 0, 30, next.cascadeReversalPct) * 100) / 100;
    if (patch.spikeThresholdPct !== undefined)
      next.spikeThresholdPct = clamp(patch.spikeThresholdPct, 0.05, 50, next.spikeThresholdPct);
    if (patch.singleCandleMinBreakPct !== undefined)
      next.singleCandleMinBreakPct =
        Math.round(clamp(patch.singleCandleMinBreakPct, 1.0, 50, next.singleCandleMinBreakPct) * 100) / 100;
    if (patch.singleCandleTpBufferPct !== undefined)
      next.singleCandleTpBufferPct =
        Math.round(clamp(patch.singleCandleTpBufferPct, 0.02, 5, next.singleCandleTpBufferPct) * 100) / 100;
    if (patch.singleCandleMinQuality !== undefined)
      next.singleCandleMinQuality = Math.round(
        clamp(patch.singleCandleMinQuality, 0, 95, next.singleCandleMinQuality)
      );
    if (patch.entryPullbackPct !== undefined)
      next.entryPullbackPct =
        Math.round(clamp(patch.entryPullbackPct, 0, 10, next.entryPullbackPct) * 100) / 100;
    if (patch.entryPullbackMinMovePct !== undefined)
      next.entryPullbackMinMovePct =
        Math.round(clamp(patch.entryPullbackMinMovePct, 0, 30, next.entryPullbackMinMovePct) * 100) / 100;
    if (patch.entryAutoPullback !== undefined)
      next.entryAutoPullback = Boolean(patch.entryAutoPullback);
    if (patch.entrySoftCancelEnabled !== undefined)
      next.entrySoftCancelEnabled = Boolean(patch.entrySoftCancelEnabled);
    if (patch.takeProfitPct !== undefined)
      next.takeProfitPct = clamp(patch.takeProfitPct, 0.05, 100, next.takeProfitPct);
    if (patch.trailingTpEnabled !== undefined)
      next.trailingTpEnabled = Boolean(patch.trailingTpEnabled);
    if (patch.trailingActivationPct !== undefined)
      next.trailingActivationPct =
        Math.round(clamp(patch.trailingActivationPct, 0, 50, next.trailingActivationPct) * 100) / 100;
    if (patch.trailingCallbackPct !== undefined)
      next.trailingCallbackPct =
        Math.round(clamp(patch.trailingCallbackPct, 0.05, 20, next.trailingCallbackPct) * 100) / 100;
    if (patch.trailingAutoCallback !== undefined)
      next.trailingAutoCallback = Boolean(patch.trailingAutoCallback);
    if (patch.trailingConfirmSec !== undefined)
      next.trailingConfirmSec =
        Math.round(clamp(patch.trailingConfirmSec, 0, 10, next.trailingConfirmSec) * 10) / 10;
    if (patch.trailingPartialEnabled !== undefined)
      next.trailingPartialEnabled = Boolean(patch.trailingPartialEnabled);
    if (patch.trailingPartialPct !== undefined)
      next.trailingPartialPct = Math.round(clamp(patch.trailingPartialPct, 10, 90, next.trailingPartialPct));
    if (patch.stopLossPct !== undefined)
      next.stopLossPct = clamp(patch.stopLossPct, 0, 100, next.stopLossPct);
    if (patch.dailyLossLimitUsd !== undefined)
      next.dailyLossLimitUsd = clamp(patch.dailyLossLimitUsd, 0, 100000, next.dailyLossLimitUsd);
    if (patch.dcaEnabled !== undefined) next.dcaEnabled = Boolean(patch.dcaEnabled);
    if (patch.dcaStepPct !== undefined)
      next.dcaStepPct = clamp(patch.dcaStepPct, 0.1, 50, next.dcaStepPct);
    if (patch.dcaOrderUsdt !== undefined)
      next.dcaOrderUsdt = clamp(patch.dcaOrderUsdt, 0.1, 100000, next.dcaOrderUsdt);
    if (patch.dcaMaxTotalUsdt !== undefined)
      next.dcaMaxTotalUsdt = clamp(patch.dcaMaxTotalUsdt, 0.1, 500000, next.dcaMaxTotalUsdt);
    if (patch.dcaMaxOrders !== undefined)
      next.dcaMaxOrders = Math.floor(clamp(patch.dcaMaxOrders, 0, 20, next.dcaMaxOrders));
    if (next.dcaMaxTotalUsdt < next.marginUsdt) {
      next.dcaMaxTotalUsdt = next.marginUsdt;
    }
    if (patch.maxHoldSec !== undefined)
      next.maxHoldSec = Math.floor(clamp(patch.maxHoldSec, 0, 86400, next.maxHoldSec));
    if (patch.marginUsdt !== undefined)
      next.marginUsdt = clamp(patch.marginUsdt, 0.1, 100000, next.marginUsdt);
    if (patch.leverage !== undefined) {
      next.leverage = 1;
    }
    if (patch.maxOpenPositions !== undefined)
      next.maxOpenPositions = Math.floor(clamp(patch.maxOpenPositions, 1, 10, next.maxOpenPositions));
    if (patch.cooldownSec !== undefined)
      next.cooldownSec = Math.floor(clamp(patch.cooldownSec, 5, 3600, next.cooldownSec));
    if (patch.feePct !== undefined) next.feePct = clamp(patch.feePct, 0, 1, next.feePct);

    if (patch.wavePreset === 'large' || patch.wavePreset === 'normal' || patch.wavePreset === 'frequent') {
      next.wavePreset = patch.wavePreset;
    }
    const validWaveTfs: KlineInterval[] = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'];
    const waveTfChanged =
      patch.waveTimeframe !== undefined &&
      validWaveTfs.includes(patch.waveTimeframe) &&
      patch.waveTimeframe !== this.config.waveTimeframe;
    if (patch.waveTimeframe !== undefined && validWaveTfs.includes(patch.waveTimeframe)) {
      next.waveTimeframe = patch.waveTimeframe;
    }
    if (patch.customWaveMinPct !== undefined) {
      next.customWaveMinPct = Math.round(clamp(patch.customWaveMinPct, 0, 20, next.customWaveMinPct) * 100) / 100;
    }
    if (patch.entryOffsetPct !== undefined) {
      next.entryOffsetPct = Math.round(clamp(patch.entryOffsetPct, 0.2, 10, next.entryOffsetPct) * 100) / 100;
      next.spikeThresholdPct = next.entryOffsetPct;
      next.singleCandleMinBreakPct = next.entryOffsetPct;
    }
    if (patch.tradeDirection === 'rebound' || patch.tradeDirection === 'breakout') {
      next.tradeDirection = patch.tradeDirection;
    }
    if (
      patch.rulerMode === 'level_to_extreme' ||
      patch.rulerMode === 'level_to_close' ||
      patch.rulerMode === 'full_candle'
    ) {
      next.rulerMode = patch.rulerMode;
    }
    if (patch.dcaMode === 'auto' || patch.dcaMode === 'manual') {
      next.dcaMode = patch.dcaMode;
    }
    if (patch.dcaCount !== undefined) {
      next.dcaCount = Math.floor(clamp(patch.dcaCount, 0, 10, next.dcaCount));
      next.dcaMaxOrders = next.dcaCount;
    }
    if (patch.dcaMultiplier !== undefined) {
      next.dcaMultiplier = Math.round(clamp(patch.dcaMultiplier, 1, 5, next.dcaMultiplier) * 100) / 100;
    }
    if (Array.isArray(patch.dcaManualAmounts)) {
      next.dcaManualAmounts = patch.dcaManualAmounts
        .slice(0, 10)
        .map((v) => Math.round(clamp(v, 1, 100000, next.marginUsdt) * 100) / 100);
    }
    if (patch.enterIntrabar !== undefined) next.enterIntrabar = Boolean(patch.enterIntrabar);
    if (patch.showFutureCards !== undefined) next.showFutureCards = Boolean(patch.showFutureCards);
    if (patch.showLevels !== undefined) next.showLevels = Boolean(patch.showLevels);
    if (patch.showWaves !== undefined) next.showWaves = Boolean(patch.showWaves);
    if (patch.showBrokenLevels !== undefined) next.showBrokenLevels = Boolean(patch.showBrokenLevels);
    if (patch.memoryEnabled !== undefined) next.memoryEnabled = Boolean(patch.memoryEnabled);
    if (patch.showAutoRuler !== undefined) next.showAutoRuler = Boolean(patch.showAutoRuler);

    // Standalone Ultra-Fast Scalping settings validation
    const ultraToggled =
      patch.ultraScalpEnabled !== undefined &&
      Boolean(patch.ultraScalpEnabled) !== this.config.ultraScalpEnabled;
    if (patch.ultraScalpEnabled !== undefined) {
      next.ultraScalpEnabled = Boolean(patch.ultraScalpEnabled);
      if (next.ultraScalpEnabled && (!next.ultraScalpMarginUsdt || next.ultraScalpMarginUsdt <= 0)) {
        next.ultraScalpMarginUsdt = 10;
      }
    }
    if (patch.ultraScalpTriggerPct !== undefined) {
      next.ultraScalpTriggerPct =
        Math.round(clamp(patch.ultraScalpTriggerPct, 0.2, 25, next.ultraScalpTriggerPct) * 100) / 100;
    }
    if (
      patch.ultraScalpWindowSec === 10 ||
      patch.ultraScalpWindowSec === 30 ||
      patch.ultraScalpWindowSec === 60 ||
      patch.ultraScalpWindowSec === 180 ||
      patch.ultraScalpWindowSec === 300
    ) {
      next.ultraScalpWindowSec = patch.ultraScalpWindowSec;
    }
    if (patch.ultraScalpDirection === 'rebound' || patch.ultraScalpDirection === 'breakout') {
      next.ultraScalpDirection = patch.ultraScalpDirection;
    }
    if (patch.ultraScalpTpPct !== undefined) {
      next.ultraScalpTpPct =
        Math.round(clamp(patch.ultraScalpTpPct, 0.1, 20, next.ultraScalpTpPct) * 100) / 100;
    }
    if (patch.ultraScalpTrailingTpEnabled !== undefined) {
      next.ultraScalpTrailingTpEnabled = Boolean(patch.ultraScalpTrailingTpEnabled);
    }
    if (patch.ultraScalpTrailingActivationPct !== undefined) {
      next.ultraScalpTrailingActivationPct =
        Math.round(
          clamp(patch.ultraScalpTrailingActivationPct, 0, 50, next.ultraScalpTrailingActivationPct) * 100
        ) / 100;
    }
    if (patch.ultraScalpTrailingCallbackPct !== undefined) {
      next.ultraScalpTrailingCallbackPct =
        Math.round(
          clamp(patch.ultraScalpTrailingCallbackPct, 0.05, 20, next.ultraScalpTrailingCallbackPct) * 100
        ) / 100;
    }
    if (patch.ultraScalpTrailingAutoCallback !== undefined) {
      next.ultraScalpTrailingAutoCallback = Boolean(patch.ultraScalpTrailingAutoCallback);
    }
    if (patch.ultraScalpTrailingConfirmSec !== undefined) {
      next.ultraScalpTrailingConfirmSec =
        Math.round(
          clamp(patch.ultraScalpTrailingConfirmSec, 0, 10, next.ultraScalpTrailingConfirmSec) * 10
        ) / 10;
    }
    if (patch.ultraScalpTrailingPartialEnabled !== undefined) {
      next.ultraScalpTrailingPartialEnabled = Boolean(patch.ultraScalpTrailingPartialEnabled);
    }
    if (patch.ultraScalpTrailingPartialPct !== undefined) {
      next.ultraScalpTrailingPartialPct = Math.round(
        clamp(patch.ultraScalpTrailingPartialPct, 10, 90, next.ultraScalpTrailingPartialPct)
      );
    }
    if (patch.ultraScalpSlPct !== undefined) {
      next.ultraScalpSlPct =
        Math.round(clamp(patch.ultraScalpSlPct, 0, 50, next.ultraScalpSlPct) * 100) / 100;
    }
    if (patch.ultraScalpMarginUsdt !== undefined) {
      next.ultraScalpMarginUsdt =
        next.ultraScalpMarginUsdt >= 0 && Number(patch.ultraScalpMarginUsdt) === 0
          ? 0
          : Math.round(clamp(patch.ultraScalpMarginUsdt, 0, 100000, next.ultraScalpMarginUsdt) * 100) / 100;
    }
    if (patch.ultraScalpCooldownSec !== undefined) {
      next.ultraScalpCooldownSec = Math.floor(clamp(patch.ultraScalpCooldownSec, 5, 600, next.ultraScalpCooldownSec));
    }
    if (patch.ultraScalpEntryTrailingEnabled !== undefined) {
      next.ultraScalpEntryTrailingEnabled = Boolean(patch.ultraScalpEntryTrailingEnabled);
      if (next.ultraScalpEntryTrailingEnabled && next.ultraScalpPullbackPct <= 0) {
        next.ultraScalpPullbackPct = 0.5;
      }
    }
    if (patch.ultraScalpPullbackPct !== undefined) {
      next.ultraScalpPullbackPct =
        Math.round(clamp(patch.ultraScalpPullbackPct, 0, 5, next.ultraScalpPullbackPct) * 100) / 100;
    }
    if (patch.ultraScalpPullbackMinMovePct !== undefined) {
      next.ultraScalpPullbackMinMovePct =
        Math.round(
          clamp(patch.ultraScalpPullbackMinMovePct, 0, 30, next.ultraScalpPullbackMinMovePct) * 100
        ) / 100;
    }
    if (patch.ultraScalpEntryAutoPullback !== undefined) {
      next.ultraScalpEntryAutoPullback = Boolean(patch.ultraScalpEntryAutoPullback);
    }
    if (patch.ultraScalpEntrySoftCancelEnabled !== undefined) {
      next.ultraScalpEntrySoftCancelEnabled = Boolean(patch.ultraScalpEntrySoftCancelEnabled);
    }
    const prevAutoVol = Boolean(this.config.ultraScalpAutoVolatilityEnabled);
    const prevVolWindow = this.normalizeVolWindow(this.config.ultraScalpVolWindowMin);
    if (patch.ultraScalpAutoVolatilityEnabled !== undefined) {
      next.ultraScalpAutoVolatilityEnabled = Boolean(patch.ultraScalpAutoVolatilityEnabled);
    }
    if (patch.ultraScalpVolWindowMin !== undefined) {
      next.ultraScalpVolWindowMin = this.normalizeVolWindow(patch.ultraScalpVolWindowMin);
    }
    const volAnalyzerChanged =
      prevAutoVol !== Boolean(next.ultraScalpAutoVolatilityEnabled) ||
      prevVolWindow !== this.normalizeVolWindow(next.ultraScalpVolWindowMin);
    if (patch.ultraScalpUseDca !== undefined) {
      next.ultraScalpUseDca = Boolean(patch.ultraScalpUseDca);
    }
    if (patch.ultraScalpDcaStepPct !== undefined) {
      next.ultraScalpDcaStepPct =
        Math.round(clamp(patch.ultraScalpDcaStepPct, 0.2, 25, next.ultraScalpDcaStepPct) * 100) / 100;
    }
    if (patch.ultraScalpDcaCount !== undefined) {
      next.ultraScalpDcaCount = Math.floor(clamp(patch.ultraScalpDcaCount, 1, 10, next.ultraScalpDcaCount));
    }
    if (patch.ultraScalpDcaOrderUsdt !== undefined) {
      next.ultraScalpDcaOrderUsdt =
        Number(patch.ultraScalpDcaOrderUsdt) === 0
          ? 0
          : Math.round(clamp(patch.ultraScalpDcaOrderUsdt, 0, 100000, next.ultraScalpDcaOrderUsdt) * 100) / 100;
    }
    if (Array.isArray(patch.ultraScalpDcaManualAmounts)) {
      const baseFallback =
        next.ultraScalpDcaOrderUsdt > 0
          ? next.ultraScalpDcaOrderUsdt
          : next.ultraScalpMarginUsdt > 0
          ? next.ultraScalpMarginUsdt
          : 10;
      next.ultraScalpDcaManualAmounts = patch.ultraScalpDcaManualAmounts
        .slice(0, 10)
        .map((v) => {
          const n = Number(v);
          return Number.isFinite(n) && n > 0
            ? Math.round(clamp(n, 1, 100000, baseFallback) * 100) / 100
            : 0;
        });
    }

    // Keep legacy DCA total synced with the active auto/manual schedule
    const schedule = computeDcaAmounts({
      baseMarginUsdt: next.marginUsdt,
      dcaEnabled: next.dcaEnabled,
      dcaMode: next.dcaMode,
      dcaCount: next.dcaCount,
      dcaMultiplier: next.dcaMultiplier,
      dcaManualAmounts: next.dcaManualAmounts,
    });
    next.dcaOrderUsdt = schedule[0] ?? next.marginUsdt;
    next.dcaMaxOrders = schedule.length;
    next.dcaMaxTotalUsdt = Math.round((next.marginUsdt + schedule.reduce((a, b) => a + b, 0)) * 100) / 100;

    const strategyChanged =
      patch.wavePreset !== undefined ||
      waveTfChanged ||
      patch.customWaveMinPct !== undefined ||
      patch.entryOffsetPct !== undefined ||
      patch.takeProfitPct !== undefined ||
      patch.trailingTpEnabled !== undefined ||
      patch.trailingActivationPct !== undefined ||
      patch.trailingCallbackPct !== undefined ||
      patch.tradeDirection !== undefined ||
      patch.rulerMode !== undefined ||
      patch.dcaEnabled !== undefined ||
      patch.dcaMode !== undefined ||
      patch.dcaStepPct !== undefined ||
      patch.dcaCount !== undefined ||
      patch.dcaMultiplier !== undefined ||
      patch.dcaManualAmounts !== undefined;

    this.config = next;

    if (strategyChanged && Date.now() - this.lastStrategyLogAt > 900) {
      this.lastStrategyLogAt = Date.now();
      const effWave = getEffectiveWaveMinPct(next.wavePreset, next.customWaveMinPct);
      const dcaLabel = next.dcaEnabled && next.dcaCount > 0
        ? `усредн. ${next.dcaCount}× через ${next.dcaStepPct}%${next.dcaMode === 'auto' ? ` (×${next.dcaMultiplier})` : ' (вручную)'}`
        : 'без усреднений';
      this.logEvent(
        'info',
        `Стратегия обновлена: ТФ ${next.waveTimeframe}, волна ≥${effWave}%, отступ ${next.entryOffsetPct}%, TP ${next.takeProfitPct}%, ${dcaLabel}`
      );
    }

    if (ultraToggled) {
      this.pendingBreakouts.clear();
      this.logEvent(
        'info',
        next.ultraScalpEnabled
          ? `Включён отдельный режим «Ультра-быстрый скальпинг»: порог ≥${next.ultraScalpTriggerPct}% от хая/лоя 3 пред. 1м-свечей (мгновенно по тику), TP +${next.ultraScalpTpPct}% (${next.ultraScalpDirection === 'rebound' ? 'откат' : 'по ходу'}). Торговля по волнам и уровням отключена.`
          : 'Режим «Ультра-быстрый скальпинг» выключен. Бот вернулся к торговле по волнам и уровням.'
      );
    }

    if (waveTfChanged && !marketOrExChanged) {
      this.pendingBreakouts.clear();
      this.top10UpdatedAt = 0;
      void this.scanWaveBreakouts();
      void this.refreshVolatileTop10();
    }

    if (
      marketOrExChanged ||
      patch.mode !== undefined ||
      patch.marginUsdt !== undefined ||
      patch.ultraScalpMarginUsdt !== undefined ||
      patch.ultraScalpDcaOrderUsdt !== undefined ||
      patch.ultraScalpDcaManualAmounts !== undefined ||
      patch.leverage !== undefined ||
      patch.dcaOrderUsdt !== undefined ||
      patch.dcaMaxTotalUsdt !== undefined
    ) {
      this.clearAllErrorCooldowns();
    }

    if (marketOrExChanged) {
      this.top10Symbols = [];
      this.volatileTop10 = [];
      this.top10UpdatedAt = 0;
      this.lastFlowUpdatedAt = 0;
      this.klineCache.clear();
      this.pendingBreakouts.clear();
      void this.tick();
    } else if (
      patch.rankMode !== undefined ||
      patch.topLimit !== undefined ||
      patch.minVolume24hUsd !== undefined ||
      patch.maxVolume24hUsd !== undefined
    ) {
      const currentTickers: TickerEntry[] = [];
      for (const [k, v] of this.latestTickers.entries()) {
        if (k.startsWith(`${this.config.exchange}:${this.config.market}:`)) {
          currentTickers.push(v);
        }
      }
      if (currentTickers.length) {
        this.top10Symbols = this.selectTop10Symbols(currentTickers);
        this.hyperTop10Symbols = this.selectHyperTop10Symbols(currentTickers);
        this.lastFlowUpdatedAt = 0;
        void this.refreshVolatileTop10(currentTickers);
      }
    }
    this.persistState();
    if (volAnalyzerChanged) {
      if (!next.ultraScalpAutoVolatilityEnabled) {
        this.volatilityAnalysis = null;
        this.dismissedVolSignature = null;
      } else {
        this.dismissedVolSignature = null;
        const analysis = this.analyzeUltraScalpVolatility(true);
        if (analysis.candlesCount === 0) {
          void this.refreshVolatileTop10();
        }
      }
    }
    if (
      (patch.mode === 'live' && next.mode === 'live') ||
      patch.bybitEnv !== undefined
    ) {
      void this.syncLivePositions({ importMissing: true });
    }
    return next;
  }

  private calcVolatilityMetrics(t: TickerEntry) {
    const volatility24hPct =
      t.low24h > 0 && t.high24h >= t.low24h
        ? ((t.high24h - t.low24h) / t.low24h) * 100
        : Math.abs(t.priceChange24hPct);
    const volWeight = Math.max(1, Math.log10(Math.max(10, t.volume24hUsd)) - 5);
    const activityScore = volatility24hPct * volWeight;
    return { volatility24hPct, activityScore };
  }

  private calcHyperScore(
    exchange: ExchangeId,
    market: MarketType,
    t: TickerEntry
  ): { volatility24hPct: number; activityScore: number; hyperScore: number } {
    const { volatility24hPct, activityScore } = this.calcVolatilityMetrics(t);
    const volWeight = Math.max(1, Math.log10(Math.max(10, t.volume24hUsd)) - 5);
    const { spikePct } = this.getSpikePct(exchange, market, t.symbol, 60);
    const liveBoost = 1 + Math.min(1.5, Math.abs(spikePct) * 0.35);
    // Emphasizes extreme 24h range + healthy real volume + live 60s movement right now
    const hyperScore = volatility24hPct * (1 + Math.min(2.4, volWeight * 0.55)) * liveBoost;
    return { volatility24hPct, activityScore, hyperScore };
  }

  private selectHyperTop10Symbols(tickers: TickerEntry[]): string[] {
    const { exchange, market } = this.config;
    const minVol = Math.max(1_000_000, this.config.minVolume24hUsd);
    const maxVol = this.config.maxVolume24hUsd;
    let pool = tickers.filter(
      (r) =>
        !STABLE_BASES.has(r.baseAsset) &&
        r.volume24hUsd >= minVol &&
        r.volume24hUsd <= maxVol &&
        r.lastPrice > 0
    );
    // Fallback if user set a very high minVolume filter that leaves < 10 coins
    if (pool.length < 10) {
      pool = tickers.filter(
        (r) =>
          !STABLE_BASES.has(r.baseAsset) &&
          r.volume24hUsd >= 500_000 &&
          r.lastPrice > 0
      );
    }

    const scored = pool.map((t) => ({
      symbol: t.symbol,
      ...this.calcHyperScore(exchange, market, t),
    }));
    scored.sort((a, b) => b.hyperScore - a.hyperScore);

    this.hyperTop10Scores.clear();
    const top10 = scored.slice(0, 10);
    for (const row of top10) {
      this.hyperTop10Scores.set(row.symbol, row.hyperScore);
    }
    return top10.map((r) => r.symbol);
  }

  private selectTop10Symbols(tickers: TickerEntry[]): string[] {
    const { exchange, market } = this.config;
    const minVol = this.config.minVolume24hUsd;
    const maxVol = this.config.maxVolume24hUsd;
    const pool = tickers.filter(
      (r) =>
        !STABLE_BASES.has(r.baseAsset) &&
        r.volume24hUsd >= minVol &&
        r.volume24hUsd <= maxVol
    );

    const rankMode = this.config.rankMode;
    pool.sort((a, b) => {
      if (rankMode === 'hyper_volatile') {
        return (
          this.calcHyperScore(exchange, market, b).hyperScore -
          this.calcHyperScore(exchange, market, a).hyperScore
        );
      }
      const ma = this.calcVolatilityMetrics(a);
      const mb = this.calcVolatilityMetrics(b);
      if (rankMode === 'volatility') return mb.volatility24hPct - ma.volatility24hPct;
      if (rankMode === 'change24h') return Math.abs(b.priceChange24hPct) - Math.abs(a.priceChange24hPct);
      if (rankMode === 'volume') return b.volume24hUsd - a.volume24hUsd;
      return mb.activityScore - ma.activityScore;
    });

    return pool.slice(0, Math.min(30, Math.max(5, this.config.topLimit || 30))).map((r) => r.symbol);
  }

  public startBot(): BotConfig {
    const env = getApiEnvStatus();
    if (this.config.mode === 'live') {
      const ok = this.config.exchange === 'bybit' ? env.bybitConfigured : env.binanceConfigured;
      if (!ok) {
        this.config.mode = 'demo';
        this.logEvent('warn', 'Ключи API не заданы — запуск в демо-режиме по живым ценам.');
      }
    }
    this.circuitBreakerError = null;
    this.config.running = true;
    this.dailyLossTriggeredDate = null;
    this.clearAllErrorCooldowns();
    const effWave = getEffectiveWaveMinPct(this.config.wavePreset, this.config.customWaveMinPct);
    const dcaInfo =
      this.config.dcaEnabled && this.config.dcaCount > 0
        ? ` · усредн. ${this.config.dcaCount}× (${this.config.dcaStepPct}%)`
        : '';
    this.logEvent(
      'info',
      `Бот запущен (${this.config.mode === 'live' ? 'Bybit Live' : 'Демо-счёт'}) · волна ≥${effWave}%, отступ ${this.config.entryOffsetPct}%, TP +${this.config.takeProfitPct}%${dcaInfo} · $${this.config.marginUsdt} × ${this.config.leverage}x`
    );
    this.syncPositionWsWatchers();
    this.lastWaveScanAt = 0;
    this.persistState();
    void this.scanWaveBreakouts();
    if (this.config.mode === 'live') {
      void this.syncLivePositions({ importMissing: true });
    }
    return this.config;
  }

  public resetCircuitBreaker() {
    this.circuitBreakerError = null;
    this.clearAllErrorCooldowns();
    this.logEvent('info', 'Аварийная остановка сброшена. Бот готов к повторному запуску.');
    this.persistState();
  }

  public stopBot(): BotConfig {
    this.config.running = false;
    this.pendingBreakouts.clear();
    this.syncPositionWsWatchers();
    this.logEvent('info', 'Бот остановлен. Открытые сделки продолжают отслеживаться.');
    this.persistState();
    return this.config;
  }

  public resetDemo(startBalance?: number) {
    const bal =
      Number.isFinite(Number(startBalance)) && Number(startBalance) >= 10
        ? Math.min(1_000_000, Number(startBalance))
        : 10000;
    this.demoStartBalance = bal;
    this.demoBalance = bal;
    for (const p of this.openPositions) {
      if (p.mode === 'demo') {
        this.dcaBreaches.delete(p.id);
        this.dcaInFlight.delete(p.id);
        this.closeInFlight.delete(p.id);
        this.lastPositionPriceAt.delete(p.id);
        this.lastWickCheckAt.delete(p.id);
        this.wickCheckBusy.delete(p.id);
        this.errorCooldowns.delete(`dca:${p.id}`);
        this.errorCooldowns.delete(`close:${p.id}`);
      }
    }
    this.openPositions = this.openPositions.filter((p) => p.mode !== 'demo');
    this.tradeHistory = this.tradeHistory.filter((t) => t.mode !== 'demo');
    this.syncPositionWsWatchers();
    this.cooldownUntil.clear();
    this.dailyLossTriggeredDate = null;
    this.logEvent('info', `Демо-счёт сброшен на $${bal.toFixed(2)}.`);
    this.persistState();
  }

  public getScreener(windowSecOverride?: number): {
    exchange: ExchangeId;
    market: MarketType;
    windowSec: number;
    updatedAt: number;
    flowUpdatedAt: number;
    error: string | null;
    coins: ScreenerCoin[];
  } {
    const { exchange, market } = this.config;
    const windowSec = [10, 30, 60, 180, 300].includes(Number(windowSecOverride))
      ? Number(windowSecOverride)
      : this.config.spikeWindowSec;

    const customSet = new Set(
      this.config.customSymbols.map((s) => (s.endsWith('USDT') ? s : `${s}USDT`))
    );
    const topSet = new Set(this.top10Symbols);
    const hyperRankMap = new Map<string, number>();
    this.hyperTop10Symbols.forEach((sym, idx) => hyperRankMap.set(sym, idx + 1));
    // Always pull the automatic exchange-wide Hyper-Volatile Top-10 into the screener
    const allSymbols = Array.from(
      new Set([...this.hyperTop10Symbols, ...this.top10Symbols, ...customSet])
    );
    const now = Date.now();

    const coins: ScreenerCoin[] = [];
    for (const symbol of allSymbols) {
      const t = this.latestTickers.get(this.key(exchange, market, symbol));
      if (!t) continue;
      const isHyperTop10 = hyperRankMap.has(symbol);
      if (
        !isHyperTop10 &&
        (t.volume24hUsd < this.config.minVolume24hUsd ||
          t.volume24hUsd > this.config.maxVolume24hUsd)
      ) {
        continue;
      }
      const flow = this.tradeFlows.get(this.key(exchange, market, symbol));
      const { spikePct, samples } = this.getSpikePct(exchange, market, symbol, windowSec);
      const mid = (t.bidPrice + t.askPrice) / 2;
      const spreadPct = mid > 0 ? Math.max(0, ((t.askPrice - t.bidPrice) / mid) * 100) : 0;
      const cd = Math.max((this.cooldownUntil.get(`${exchange}:${symbol}`) ?? 0) - now, 0);

      const { volatility24hPct, activityScore, hyperScore } = this.calcHyperScore(
        exchange,
        market,
        t
      );
      const lotInfo = getSymbolLotInfo(exchange, market, symbol, t.lastPrice);
      const effLev = market === 'futures' ? this.config.leverage : 1;
      const botNotionalUsd = this.config.marginUsdt * effLev;
      coins.push({
        symbol,
        baseAsset: t.baseAsset,
        exchange,
        isTop10: topSet.has(symbol) || isHyperTop10,
        isHyperTop10,
        hyperRank: hyperRankMap.get(symbol),
        hyperScore: Math.round(hyperScore * 10) / 10,
        isCustom: customSet.has(symbol),
        price: t.lastPrice,
        bidPrice: t.bidPrice,
        askPrice: t.askPrice,
        spreadPct,
        volume24hUsd: t.volume24hUsd,
        priceChange24hPct: t.priceChange24hPct,
        high24h: t.high24h,
        low24h: t.low24h,
        volatility24hPct,
        autoVolMult: this.computeVolatilityMultiplier(exchange, market, symbol, now),
        activityScore,
        spikePct,
        fundingRatePct: t.fundingRatePct,
        buyVolumeUsd: flow?.buyVolumeUsd ?? 0,
        sellVolumeUsd: flow?.sellVolumeUsd ?? 0,
        buySharePct: flow?.buySharePct ?? 50,
        buyCount: flow?.buyCount ?? 0,
        sellCount: flow?.sellCount ?? 0,
        tradesPerMin: flow?.tradesPerMin ?? 0,
        historyPoints: samples,
        hasOpenPosition: this.openPositions.some((p) => p.exchange === exchange && p.symbol === symbol),
        cooldownLeftSec: Math.ceil(cd / 1000),
        minOrderUsd: lotInfo.minOrderUsd,
        minQty: lotInfo.minQty,
        canAffordWithBot: botNotionalUsd >= lotInfo.minOrderUsd * 0.999,
      });
    }

    coins.sort((a, b) => {
      if (this.config.rankMode === 'hyper_volatile') {
        if (Boolean(a.isHyperTop10) !== Boolean(b.isHyperTop10)) {
          return a.isHyperTop10 ? -1 : 1;
        }
        return (b.hyperScore ?? 0) - (a.hyperScore ?? 0);
      }
      if (a.isTop10 !== b.isTop10) return a.isTop10 ? -1 : 1;
      if (this.config.rankMode === 'volatility') return b.volatility24hPct - a.volatility24hPct;
      if (this.config.rankMode === 'change24h') return Math.abs(b.priceChange24hPct) - Math.abs(a.priceChange24hPct);
      if (this.config.rankMode === 'volume') return b.volume24hUsd - a.volume24hUsd;
      return b.activityScore - a.activityScore;
    });

    return {
      exchange,
      market,
      windowSec,
      updatedAt: this.lastScreenerUpdatedAt,
      flowUpdatedAt: this.lastFlowUpdatedAt,
      error: this.lastTickerFetchError,
      coins,
    };
  }

  public getStatus() {
    const totalTrades = this.tradeHistory.length;
    const wins = this.tradeHistory.filter((t) => t.netPnlUsd > 0).length;
    const totalRealizedPnl = this.tradeHistory.reduce((acc, t) => acc + t.netPnlUsd, 0);
    const totalUnrealizedPnl = this.openPositions.reduce((acc, p) => acc + p.unrealizedPnlUsd, 0);
    const effFeePct = this.getEffectiveFeePct();

    // Real-time ticking LIVE equity directly from server-cached Bybit walletBalance + WS unrealized PnL
    // Bybit walletBalance already has entry fees deducted, so liveEquity = wallet + sum(grossUnrealized - estExitFee)
    const livePositions = this.openPositions.filter((p) => p.mode === 'live');
    let liveGrossUnrealized = 0;
    let liveEstExitFee = 0;
    let liveUnrealizedPnlUsd = 0;
    for (const p of livePositions) {
      const movePct =
        p.side === 'LONG'
          ? ((p.currentPrice - p.entryPrice) / p.entryPrice) * 100
          : ((p.entryPrice - p.currentPrice) / p.entryPrice) * 100;
      const gross = (movePct / 100) * p.notionalUsdt;
      const exitFee = p.notionalUsdt * (effFeePct / 100);
      liveGrossUnrealized += gross;
      liveEstExitFee += exitFee;
      liveUnrealizedPnlUsd += p.unrealizedPnlUsd;
    }
    const liveEquity =
      this.liveWalletUsdt !== null
        ? this.liveWalletUsdt + liveGrossUnrealized - liveEstExitFee
        : undefined;

    const todayRealizedPnl = this.getTodayRealizedPnl();
    const limit = this.config.dailyLossLimitUsd;
    const dailyLossUsedPct =
      limit > 0 && todayRealizedPnl < 0 ? Math.min(100, (Math.abs(todayRealizedPnl) / limit) * 100) : 0;
    const dailyLossTriggered = this.dailyLossTriggeredDate === this.getTodayKey();

    return {
      apiEnv: getApiEnvStatus(),
      config: this.config,
      demoStartBalance: this.demoStartBalance,
      demoBalance: this.demoBalance,
      demoEquity:
        this.demoBalance +
        this.openPositions
          .filter((p) => p.mode === 'demo')
          .reduce((acc, p) => acc + p.marginUsdt + p.unrealizedPnlUsd, 0),
      liveWalletUsdt: this.liveWalletUsdt ?? undefined,
      liveAvailableUsdt: this.liveAvailableUsdt ?? undefined,
      liveEquity,
      liveUnrealizedPnlUsd,
      liveBalanceUpdatedAt: this.liveBalanceUpdatedAt || undefined,
      effectiveFeePct: effFeePct,
      detectedFeePct: this.detectedFeePct,
      top10Count: this.volatileTop10.length || this.top10Symbols.length,
      volatileTop10: this.volatileTop10.map((row) => {
        const liveTk = this.latestTickers.get(
          this.key(this.config.exchange, this.config.market, row.symbol)
        );
        const livePrice = liveTk?.lastPrice ?? row.price;
        const liveFlow = this.tradeFlows.get(
          this.key(this.config.exchange, this.config.market, row.symbol)
        );
        const liveSpread =
          liveTk && liveTk.bidPrice > 0 && liveTk.askPrice > 0 && liveTk.askPrice >= liveTk.bidPrice
            ? Math.round(((liveTk.askPrice - liveTk.bidPrice) / liveTk.askPrice) * 100 * 1000) / 1000
            : row.spreadPct;
        const lotInfo = getSymbolLotInfo(
          this.config.exchange,
          this.config.market,
          row.symbol,
          livePrice
        );
        return {
          ...row,
          price: livePrice,
          priceChange24hPct:
            liveTk && Number.isFinite(liveTk.priceChange24hPct)
              ? liveTk.priceChange24hPct
              : row.priceChange24hPct,
          volume24hUsd:
            liveTk && liveTk.volume24hUsd > 0 ? liveTk.volume24hUsd : row.volume24hUsd,
          tradesPerMin: liveFlow?.tradesPerMin ?? row.tradesPerMin ?? 0,
          spreadPct: liveSpread,
          hasOpenPosition: this.openPositions.some(
            (p) => p.exchange === this.config.exchange && p.symbol === row.symbol
          ),
          minOrderUsd: Math.round(lotInfo.minOrderUsd * 100) / 100,
        };
      }),
      scannedPairsCount: this.scannedPairsCount,
      top10UpdatedAt: Math.max(this.top10UpdatedAt, this.lastScreenerUpdatedAt),
      openPositions: this.openPositions,
      tradeHistory: this.tradeHistory,
      events: this.events,
      manualCascades: this.manualCascades,
      pendingBreakouts: Array.from(this.pendingBreakouts.values())
        .map((pb) => {
          const currentMovePct =
            pb.tradeSide === 'SHORT'
              ? ((pb.currentPrice - pb.refPrice) / pb.refPrice) * 100
              : ((pb.refPrice - pb.currentPrice) / pb.refPrice) * 100;
          const pullbackPct =
            pb.tradeSide === 'SHORT'
              ? ((pb.bestPrice - pb.currentPrice) / pb.bestPrice) * 100
              : ((pb.currentPrice - pb.bestPrice) / pb.bestPrice) * 100;
          return {
            key: pb.key,
            symbol: pb.symbol,
            baseAsset: pb.symbol.endsWith('USDT') ? pb.symbol.slice(0, -4) : pb.symbol,
            kind: pb.kind,
            tradeSide: pb.tradeSide,
            refPrice: pb.refPrice,
            currentPrice: pb.currentPrice,
            bestPrice: pb.bestPrice,
            currentMovePct,
            bestMovePct: pb.bestMovePct,
            pullbackPct: Math.max(0, pullbackPct),
            targetPullbackPct:
              pb.kind === 'ultra_scalp'
                ? Math.max(0.05, this.config.ultraScalpPullbackPct > 0 ? this.config.ultraScalpPullbackPct : 0.5)
                : this.config.entryAutoPullback
                  ? Math.round(Math.min(2.5, Math.max(0.3, pb.bestMovePct * 0.12)) * 100) / 100
                  : this.config.entryPullbackPct,
            thresholdPct: pb.thresholdPct,
            armedAt: pb.armedAt,
            lastPeakAt: pb.lastPeakAt,
          };
        })
        .sort((a, b) => b.bestMovePct - a.bestMovePct),
      risk: {
        todayRealizedPnl,
        dailyLossLimitUsd: limit,
        dailyLossUsedPct,
        dailyLossTriggered,
      },
      stats: {
        totalTrades,
        wins,
        winRatePct: totalTrades > 0 ? (wins / totalTrades) * 100 : 0,
        totalRealizedPnl,
        totalUnrealizedPnl,
      },
      screenerUpdatedAt: this.lastScreenerUpdatedAt,
      screenerError: this.lastTickerFetchError,
      circuitBreakerError: this.circuitBreakerError,
      volatilityAnalysis: this.volatilityAnalysis,
    };
  }
}

export const botEngine = new TradingBotEngine();
