import type {
  ColorScheme,
  ExchangeId,
  UserSettings,
  WorkspacePreset,
} from '../types/market';

export interface ExchangeMeta {
  id: ExchangeId;
  name: string;
  shortName: string;
  quote: 'USDT';
  defaultFeePct: number;
  accentHex: string;
}

export const EXCHANGES: ExchangeMeta[] = [
  { id: 'binance', name: 'Binance', shortName: 'BIN', quote: 'USDT', defaultFeePct: 0.05, accentHex: '#F0B90B' },
  { id: 'bybit', name: 'Bybit', shortName: 'BYB', quote: 'USDT', defaultFeePct: 0.055, accentHex: '#F7A600' },
];

export const EXCHANGE_MAP: Record<ExchangeId, ExchangeMeta> = {
  binance: EXCHANGES[0],
  bybit: EXCHANGES[1],
};

export const ALL_EXCHANGE_IDS: ExchangeId[] = ['binance', 'bybit'];

export const POPULAR_SYMBOLS: string[] = [
  'BTC',
  'ETH',
  'SOL',
  'XRP',
  'DOGE',
  'BNB',
  'SUI',
  'AVAX',
  'LINK',
  'ADA',
  'LTC',
  'PEPE',
];

export const DEFAULT_FEES: Record<ExchangeId, number> = {
  binance: 0.05,
  bybit: 0.055,
};

export const DEFAULT_SETTINGS: UserSettings = {
  symbol: 'BTC',
  activeExchange: 'bybit',
  market: 'futures',
  favorites: ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'],
  enabledExchanges: ['bybit'],
  exchangeOrder: ['bybit', 'binance'],
  exchangeFees: DEFAULT_FEES,
  depth: 15,
  refreshIntervalMs: 1000,
  normalizeUsdToUsdt: false,
  includeUsdExchangesInSpread: true,
  tickStep: 0,
  bookLayout: 'side-by-side',
  depthMode: 'cumulative',
  sizeUnit: 'base',
  density: 'compact',
  fontScale: 'sm',
  gridColumns: 2,
  theme: 'dark',
  colorScheme: 'emerald-rose',
  wallThresholdUsd: 150000,
  highlightWalls: true,
  showImbalanceBar: true,
  showLatency: true,
  matrixShowNet: false,
  chartWindow: 60,
  chartShowNet: false,
  alertEnabled: true,
  alertThresholdPct: 0.04,
  alertUseNet: false,
  alertSound: false,
  alertCooldownSec: 15,
  widgets: {
    bestSpread: true,
    spreadChart: true,
    summaryTable: true,
    orderBooks: true,
    aggregatedBook: false,
    alertsLog: true,
  },
  columns: {
    size: true,
    notional: true,
    cumulative: false,
    depthBar: true,
  },
  customSymbols: [],
};

export const BUILTIN_PRESETS: WorkspacePreset[] = [
  {
    id: 'futures-scalp',
    name: 'Фьючерсы скальпинг',
    description: 'Binance и Bybit бок-о-бок, 500мс, акцент на крупные заявки',
    builtin: true,
    patch: {
      market: 'futures',
      enabledExchanges: ['binance', 'bybit'],
      depth: 15,
      refreshIntervalMs: 500,
      bookLayout: 'side-by-side',
      density: 'compact',
      fontScale: 'sm',
      gridColumns: 2,
      highlightWalls: true,
      widgets: {
        bestSpread: true,
        spreadChart: true,
        summaryTable: false,
        orderBooks: true,
        aggregatedBook: true,
        alertsLog: false,
      },
    },
  },
  {
    id: 'futures-spread',
    name: 'Спред и сигналы',
    description: 'Чистый спред с комиссиями фьючерсов, таблица и журнал сигналов',
    builtin: true,
    patch: {
      market: 'futures',
      enabledExchanges: ['binance', 'bybit'],
      depth: 15,
      refreshIntervalMs: 1000,
      bookLayout: 'split',
      chartShowNet: true,
      alertEnabled: true,
      alertUseNet: true,
      widgets: {
        bestSpread: true,
        spreadChart: true,
        summaryTable: true,
        orderBooks: true,
        aggregatedBook: false,
        alertsLog: true,
      },
    },
  },
  {
    id: 'spot-overview',
    name: 'Спот обзор',
    description: 'Сравнение спотовых стаканов Binance и Bybit',
    builtin: true,
    patch: {
      market: 'spot',
      enabledExchanges: ['binance', 'bybit'],
      depth: 20,
      refreshIntervalMs: 1000,
      bookLayout: 'split',
      gridColumns: 2,
      widgets: {
        bestSpread: true,
        spreadChart: true,
        summaryTable: true,
        orderBooks: true,
        aggregatedBook: true,
        alertsLog: true,
      },
    },
  },
];

