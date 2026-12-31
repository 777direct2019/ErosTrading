import type { Candle } from '../types/market';

export type WavePreset = 'large' | 'normal' | 'frequent';
export type RulerMeasureMode = 'level_to_extreme' | 'level_to_close' | 'full_candle';
export type TradeDirectionMode = 'rebound' | 'breakout';
export type DcaMode = 'auto' | 'manual';

export const WAVE_PRESETS: Record<
  WavePreset,
  {
    id: WavePreset;
    label: string;
    minWavePct: number;
    mergePct: number;
    maxLevels: number;
    minImpulsePct: number;
    desc: string;
  }
> = {
  large: {
    id: 'large',
    label: 'Крупные',
    minWavePct: 2.5,
    mergePct: 0.55,
    maxLevels: 8,
    minImpulsePct: 2.8,
    desc: 'Крупные широкие волны (от 2.5%)',
  },
  normal: {
    id: 'normal',
    label: 'Обычные',
    minWavePct: 1.5,
    mergePct: 0.35,
    maxLevels: 12,
    minImpulsePct: 1.8,
    desc: 'Чёткие волны и развороты (от 1.5%)',
  },
  frequent: {
    id: 'frequent',
    label: 'Частые',
    minWavePct: 0.6,
    mergePct: 0.15,
    maxLevels: 22,
    minImpulsePct: 1.0,
    desc: 'Короткие микроволны (от 0.6%)',
  },
};

export interface WavePoint {
  index: number;
  time: number;
  price: number;
  side: 'HIGH' | 'LOW';
}

export interface WaveLevel {
  id: string;
  side: 'HIGH' | 'LOW';
  price: number; // anchored to first touch
  startIndex: number;
  startTime: number;
  lastTouchIndex: number;
  touches: number;
  broken: boolean;
  brokenAtIndex?: number;
  isMemory?: boolean;
  distancePct: number;
}

export interface WaveBreakoutSignal {
  id: string;
  candleIndex: number;
  time: number;
  levelId: string;
  levelPrice: number;
  levelSide: 'HIGH' | 'LOW';
  tradeSide: 'LONG' | 'SHORT';
  entryPrice: number;
  measuredPct: number;
  tpPrice: number;
  effectiveTpPct: number;
  cappedByLevel: boolean;
  outcome: 'TP' | 'SL' | 'OPEN';
}

export interface WaveAnalysisResult {
  waves: WavePoint[];
  levels: WaveLevel[];
  activeLevels: WaveLevel[];
  memoryLevels: WaveLevel[];
  brokenLevels: WaveLevel[];
  signals: WaveBreakoutSignal[];
  tpCount: number;
  slCount: number;
  winRatePct: number;
  nearestHigh: WaveLevel | null;
  nearestLow: WaveLevel | null;
}

export interface DcaPlanStep {
  step: number;
  marginUsdt: number;
  cumulativeMarginUsdt: number;
  triggerPrice: number;
  avgPriceAfter: number;
  tpPriceAfter: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function getEffectiveWaveMinPct(preset: WavePreset, customOverride?: number): number {
  if (customOverride !== undefined && Number.isFinite(customOverride) && customOverride > 0) {
    return clamp(customOverride, 0.2, 20);
  }
  return WAVE_PRESETS[preset].minWavePct;
}

export function computeDcaAmounts(params: {
  baseMarginUsdt: number;
  dcaEnabled: boolean;
  dcaMode: DcaMode;
  dcaCount: number;
  dcaMultiplier: number;
  dcaManualAmounts: number[];
}): number[] {
  if (!params.dcaEnabled) return [];
  const count = Math.max(0, Math.min(10, Math.floor(params.dcaCount)));
  if (count === 0) return [];
  if (params.dcaMode === 'manual') {
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const val = Number(params.dcaManualAmounts[i] ?? params.baseMarginUsdt);
      out.push(Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : params.baseMarginUsdt);
    }
    return out;
  }
  const mult = clamp(Number(params.dcaMultiplier) || 1.5, 1, 5);
  const out: number[] = [];
  for (let k = 1; k <= count; k++) {
    out.push(Math.round(Math.max(1, params.baseMarginUsdt) * Math.pow(mult, k) * 100) / 100);
  }
  return out;
}

