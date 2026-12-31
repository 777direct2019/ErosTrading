import type { Candle, KlineInterval } from '../types/market';

export type CascadeSensitivity = 'fine' | 'normal' | 'major';

export interface CascadeTfConfig {
  enabled: boolean;
  showLong: boolean; // Непробитые хаи сверху (ЛОНГ)
  showShort: boolean; // Непробитые лои снизу (ШОРТ)
  maxLevels: number; // Сколько ближайших уровней на сторону (1–6, по умолчанию 4)
  reversalPct: number; // Мин. разворот ZigZag в % (0 = авто от волатильности графика)
  sensitivity: CascadeSensitivity; // Мелкие / Средние / Крупные (для авто-режима)
  showStructure: boolean; // Показывать линию структуры (ZigZag) на графике
  showLabels: boolean; // Подписи уровней на графике
}

export type CascadeSettingsMap = Record<KlineInterval, CascadeTfConfig>;

export interface ZigZagPoint {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
  confirmed: boolean;
}

export interface CascadeLevel {
  id: string;
  side: 'LONG' | 'SHORT'; // LONG = непробитый хай структуры (сверху), SHORT = непробитый лой структуры (снизу)
  rank: number; // 1 = ближайший к текущей цене
  index: number; // Индекс свечи-экстремума
  time: number; // Время свечи (anchorTime для линии и бота)
  price: number; // Точный хай/лой свечи
  distancePct: number; // Подписанное расстояние от текущей цены (%)
}

export interface CascadeStructureResult {
  levels: CascadeLevel[];
  zigzag: ZigZagPoint[];
  effectiveReversalPct: number;
}

export const CASCADE_STORAGE_KEY = 'spreaddesk:cascade-settings:v3';

export const DEFAULT_CASCADE_SETTINGS: CascadeSettingsMap = {
  '1m': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '3m': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '5m': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '15m': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '30m': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '1h': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '4h': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
  '1d': {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: 4,
    reversalPct: 0,
    sensitivity: 'normal',
    showStructure: true,
    showLabels: true,
  },
};

export function clampTfConfig(
  raw: Partial<CascadeTfConfig>,
  fallback: CascadeTfConfig
): CascadeTfConfig {
  const num = (v: unknown, min: number, max: number, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  };
  const sens: CascadeSensitivity =
    raw.sensitivity === 'fine' || raw.sensitivity === 'normal' || raw.sensitivity === 'major'
      ? raw.sensitivity
      : fallback.sensitivity;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled,
    showLong: typeof raw.showLong === 'boolean' ? raw.showLong : fallback.showLong,
    showShort: typeof raw.showShort === 'boolean' ? raw.showShort : fallback.showShort,
    maxLevels: Math.round(num(raw.maxLevels, 1, 6, fallback.maxLevels)),
    reversalPct: Math.round(num(raw.reversalPct, 0, 30, fallback.reversalPct) * 100) / 100,
    sensitivity: sens,
    showStructure:
      typeof raw.showStructure === 'boolean' ? raw.showStructure : fallback.showStructure,
    showLabels: typeof raw.showLabels === 'boolean' ? raw.showLabels : fallback.showLabels,
  };
}