export interface ColorPalette {
  id: ColorScheme;
  label: string;
  bidText: string;
  askText: string;
  bidBar: string;
  askBar: string;
  bidSolid: string;
  askSolid: string;
  bidWallBg: string;
  askWallBg: string;
}

export const COLOR_PALETTES: Record<ColorScheme, ColorPalette> = {
  'emerald-rose': {
    id: 'emerald-rose',
    label: 'Изумруд / Роза',
    bidText: 'text-emerald-600 dark:text-emerald-400',
    askText: 'text-rose-600 dark:text-rose-400',
    bidBar: 'bg-emerald-500/15 dark:bg-emerald-400/18',
    askBar: 'bg-rose-500/15 dark:bg-rose-400/18',
    bidSolid: 'bg-emerald-500',
    askSolid: 'bg-rose-500',
    bidWallBg: 'ring-1 ring-inset ring-emerald-500/50',
    askWallBg: 'ring-1 ring-inset ring-rose-500/50',
  },
  'blue-orange': {
    id: 'blue-orange',
    label: 'Синий / Оранжевый',
    bidText: 'text-sky-600 dark:text-sky-400',
    askText: 'text-orange-600 dark:text-orange-400',
    bidBar: 'bg-sky-500/16 dark:bg-sky-400/18',
    askBar: 'bg-orange-500/16 dark:bg-orange-400/18',
    bidSolid: 'bg-sky-500',
    askSolid: 'bg-orange-500',
    bidWallBg: 'ring-1 ring-inset ring-sky-500/50',
    askWallBg: 'ring-1 ring-inset ring-orange-500/50',
  },
  'green-red': {
    id: 'green-red',
    label: 'Классика',
    bidText: 'text-green-600 dark:text-green-400',
    askText: 'text-red-600 dark:text-red-400',
    bidBar: 'bg-green-500/16 dark:bg-green-400/18',
    askBar: 'bg-red-500/16 dark:bg-red-400/18',
    bidSolid: 'bg-green-500',
    askSolid: 'bg-red-500',
    bidWallBg: 'ring-1 ring-inset ring-green-500/50',
    askWallBg: 'ring-1 ring-inset ring-red-500/50',
  },
};

export function getTickStepOptions(referencePrice: number): number[] {
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) return [0];
  if (referencePrice >= 10000) return [0, 0.1, 1, 5, 10, 50, 100];
  if (referencePrice >= 1000) return [0, 0.01, 0.1, 0.5, 1, 5, 10];
  if (referencePrice >= 100) return [0, 0.01, 0.05, 0.1, 0.5, 1];
  if (referencePrice >= 10) return [0, 0.001, 0.01, 0.05, 0.1, 0.5];
  if (referencePrice >= 1) return [0, 0.0001, 0.001, 0.005, 0.01, 0.05];
  if (referencePrice >= 0.05) return [0, 0.00001, 0.0001, 0.0005, 0.001, 0.005];
  return [0, 0.000001, 0.00001, 0.0001];
}