/**
 * DCA trigger price is strictly calculated from the last fill price (lastEntryPrice),
 * matching: Long = lastFillPrice * (1 - dcaStepPct/100), Short = lastFillPrice * (1 + dcaStepPct/100).
 */
export function clampTpBeforeLevel(params: {
  tradeSide: 'LONG' | 'SHORT';
  direction: TradeDirectionMode;
  levelPrice?: number;
  entryPrice: number;
  takeProfitPct: number;
}): { tpPrice: number; effectiveTpPct: number; cappedByLevel: boolean } {
  const { tradeSide, direction, levelPrice, entryPrice, takeProfitPct } = params;
  const rawTp =
    tradeSide === 'LONG'
      ? entryPrice * (1 + takeProfitPct / 100)
      : entryPrice * (1 - takeProfitPct / 100);

  if (
    direction !== 'rebound' ||
    !levelPrice ||
    !Number.isFinite(levelPrice) ||
    levelPrice <= 0 ||
    entryPrice <= 0
  ) {
    return { tpPrice: rawTp, effectiveTpPct: takeProfitPct, cappedByLevel: false };
  }

  if (tradeSide === 'LONG' && entryPrice < levelPrice) {
    const dist = levelPrice - entryPrice;
    const cap = levelPrice - Math.min(levelPrice * 0.001, dist * 0.08);
    if (rawTp > cap) {
      return {
        tpPrice: cap,
        effectiveTpPct: Math.max(0.05, ((cap - entryPrice) / entryPrice) * 100),
        cappedByLevel: true,
      };
    }
  } else if (tradeSide === 'SHORT' && entryPrice > levelPrice) {
    const dist = entryPrice - levelPrice;
    const cap = levelPrice + Math.min(levelPrice * 0.001, dist * 0.08);
    if (rawTp < cap) {
      return {
        tpPrice: cap,
        effectiveTpPct: Math.max(0.05, ((entryPrice - cap) / entryPrice) * 100),
        cappedByLevel: true,
      };
    }
  }

  return { tpPrice: rawTp, effectiveTpPct: takeProfitPct, cappedByLevel: false };
}

export function computeDcaPlan(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  baseMarginUsdt: number;
  leverage: number;
  takeProfitPct: number;
  levelPrice?: number;
  direction?: TradeDirectionMode;
  dcaEnabled: boolean;
  dcaMode: DcaMode;
  dcaStepPct: number;
  dcaCount: number;
  dcaMultiplier: number;
  dcaManualAmounts: number[];
}): {
  steps: DcaPlanStep[];
  totalMarginUsdt: number;
  totalNotionalUsdt: number;
} {
  const { side, entryPrice, baseMarginUsdt, leverage, takeProfitPct, dcaStepPct } = params;
  const amounts = computeDcaAmounts(params);
  const steps: DcaPlanStep[] = [];
  const effLev = Math.max(1, leverage);
  const stepPct = Math.max(0.1, dcaStepPct);

  let cumMargin = baseMarginUsdt;
  let cumQty = entryPrice > 0 ? (baseMarginUsdt * effLev) / entryPrice : 0;
  let avgPrice = entryPrice;
  let lastFillPrice = entryPrice;

  for (let i = 0; i < amounts.length; i++) {
    const margin = amounts[i];
    const triggerPrice =
      side === 'LONG'
        ? lastFillPrice * (1 - stepPct / 100)
        : lastFillPrice * (1 + stepPct / 100);
    const addQty = triggerPrice > 0 ? (margin * effLev) / triggerPrice : 0;
    const newTotalQty = cumQty + addQty;
    const newAvgPrice =
      newTotalQty > 0 ? (cumQty * avgPrice + addQty * triggerPrice) / newTotalQty : triggerPrice;

    cumMargin += margin;
    cumQty = newTotalQty;
    avgPrice = newAvgPrice;
    lastFillPrice = triggerPrice;

    const tpCalc = clampTpBeforeLevel({
      tradeSide: side,
      direction: params.direction ?? 'rebound',
      levelPrice: params.levelPrice,
      entryPrice: avgPrice,
      takeProfitPct,
    });

    steps.push({
      step: i + 1,
      marginUsdt: margin,
      cumulativeMarginUsdt: Math.round(cumMargin * 100) / 100,
      triggerPrice,
      avgPriceAfter: avgPrice,
      tpPriceAfter: tpCalc.tpPrice,
    });
  }

  return {
    steps,
    totalMarginUsdt: Math.round(cumMargin * 100) / 100,
    totalNotionalUsdt: Math.round(cumMargin * effLev * 100) / 100,
  };
}