export function loadCascadeSettings(): CascadeSettingsMap {
  const base: CascadeSettingsMap = {
    '1m': { ...DEFAULT_CASCADE_SETTINGS['1m'] },
    '3m': { ...DEFAULT_CASCADE_SETTINGS['3m'] },
    '5m': { ...DEFAULT_CASCADE_SETTINGS['5m'] },
    '15m': { ...DEFAULT_CASCADE_SETTINGS['15m'] },
    '30m': { ...DEFAULT_CASCADE_SETTINGS['30m'] },
    '1h': { ...DEFAULT_CASCADE_SETTINGS['1h'] },
    '4h': { ...DEFAULT_CASCADE_SETTINGS['4h'] },
    '1d': { ...DEFAULT_CASCADE_SETTINGS['1d'] },
  };
  try {
    const raw = window.localStorage.getItem(CASCADE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<KlineInterval, Partial<CascadeTfConfig>>>;
    (Object.keys(base) as KlineInterval[]).forEach((tf) => {
      if (parsed?.[tf]) {
        base[tf] = clampTfConfig(parsed[tf]!, DEFAULT_CASCADE_SETTINGS[tf]);
      }
    });
  } catch {
    // Ignore storage errors
  }
  return base;
}

export function saveCascadeSettings(settings: CascadeSettingsMap) {
  try {
    window.localStorage.setItem(CASCADE_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

const SENSITIVITY_FACTOR: Record<CascadeSensitivity, { rangeFrac: number; floorPct: number }> = {
  fine: { rangeFrac: 0.11, floorPct: 0.18 },
  normal: { rangeFrac: 0.17, floorPct: 0.28 },
  major: { rangeFrac: 0.25, floorPct: 0.45 },
};

function computeEffectiveReversalPct(candles: Candle[], cfg: CascadeTfConfig): number {
  if (cfg.reversalPct > 0) return cfg.reversalPct;

  let minL = Infinity;
  let maxH = -Infinity;
  for (const c of candles) {
    if (c.low > 0 && c.low < minL) minL = c.low;
    if (c.high > maxH) maxH = c.high;
  }
  const ref = minL > 0 && Number.isFinite(minL) ? minL : candles[candles.length - 1]?.close || 1;
  const chartRangePct = ref > 0 && maxH > minL ? ((maxH - minL) / ref) * 100 : 1;
  const { rangeFrac, floorPct } = SENSITIVITY_FACTOR[cfg.sensitivity];
  return Math.max(floorPct, Math.round(chartRangePct * rangeFrac * 100) / 100);
}

/**
 * Percentage ZigZag market structure detector.
 * Ignores small counter-bounces inside an impulse leg (like a 0.5% bounce during a 4% drop)
 * and only confirms a HIGH or LOW pivot once price reverses away from it by >= reversalPct.
 */
function buildZigZag(candles: Candle[], reversalPct: number): ZigZagPoint[] {
  if (candles.length < 3) return [];
  const rev = Math.max(0.05, reversalPct) / 100;

  let dir: 0 | 1 | -1 = 0; // 0 = undecided, 1 = seeking HIGH, -1 = seeking LOW
  let candIdx = 0;
  let candPrice = candles[0].high;
  let candTime = candles[0].time;

  let initHighIdx = 0;
  let initHighPrice = candles[0].high;
  let initHighTime = candles[0].time;
  let initLowIdx = 0;
  let initLowPrice = candles[0].low;
  let initLowTime = candles[0].time;

  const points: ZigZagPoint[] = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    if (c.high <= 0 || c.low <= 0) continue;

    if (dir === 0) {
      if (c.high > initHighPrice) {
        initHighIdx = i;
        initHighPrice = c.high;
        initHighTime = c.time;
      }
      if (c.low < initLowPrice) {
        initLowIdx = i;
        initLowPrice = c.low;
        initLowTime = c.time;
      }
      const dropFromHigh = initHighPrice > 0 ? (initHighPrice - c.low) / initHighPrice : 0;
      const riseFromLow = initLowPrice > 0 ? (c.high - initLowPrice) / initLowPrice : 0;

      if (dropFromHigh >= rev && initHighIdx < i) {
        points.push({
          index: initHighIdx,
          time: initHighTime,
          price: initHighPrice,
          type: 'HIGH',
          confirmed: true,
        });
        dir = -1;
        candIdx = i;
        candPrice = c.low;
        candTime = c.time;
      } else if (riseFromLow >= rev && initLowIdx < i) {
        points.push({
          index: initLowIdx,
          time: initLowTime,
          price: initLowPrice,
          type: 'LOW',
          confirmed: true,
        });
        dir = 1;
        candIdx = i;
        candPrice = c.high;
        candTime = c.time;
      }
      continue;
    }

    if (dir === 1) {
      if (c.high >= candPrice) {
        candIdx = i;
        candPrice = c.high;
        candTime = c.time;
      } else if (candPrice > 0 && (candPrice - c.low) / candPrice >= rev && i > candIdx) {
        points.push({
          index: candIdx,
          time: candTime,
          price: candPrice,
          type: 'HIGH',
          confirmed: true,
        });
        dir = -1;
        candIdx = i;
        candPrice = c.low;
        candTime = c.time;
      }
    } else {
      if (c.low <= candPrice) {
        candIdx = i;
        candPrice = c.low;
        candTime = c.time;
      } else if (candPrice > 0 && (c.high - candPrice) / candPrice >= rev && i > candIdx) {
        points.push({
          index: candIdx,
          time: candTime,
          price: candPrice,
          type: 'LOW',
          confirmed: true,
        });
        dir = 1;
        candIdx = i;
        candPrice = c.high;
        candTime = c.time;
      }
    }
  }

  // Append active (unconfirmed) leg tip so structure line reaches the latest extreme
  if (dir !== 0) {
    points.push({
      index: candIdx,
      time: candTime,
      price: candPrice,
      type: dir === 1 ? 'HIGH' : 'LOW',
      confirmed: false,
    });
  }

  return points;
}

/**
 * Extracts ONLY strictly unbroken confirmed ZigZag swing highs (LONG) above current price
 * and strictly unbroken confirmed ZigZag swing lows (SHORT) below current price.
 */
export function detectCascadeStructure(
  candles: Candle[],
  cfg: CascadeTfConfig
): CascadeStructureResult {
  const effectiveReversalPct = computeEffectiveReversalPct(candles, cfg);
  if (!cfg.enabled || candles.length < 6) {
    return { levels: [], zigzag: [], effectiveReversalPct };
  }
  const lastClose = candles[candles.length - 1]?.close ?? 0;
  if (lastClose <= 0) {
    return { levels: [], zigzag: [], effectiveReversalPct };
  }

  const zigzag = buildZigZag(candles, effectiveReversalPct);

  const longs: CascadeLevel[] = [];
  const shorts: CascadeLevel[] = [];

  for (const pt of zigzag) {
    if (!pt.confirmed) continue;

    if (pt.type === 'HIGH' && cfg.showLong) {
      if (pt.price <= lastClose) continue;
      let broken = false;
      for (let j = pt.index + 1; j < candles.length; j++) {
        if (candles[j].high > pt.price) {
          broken = true;
          break;
        }
      }
      if (!broken) {
        longs.push({
          id: `LONG-${pt.time}`,
          side: 'LONG',
          rank: 0,
          index: pt.index,
          time: pt.time,
          price: pt.price,
          distancePct: ((pt.price - lastClose) / lastClose) * 100,
        });
      }
    } else if (pt.type === 'LOW' && cfg.showShort) {
      if (pt.price >= lastClose) continue;
      let broken = false;
      for (let j = pt.index + 1; j < candles.length; j++) {
        if (candles[j].low < pt.price) {
          broken = true;
          break;
        }
      }
      if (!broken) {
        shorts.push({
          id: `SHORT-${pt.time}`,
          side: 'SHORT',
          rank: 0,
          index: pt.index,
          time: pt.time,
          price: pt.price,
          distancePct: ((pt.price - lastClose) / lastClose) * 100,
        });
      }
    }
  }

  // Sort nearest-to-current-price first
  longs.sort((a, b) => a.price - b.price);
  shorts.sort((a, b) => b.price - a.price);

  const pickedLongs = longs.slice(0, cfg.maxLevels).map((lv, i) => ({ ...lv, rank: i + 1 }));
  const pickedShorts = shorts.slice(0, cfg.maxLevels).map((lv, i) => ({ ...lv, rank: i + 1 }));

  return {
    levels: [...pickedLongs, ...pickedShorts],
    zigzag,
    effectiveReversalPct,
  };
}

/**
 * Server-side breakout evaluator helper:
 * Evaluates ZigZag structure strictly on CLOSED history (excluding the last 2 bars)
 * so the live breakout candle never erases the very level it is breaking through.
 *
 * Also checks that price approached from the unbroken side within the last 3 closed bars,
 * ensuring the bot only trades genuine level sweeps/breakouts rather than stale distant levels.
 */
export function detectBreakoutCandidateLevels(
  candles: Candle[],
  cfg: Pick<CascadeTfConfig, 'maxLevels' | 'reversalPct' | 'sensitivity'>
): CascadeLevel[] {
  if (candles.length < 12) return [];
  const history = candles.slice(0, candles.length - 2);
  const fullCfg: CascadeTfConfig = {
    enabled: true,
    showLong: true,
    showShort: true,
    maxLevels: cfg.maxLevels,
    reversalPct: cfg.reversalPct,
    sensitivity: cfg.sensitivity,
    showStructure: false,
    showLabels: false,
  };
  const effectiveReversalPct = computeEffectiveReversalPct(history, fullCfg);
  const zigzag = buildZigZag(history, effectiveReversalPct);

  const lastClose = history[history.length - 1]?.close ?? 0;
  if (lastClose <= 0) return [];

  const recentStart = Math.max(0, history.length - 3);
  const longs: CascadeLevel[] = [];
  const shorts: CascadeLevel[] = [];

  for (const pt of zigzag) {
    if (!pt.confirmed) continue;

    if (pt.type === 'HIGH') {
      let broken = false;
      for (let j = pt.index + 1; j < history.length; j++) {
        if (history[j].high > pt.price) {
          broken = true;
          break;
        }
      }
      if (broken) continue;

      let approachedFromBelow = false;
      for (let j = recentStart; j < history.length; j++) {
        if (history[j].low < pt.price) {
          approachedFromBelow = true;
          break;
        }
      }
      if (!approachedFromBelow) continue;

      longs.push({
        id: `LONG-${pt.time}`,
        side: 'LONG',
        rank: 0,
        index: pt.index,
        time: pt.time,
        price: pt.price,
        distancePct: ((pt.price - lastClose) / lastClose) * 100,
      });
    } else {
      let broken = false;
      for (let j = pt.index + 1; j < history.length; j++) {
        if (history[j].low < pt.price) {
          broken = true;
          break;
        }
      }
      if (broken) continue;

      let approachedFromAbove = false;
      for (let j = recentStart; j < history.length; j++) {
        if (history[j].high > pt.price) {
          approachedFromAbove = true;
          break;
        }
      }
      if (!approachedFromAbove) continue;

      shorts.push({
        id: `SHORT-${pt.time}`,
        side: 'SHORT',
        rank: 0,
        index: pt.index,
        time: pt.time,
        price: pt.price,
        distancePct: ((pt.price - lastClose) / lastClose) * 100,
      });
    }
  }

  longs.sort((a, b) => a.price - b.price);
  shorts.sort((a, b) => b.price - a.price);

  return [
    ...longs.slice(0, cfg.maxLevels).map((lv, i) => ({ ...lv, rank: i + 1 })),
    ...shorts.slice(0, cfg.maxLevels).map((lv, i) => ({ ...lv, rank: i + 1 })),
  ];
}