/**
 * Pure non-lookahead ZigZag wave swing extraction.
 * - Confirms HIGH when price pulls back >= minWavePct.
 * - Confirms LOW when price bounces >= minWavePct.
 * - Latest forming pivot confirms faster at max(0.35%, minWavePct * 0.6).
 * - Guarantees strictly increasing indices and alternating HIGH/LOW sides.
 */
function runZigZag(candles: Candle[], minWavePct: number): WavePoint[] {
  if (candles.length < 3) return [];
  const revPct = Math.max(0.15, minWavePct);
  const fastTailPct = Math.max(0.35, revPct * 0.6);

  let dir: 'UP' | 'DOWN' | null = null;
  let extHighIdx = 0;
  let extHigh = candles[0].high;
  let extLowIdx = 0;
  let extLow = candles[0].low;
  const points: WavePoint[] = [];

  const pushPoint = (pt: WavePoint) => {
    const prev = points[points.length - 1];
    if (!prev) {
      points.push(pt);
      return;
    }
    if (pt.side === prev.side) {
      const better = pt.side === 'HIGH' ? pt.price >= prev.price : pt.price <= prev.price;
      if (better) points[points.length - 1] = pt;
      return;
    }
    if (pt.index <= prev.index) return;
    points.push(pt);
  };

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    if (c.high <= 0 || c.low <= 0) continue;

    if (dir === null) {
      if (c.high > extHigh) {
        extHigh = c.high;
        extHighIdx = i;
      }
      if (c.low < extLow) {
        extLow = c.low;
        extLowIdx = i;
      }
      const upPct = extLow > 0 ? ((c.high - extLow) / extLow) * 100 : 0;
      const dnPct = extHigh > 0 ? ((extHigh - c.low) / extHigh) * 100 : 0;
      if (upPct >= revPct && upPct >= dnPct) {
        dir = 'UP';
        pushPoint({ index: extLowIdx, time: candles[extLowIdx].time, price: extLow, side: 'LOW' });
        extHigh = c.high;
        extHighIdx = i;
      } else if (dnPct >= revPct) {
        dir = 'DOWN';
        pushPoint({ index: extHighIdx, time: candles[extHighIdx].time, price: extHigh, side: 'HIGH' });
        extLow = c.low;
        extLowIdx = i;
      }
      continue;
    }

    if (dir === 'UP') {
      if (c.high >= extHigh) {
        extHigh = c.high;
        extHighIdx = i;
      }
      const dropPct = extHigh > 0 ? ((extHigh - c.low) / extHigh) * 100 : 0;
      if (dropPct >= revPct && i > extHighIdx) {
        pushPoint({ index: extHighIdx, time: candles[extHighIdx].time, price: extHigh, side: 'HIGH' });
        dir = 'DOWN';
        extLow = c.low;
        extLowIdx = i;
      }
    } else {
      if (c.low <= extLow) {
        extLow = c.low;
        extLowIdx = i;
      }
      const risePct = extLow > 0 ? ((c.high - extLow) / extLow) * 100 : 0;
      if (risePct >= revPct && i > extLowIdx) {
        pushPoint({ index: extLowIdx, time: candles[extLowIdx].time, price: extLow, side: 'LOW' });
        dir = 'UP';
        extHigh = c.high;
        extHighIdx = i;
      }
    }
  }

  // Faster confirmation for the latest fresh reversal (60% of minWavePct, min 0.35%)
  const lastCandle = candles[candles.length - 1];
  const lastIdx = points[points.length - 1]?.index ?? -1;
  if (dir === 'UP' && extHighIdx > lastIdx) {
    const tailDrop = extHigh > 0 ? ((extHigh - lastCandle.low) / extHigh) * 100 : 0;
    if (tailDrop >= fastTailPct) {
      pushPoint({ index: extHighIdx, time: candles[extHighIdx].time, price: extHigh, side: 'HIGH' });
      if (candles.length - 1 > extHighIdx && extLowIdx > extHighIdx) {
        pushPoint({ index: extLowIdx, time: candles[extLowIdx].time, price: extLow, side: 'LOW' });
      }
    } else {
      pushPoint({ index: extHighIdx, time: candles[extHighIdx].time, price: extHigh, side: 'HIGH' });
    }
  } else if (dir === 'DOWN' && extLowIdx > lastIdx) {
    const tailRise = extLow > 0 ? ((lastCandle.high - extLow) / extLow) * 100 : 0;
    if (tailRise >= fastTailPct) {
      pushPoint({ index: extLowIdx, time: candles[extLowIdx].time, price: extLow, side: 'LOW' });
      if (candles.length - 1 > extLowIdx && extHighIdx > extLowIdx) {
        pushPoint({ index: extHighIdx, time: candles[extHighIdx].time, price: extHigh, side: 'HIGH' });
      }
    } else {
      pushPoint({ index: extLowIdx, time: candles[extLowIdx].time, price: extLow, side: 'LOW' });
    }
  }

  return points;
}

export function extractWaveSwings(candles: Candle[], minWavePct: number): WavePoint[] {
  let pts = runZigZag(candles, minWavePct);
  if (pts.length < 3) {
    const fallbackPct = Math.max(0.45, minWavePct * 0.65);
    if (fallbackPct < minWavePct) {
      pts = runZigZag(candles, fallbackPct);
    }
  }
  return pts;
}

export const buildWavePoints = extractWaveSwings;

export function measureRulerPct(params: {
  candle: Candle;
  levelPrice: number;
  levelSide: 'HIGH' | 'LOW';
  mode: RulerMeasureMode;
  minImpulsePct?: number;
}): number {
  const { candle, levelPrice, levelSide, mode, minImpulsePct = 1.0 } = params;
  if (levelPrice <= 0) return 0;

  if (mode === 'full_candle') {
    const minOutPct = Math.max(0.25, minImpulsePct * 0.35);
    const extPct =
      levelSide === 'HIGH'
        ? candle.high > levelPrice
          ? ((candle.high - levelPrice) / levelPrice) * 100
          : 0
        : candle.low < levelPrice
        ? ((levelPrice - candle.low) / levelPrice) * 100
        : 0;
    if (extPct < minOutPct) return 0;
    return candle.low > 0 ? ((candle.high - candle.low) / candle.low) * 100 : 0;
  }

  if (levelSide === 'HIGH') {
    const target = mode === 'level_to_close' ? candle.close : candle.high;
    return target > levelPrice ? ((target - levelPrice) / levelPrice) * 100 : 0;
  }
  const target = mode === 'level_to_close' ? candle.close : candle.low;
  return target < levelPrice ? ((levelPrice - target) / levelPrice) * 100 : 0;
}

export function resolveTradeSide(
  levelSide: 'HIGH' | 'LOW',
  direction: TradeDirectionMode
): 'LONG' | 'SHORT' {
  if (direction === 'rebound') {
    return levelSide === 'HIGH' ? 'SHORT' : 'LONG';
  }
  return levelSide === 'HIGH' ? 'LONG' : 'SHORT';
}

export function analyzeWavesAndLevels(
  candles: Candle[],
  options: {
    preset: WavePreset;
    customWaveMinPct?: number;
    entryOffsetPct: number;
    takeProfitPct: number;
    stopLossPct?: number;
    rulerMode: RulerMeasureMode;
    tradeDirection: TradeDirectionMode;
    includeFormingCandle?: boolean;
  }
): WaveAnalysisResult {
  const presetCfg = WAVE_PRESETS[options.preset];
  const minWavePct = getEffectiveWaveMinPct(options.preset, options.customWaveMinPct);
  const mergePct = presetCfg.mergePct;
  const maxLevels = presetCfg.maxLevels;
  const minImpulsePct = Math.max(0.1, options.entryOffsetPct);

  const empty: WaveAnalysisResult = {
    waves: [],
    levels: [],
    activeLevels: [],
    memoryLevels: [],
    brokenLevels: [],
    signals: [],
    tpCount: 0,
    slCount: 0,
    winRatePct: 0,
    nearestHigh: null,
    nearestLow: null,
  };
  if (candles.length < 6) return empty;

  const lastPrice = candles[candles.length - 1].close;
  const closedEndIdx = candles.length - 2;
  const scanEndIdx = options.includeFormingCandle ? candles.length - 1 : closedEndIdx;
  const waves = extractWaveSwings(candles, minWavePct);

  // Use confirmed swings (ignore the live forming candle tip)
  const confirmedWaves = waves.filter((w) => w.index < candles.length - 1);

  // 1. Merge close touches keeping price ANCHORED to the FIRST touch
  type RawLevel = {
    side: 'HIGH' | 'LOW';
    price: number;
    startIndex: number;
    startTime: number;
    lastTouchIndex: number;
    touches: number;
    broken: boolean;
    brokenAtIndex?: number;
  };
  const rawLevels: RawLevel[] = [];

  for (const p of confirmedWaves) {
    let matched: RawLevel | null = null;
    for (const lv of rawLevels) {
      if (lv.side !== p.side || lv.broken) continue;
      const diffPct = Math.abs((p.price - lv.price) / lv.price) * 100;
      if (diffPct <= mergePct) {
        matched = lv;
        break;
      }
    }
    if (matched) {
      matched.touches += 1;
      matched.lastTouchIndex = Math.max(matched.lastTouchIndex, p.index);
    } else {
      const nl: RawLevel = {
        side: p.side,
        price: p.price,
        startIndex: p.index,
        startTime: p.time,
        lastTouchIndex: p.index,
        touches: 1,
        broken: false,
      };
      // Evaluate breakout strictly starting at startIndex + 2
      for (let j = nl.startIndex + 2; j <= closedEndIdx; j++) {
        const c = candles[j];
        if (nl.side === 'LOW') {
          if (c.close <= nl.price * (1 - 0.0012) || c.low <= nl.price * (1 - 0.0055)) {
            nl.broken = true;
            nl.brokenAtIndex = j;
            break;
          }
        } else {
          if (c.close >= nl.price * (1 + 0.0012) || c.high >= nl.price * (1 + 0.0055)) {
            nl.broken = true;
            nl.brokenAtIndex = j;
            break;
          }
        }
      }
      rawLevels.push(nl);
    }
  }

  // 2. Cluster merging — keep ONLY the outer boundary!
  const clusterGapPct = clamp(Math.max(minWavePct * 1.15, minImpulsePct * 0.75), 0.85, 3.6);
  const maxClusterSpanPct = clusterGapPct * 2.8;

  const mergeActiveCluster = (items: RawLevel[], side: 'HIGH' | 'LOW'): RawLevel[] => {
    if (items.length <= 1) return items;
    const sorted = [...items].sort((a, b) => a.price - b.price);
    const groups: RawLevel[][] = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i++) {
      const g = groups[groups.length - 1];
      const prev = g[g.length - 1];
      const base = g[0];
      const gap = Math.abs((sorted[i].price - prev.price) / prev.price) * 100;
      const span = Math.abs((sorted[i].price - base.price) / base.price) * 100;
      if (gap <= clusterGapPct && span <= maxClusterSpanPct) {
        g.push(sorted[i]);
      } else {
        groups.push([sorted[i]]);
      }
    }
    return groups.map((g) => {
      if (g.length === 1) return g[0];
      const outer = side === 'HIGH' ? g[g.length - 1] : g[0];
      const totalTouches = g.reduce((acc, x) => acc + x.touches, 0);
      const earliest = g.reduce((acc, x) => (x.startIndex < acc.startIndex ? x : acc), g[0]);
      return {
        ...outer,
        touches: Math.max(outer.touches, totalTouches),
        startIndex: Math.min(outer.startIndex, earliest.startIndex),
        startTime: Math.min(outer.startTime, earliest.startTime),
      };
    });
  };

  let activeHighs = mergeActiveCluster(
    rawLevels.filter((l) => !l.broken && l.side === 'HIGH'),
    'HIGH'
  );
  let activeLows = mergeActiveCluster(
    rawLevels.filter((l) => !l.broken && l.side === 'LOW'),
    'LOW'
  );

  // Merge broken levels in a 24-bar window (outer edge only) and drop inner ones inside live clusters
  const rawBroken = rawLevels.filter((l) => l.broken);
  const mergedBroken: RawLevel[] = [];
  for (const side of ['HIGH', 'LOW'] as const) {
    const arr = rawBroken
      .filter((l) => l.side === side)
      .sort((a, b) => (a.brokenAtIndex ?? 0) - (b.brokenAtIndex ?? 0));
    for (const lv of arr) {
      const match = mergedBroken.find(
        (x) =>
          x.side === side &&
          Math.abs((x.brokenAtIndex ?? 0) - (lv.brokenAtIndex ?? 0)) <= 24 &&
          Math.abs((x.price - lv.price) / lv.price) * 100 <= clusterGapPct
      );
      if (match) {
        const take = side === 'HIGH' ? lv.price > match.price : lv.price < match.price;
        if (take) {
          match.price = lv.price;
          match.startIndex = Math.min(match.startIndex, lv.startIndex);
          match.startTime = Math.min(match.startTime, lv.startTime);
          match.brokenAtIndex = lv.brokenAtIndex;
        }
        match.touches += lv.touches;
      } else {
        mergedBroken.push({ ...lv });
      }
    }
  }

  const filteredBroken = mergedBroken.filter((b) => {
    if (b.side === 'HIGH') {
      return !activeHighs.some(
        (a) => a.price > b.price && ((a.price - b.price) / b.price) * 100 <= maxClusterSpanPct
      );
    }
    return !activeLows.some(
      (a) => a.price < b.price && ((b.price - a.price) / b.price) * 100 <= maxClusterSpanPct
    );
  });

  // 3. Side balance fallback when no unbroken level exists on a side
  const pickFallbackExtreme = (side: 'LOW' | 'HIGH'): RawLevel | null => {
    const buildFrom = (start: number): RawLevel | null => {
      let bestIdx = -1;
      let bestPrice = side === 'LOW' ? Infinity : -Infinity;
      for (let i = Math.max(0, start); i <= closedEndIdx; i++) {
        const c = candles[i];
        if (side === 'LOW' && c.low < lastPrice && c.low < bestPrice) {
          bestPrice = c.low;
          bestIdx = i;
        } else if (side === 'HIGH' && c.high > lastPrice && c.high > bestPrice) {
          bestPrice = c.high;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) return null;
      const bouncePct =
        side === 'LOW'
          ? ((lastPrice - bestPrice) / bestPrice) * 100
          : ((bestPrice - lastPrice) / bestPrice) * 100;
      if (bouncePct < 0.08) return null;
      return {
        side,
        price: bestPrice,
        startIndex: bestIdx,
        startTime: candles[bestIdx].time,
        lastTouchIndex: bestIdx,
        touches: 1,
        broken: false,
      };
    };
    return buildFrom(candles.length - 60) ?? buildFrom(0);
  };

  if (!activeLows.some((l) => l.price <= lastPrice * 1.001)) {
    const fbLow = pickFallbackExtreme('LOW');
    if (fbLow) activeLows = [fbLow, ...activeLows];
  }
  if (!activeHighs.some((l) => l.price >= lastPrice * 0.999)) {
    const fbHigh = pickFallbackExtreme('HIGH');
    if (fbHigh) activeHighs = [fbHigh, ...activeHighs];
  }

  // 4. Primary levels per side + up to 3 distant memory levels per side
  const primaryPerSide = Math.max(2, Math.floor(maxLevels * 0.35));
  const sortDist = (arr: RawLevel[]) =>
    [...arr].sort(
      (a, b) =>
        Math.abs((a.price - lastPrice) / Math.max(1e-12, lastPrice)) -
        Math.abs((b.price - lastPrice) / Math.max(1e-12, lastPrice))
    );

  const toLevel = (rl: RawLevel, isMemory = false): WaveLevel => ({
    id: `WL-${rl.side}-${rl.startTime}`,
    side: rl.side,
    price: rl.price,
    startIndex: rl.startIndex,
    startTime: rl.startTime,
    lastTouchIndex: rl.lastTouchIndex,
    touches: Math.max(1, rl.touches),
    broken: rl.broken,
    brokenAtIndex: rl.brokenAtIndex,
    isMemory,
    distancePct: lastPrice > 0 ? ((rl.price - lastPrice) / lastPrice) * 100 : 0,
  });

  const sortedHighs = sortDist(activeHighs);
  const sortedLows = sortDist(activeLows);

  const activeLevels: WaveLevel[] = [
    ...sortedHighs.slice(0, primaryPerSide).map((l) => toLevel(l, false)),
    ...sortedLows.slice(0, primaryPerSide).map((l) => toLevel(l, false)),
  ];
  const memoryLevels: WaveLevel[] = [
    ...sortedHighs.slice(primaryPerSide, primaryPerSide + 3).map((l) => toLevel(l, true)),
    ...sortedLows.slice(primaryPerSide, primaryPerSide + 3).map((l) => toLevel(l, true)),
  ];
  const brokenLevels: WaveLevel[] = filteredBroken
    .sort((a, b) => (b.brokenAtIndex ?? 0) - (a.brokenAtIndex ?? 0))
    .slice(0, 14)
    .map((l) => toLevel(l, false));

  const allEvalLevels = [...activeLevels, ...memoryLevels, ...brokenLevels];

  // 5. Ruler breakout signal scan (bars 2..scanEndIdx, min 2-bar spacing between signals)
  const signals: WaveBreakoutSignal[] = [];
  let lastSignalBar = -99;

  for (let i = 2; i <= scanEndIdx; i++) {
    if (i - lastSignalBar < 2) continue;
    const prev = candles[i - 1];
    const cur = candles[i];

    let bestSig: WaveBreakoutSignal | null = null;
    for (const lv of allEvalLevels) {
      if (lv.startIndex >= i - 1) continue;
      if (lv.broken && lv.brokenAtIndex !== undefined && lv.brokenAtIndex < i) continue;

      const isBreakDown =
        lv.side === 'LOW' &&
        (prev.close >= lv.price * 0.998 || cur.open >= lv.price * 0.999) &&
        cur.low < lv.price;
      const isBreakUp =
        lv.side === 'HIGH' &&
        (prev.close <= lv.price * 1.002 || cur.open <= lv.price * 1.001) &&
        cur.high > lv.price;

      if (!isBreakDown && !isBreakUp) continue;

      const measuredPct = measureRulerPct({
        candle: cur,
        levelPrice: lv.price,
        levelSide: lv.side,
        mode: options.rulerMode,
        minImpulsePct,
      });
      if (measuredPct < minImpulsePct) continue;

      const tradeSide = resolveTradeSide(lv.side, options.tradeDirection);
      let entryPrice: number;
      if (options.rulerMode === 'level_to_close') {
        entryPrice = cur.close;
      } else if (lv.side === 'LOW') {
        const thresh = lv.price * (1 - minImpulsePct / 100);
        entryPrice = Math.max(cur.low, Math.min(lv.price, thresh));
      } else {
        const thresh = lv.price * (1 + minImpulsePct / 100);
        entryPrice = Math.min(cur.high, Math.max(lv.price, thresh));
      }

      const tpCalc = clampTpBeforeLevel({
        tradeSide,
        direction: options.tradeDirection,
        levelPrice: lv.price,
        entryPrice,
        takeProfitPct: options.takeProfitPct,
      });
      const tpPrice = tpCalc.tpPrice;
      const slPct = options.stopLossPct && options.stopLossPct > 0 ? options.stopLossPct : 0;
      const slPrice =
        slPct > 0
          ? tradeSide === 'LONG'
            ? entryPrice * (1 - slPct / 100)
            : entryPrice * (1 + slPct / 100)
          : 0;

      let outcome: 'TP' | 'SL' | 'OPEN' = 'OPEN';
      for (let k = i + 1; k < candles.length; k++) {
        const fc = candles[k];
        if (tradeSide === 'LONG') {
          if (fc.high >= tpPrice) {
            outcome = 'TP';
            break;
          }
          if (slPrice > 0 && fc.low <= slPrice) {
            outcome = 'SL';
            break;
          }
        } else {
          if (fc.low <= tpPrice) {
            outcome = 'TP';
            break;
          }
          if (slPrice > 0 && fc.high >= slPrice) {
            outcome = 'SL';
            break;
          }
        }
      }

      const candidate: WaveBreakoutSignal = {
        id: `WSIG-${lv.side}-${lv.startTime}-${cur.time}`,
        candleIndex: i,
        time: cur.time,
        levelId: lv.id,
        levelPrice: lv.price,
        levelSide: lv.side,
        tradeSide,
        entryPrice,
        measuredPct,
        tpPrice,
        effectiveTpPct: tpCalc.effectiveTpPct,
        cappedByLevel: tpCalc.cappedByLevel,
        outcome,
      };
      if (!bestSig || candidate.measuredPct > bestSig.measuredPct) {
        bestSig = candidate;
      }
    }

    if (bestSig) {
      signals.push(bestSig);
      lastSignalBar = i;
    }
  }

  const nearestHigh =
    [...activeLevels, ...memoryLevels]
      .filter((l) => l.side === 'HIGH' && l.price >= lastPrice * 0.999)
      .sort((a, b) => a.price - b.price)[0] ?? null;
  const nearestLow =
    [...activeLevels, ...memoryLevels]
      .filter((l) => l.side === 'LOW' && l.price <= lastPrice * 1.001)
      .sort((a, b) => b.price - a.price)[0] ?? null;

  signals.sort((a, b) => b.candleIndex - a.candleIndex);
  const tpCount = signals.filter((s) => s.outcome === 'TP').length;
  const slCount = signals.filter((s) => s.outcome === 'SL').length;
  const resolved = tpCount + slCount;
  const winRatePct = resolved > 0 ? Math.round((tpCount / resolved) * 100) : 0;

  return {
    waves,
    levels: [...activeLevels, ...memoryLevels, ...brokenLevels],
    activeLevels,
    memoryLevels,
    brokenLevels,
    signals,
    tpCount,
    slCount,
    winRatePct,
    nearestHigh,
    nearestLow,
  };
}
