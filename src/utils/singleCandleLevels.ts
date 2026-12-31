import type { Candle } from '../types/market';

export type SingleCandleStyle = 'quality' | 'active';

export interface SingleCandleLevel {
  id: string;
  side: 'HIGH' | 'LOW'; // HIGH = сопротивление (пробой вверх 1 свечой -> SHORT), LOW = поддержка (пробой вниз 1 свечой -> LONG)
  index: number; // Индекс ключевой свечи-основания
  time: number; // Время начала свечи-основания (ms)
  price: number; // Цена уровня
  touches: number; // Количество подтверждённых касаний/реакций
  departurePct: number; // Макс. отход цены от уровня до текущего подхода (%)
  ageBars: number; // Возраст уровня в свечах
  cleanWicks: boolean; // Не было ни одного прокола тенью до текущей свечи
  structureBacked?: boolean; // Уровень сформирован полкой после выраженной структуры/импульса
  quality: number; // Оценка качества уровня (0..100)
  distancePct: number; // Расстояние от текущей цены (%)
}

export interface SingleCandleBreakoutMatch {
  level: SingleCandleLevel;
  tradeSide: 'LONG' | 'SHORT';
  entryPrice: number;
  breakoutPartPct: number; // Часть свечи СТРОГО за уровнем (%)
  wholeCandlePct: number; // Вся свеча (для справки, %)
  tpPrice: number; // Тейк-профит перед уровнем (с учётом отступа 0.20%)
  expectedTpPct: number; // Ожидаемая дистанция до TP от цены входа (%)
  qualified: boolean;
}

export interface HistoricalSingleCandleSetup {
  id: string;
  candleIndex: number;
  time: number;
  levelIndex: number;
  levelTime: number;
  levelPrice: number;
  extremePrice: number;
  side: 'HIGH' | 'LOW'; // HIGH -> был пробой вверх (вход SHORT), LOW -> пробой вниз (вход LONG)
  breakoutPartPct: number;
  tpPrice: number;
  quality: number;
}

export interface SingleCandleDetectOptions {
  style?: SingleCandleStyle; // 'quality' = только крупные чистые уровни, 'active' = активный режим (A) с локальными уровнями
  minQuality?: number; // 0..95 (если не задан, берётся из style)
  maxLevelsPerSide?: number;
  leftBars?: number;
  rightBars?: number;
  requireFreshApproach?: boolean;
}

export const SINGLE_STYLE_PRESETS: Record<
  SingleCandleStyle,
  {
    label: string;
    shortLabel: string;
    leftBars: number;
    rightBars: number;
    minAgeBars: number;
    maxLevelsPerSide: number;
    defaultMinQuality: number;
    depMultiplier: number;
    depFloorPct: number;
    overlapTolPct: number;
    maxSignals: number;
  }
> = {
  quality: {
    label: 'Качественная',
    shortLabel: 'Качеств.',
    leftBars: 4,
    rightBars: 3,
    minAgeBars: 5,
    maxLevelsPerSide: 4,
    defaultMinQuality: 52,
    depMultiplier: 1.7,
    depFloorPct: 0.45,
    overlapTolPct: 0.5,
    maxSignals: 8,
  },
  active: {
    label: 'Активная (A)',
    shortLabel: 'Актив. A',
    leftBars: 2,
    rightBars: 1,
    minAgeBars: 2,
    maxLevelsPerSide: 10,
    defaultMinQuality: 28,
    depMultiplier: 0.7,
    depFloorPct: 0.15,
    overlapTolPct: 0.25,
    maxSignals: 16,
  },
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function computeMedianRangePct(candles: Candle[]): number {
  const ranges: number[] = [];
  for (const c of candles) {
    if (c.open > 0 && c.high >= c.low) {
      ranges.push(((c.high - c.low) / c.open) * 100);
    }
  }
  if (!ranges.length) return 0.3;
  ranges.sort((a, b) => a - b);
  return ranges[Math.floor(ranges.length / 2)] || 0.3;
}

interface RawPivot {
  index: number;
  time: number;
  price: number;
  side: 'HIGH' | 'LOW';
}

function findSwingPivots(
  candles: Candle[],
  leftBars: number,
  rightBars: number
): RawPivot[] {
  const pivots: RawPivot[] = [];
  const end = candles.length - rightBars;
  for (let i = leftBars; i < end; i++) {
    const c = candles[i];
    if (c.high <= 0 || c.low <= 0) continue;

    let isHigh = true;
    let isLow = true;
    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (candles[j].high > c.high) isHigh = false;
      if (candles[j].low < c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      pivots.push({ index: i, time: c.time, price: c.high, side: 'HIGH' });
    }
    if (isLow) {
      pivots.push({ index: i, time: c.time, price: c.low, side: 'LOW' });
    }
  }
  return pivots;
}

/**
 * Автоматически находит горизонтальные уровни по ЗАКРЫТЫМ свечам
 * (текущая живая свеча исключается, чтобы пробой не "стирал" сам уровень).
 *
 * Режимы:
 * - 'quality' (Качественная): крупные чистые уровни и мощные V-экстремумы (меньше уровней, выше надёжность)
 * - 'active' (Активная A): больше локальных уровней по тренду и внутри диапазона
 */
export function detectSingleCandleLevels(
  candles: Candle[],
  options: SingleCandleDetectOptions = {}
): SingleCandleLevel[] {
  const style: SingleCandleStyle = options.style === 'active' ? 'active' : 'quality';
  const preset = SINGLE_STYLE_PRESETS[style];

  const minBarsNeeded = style === 'active' ? 10 : 16;
  if (candles.length < minBarsNeeded) return [];

  const minQuality = options.minQuality ?? preset.defaultMinQuality;
  const maxLevelsPerSide = options.maxLevelsPerSide ?? preset.maxLevelsPerSide;
  const leftBars = options.leftBars ?? preset.leftBars;
  const rightBars = options.rightBars ?? preset.rightBars;
  const minAgeBars = preset.minAgeBars;
  const requireFreshApproach = options.requireFreshApproach ?? false;

  // Exclude live candle from level construction
  const history = candles.slice(0, candles.length - 1);
  const lastClosed = history[history.length - 1];
  const livePrice = candles[candles.length - 1]?.close ?? lastClosed.close;
  if (!lastClosed || livePrice <= 0) return [];

  const medRangePct = computeMedianRangePct(history);
  const touchTolPct = clamp(
    medRangePct * (style === 'active' ? 0.5 : 0.65),
    style === 'active' ? 0.08 : 0.12,
    0.35
  );
  // Strict non-overlap rule: any subsequent candle/wick poking past a level marks it «перекрыт» (broken)
  const closeBreakTolPct = style === 'active' ? 0.05 : 0.02;
  const maxMinorWickPct = style === 'active' ? 0.08 : 0.03;
  const minDeparturePct = Math.max(preset.depFloorPct, medRangePct * preset.depMultiplier);

  const pivots = findSwingPivots(history, leftBars, rightBars);
  if (!pivots.length) return [];

  const evalSide = (side: 'HIGH' | 'LOW'): SingleCandleLevel[] => {
    const sidePivots = pivots.filter((p) => p.side === side);
    const zones: Array<{
      anchor: RawPivot;
      members: RawPivot[];
    }> = [];

    for (const p of sidePivots) {
      let matched = false;
      for (const z of zones) {
        const diffPct = Math.abs((p.price - z.anchor.price) / z.anchor.price) * 100;
        if (diffPct <= touchTolPct) {
          z.members.push(p);
          if (
            (side === 'HIGH' && p.price > z.anchor.price) ||
            (side === 'LOW' && p.price < z.anchor.price)
          ) {
            z.anchor = p;
          }
          matched = true;
          break;
        }
      }
      if (!matched) {
        zones.push({ anchor: p, members: [p] });
      }
    }

    const levels: SingleCandleLevel[] = [];

    for (const z of zones) {
      const lvPrice = z.anchor.price;
      const firstIdx = Math.min(...z.members.map((m) => m.index));
      const ageBars = history.length - 1 - firstIdx;
      if (ageBars < minAgeBars) continue;

      // Previous closed candle must sit on the unbroken side (strictly 1-candle breakout rule)
      if (side === 'HIGH' && lastClosed.close > lvPrice * (1 + closeBreakTolPct / 100)) {
        continue;
      }
      if (side === 'LOW' && lastClosed.close < lvPrice * (1 - closeBreakTolPct / 100)) {
        continue;
      }

      let broken = false;
      let cleanWicks = true;
      let maxDeparturePct = 0;

      for (let j = firstIdx + 1; j < history.length; j++) {
        const c = history[j];
        if (side === 'HIGH') {
          if (c.close > lvPrice * (1 + closeBreakTolPct / 100)) {
            broken = true;
            break;
          }
          if (c.high > lvPrice * (1 + maxMinorWickPct / 100)) {
            broken = true;
            break;
          }
          if (c.high > lvPrice * (1 + 0.0005)) {
            cleanWicks = false;
          }
          const dep = ((lvPrice - c.low) / lvPrice) * 100;
          if (dep > maxDeparturePct) maxDeparturePct = dep;
        } else {
          if (c.close < lvPrice * (1 - closeBreakTolPct / 100)) {
            broken = true;
            break;
          }
          if (c.low < lvPrice * (1 - maxMinorWickPct / 100)) {
            broken = true;
            break;
          }
          if (c.low < lvPrice * (1 - 0.0005)) {
            cleanWicks = false;
          }
          const dep = ((c.high - lvPrice) / lvPrice) * 100;
          if (dep > maxDeparturePct) maxDeparturePct = dep;
        }
      }

      if (broken) continue;
      if (maxDeparturePct < minDeparturePct * 0.6) continue;

      // Count distinct reaction touches across history
      let touches = z.members.length;
      let lastTouchIdx = -10;
      const memberIdxSet = new Set(z.members.map((m) => m.index));
      const touchGap = style === 'active' ? 2 : 3;
      for (let j = 0; j < history.length - 1; j++) {
        if (memberIdxSet.has(j)) {
          lastTouchIdx = j;
          continue;
        }
        if (j - lastTouchIdx < touchGap) continue;
        const c = history[j];
        const testPrice = side === 'HIGH' ? c.high : c.low;
        const distPct = Math.abs((testPrice - lvPrice) / lvPrice) * 100;
        const respected = side === 'HIGH' ? c.close <= lvPrice : c.close >= lvPrice;
        if (distPct <= touchTolPct && respected) {
          touches += 1;
          lastTouchIdx = j;
        }
      }

      if (requireFreshApproach) {
        const approached =
          side === 'HIGH'
            ? lastClosed.low <= lvPrice * (1 + 0.001)
            : lastClosed.high >= lvPrice * (1 - 0.001);
        if (!approached) continue;
      }

      // Structure-backed shelf check («структура» -> импульс -> полка -> уровень):
      // For a LOW shelf, check for a strong preceding upward structure/impulse;
      // for a HIGH shelf, check for a strong preceding downward structure/impulse.
      const preStart = Math.max(0, firstIdx - 18);
      let incomingImpulsePct = 0;
      if (firstIdx - preStart >= 3) {
        if (side === 'LOW') {
          let priorLow = Infinity;
          for (let j = preStart; j < firstIdx; j++) {
            if (history[j].low > 0 && history[j].low < priorLow) priorLow = history[j].low;
          }
          if (priorLow < Infinity && priorLow < lvPrice) {
            incomingImpulsePct = ((lvPrice - priorLow) / priorLow) * 100;
          }
        } else {
          let priorHigh = 0;
          for (let j = preStart; j < firstIdx; j++) {
            if (history[j].high > priorHigh) priorHigh = history[j].high;
          }
          if (priorHigh > lvPrice) {
            incomingImpulsePct = ((priorHigh - lvPrice) / priorHigh) * 100;
          }
        }
      }
      const structureBacked =
        incomingImpulsePct >= Math.max(1.2, minDeparturePct * 2.2);

      // Quality Score (0..100):
      // Rewards multi-touch shelves, structure-backed consolidation floors/ceilings,
      // AND major sharp V-spike extremes with huge departure
      const touchScore = touches >= 3 ? 34 : touches === 2 ? 25 : 14;
      const cleanScore = cleanWicks ? 26 : 14;
      const depRatio = maxDeparturePct / Math.max(0.18, minDeparturePct);
      const vSpikeBonus = touches === 1 && maxDeparturePct >= minDeparturePct * 3.2 ? 12 : 0;
      const structureBonus = structureBacked ? 8 : 0;
      const depScore = Math.round(clamp(depRatio * 9 + vSpikeBonus, 6, 30));
      const ageScore = ageBars >= 20 ? 15 : ageBars >= 10 ? 11 : ageBars >= 5 ? 7 : 4;
      const quality = Math.round(
        clamp(touchScore + cleanScore + depScore + ageScore + structureBonus, 0, 100)
      );

      if (quality < minQuality) continue;

      const anchorBar = history[firstIdx];
      levels.push({
        id: `SC-${style}-${side}-${anchorBar.time}`,
        side,
        index: firstIdx,
        time: anchorBar.time,
        price: lvPrice,
        touches,
        departurePct: Math.round(maxDeparturePct * 100) / 100,
        ageBars,
        cleanWicks,
        structureBacked,
        quality,
        distancePct: ((lvPrice - livePrice) / livePrice) * 100,
      });
    }

    // Deduplicate stacked/overlapping levels on the same side:
    // keep the outermost unpierced level (higher HIGH / lower LOW), then highest quality
    levels.sort((a, b) =>
      side === 'HIGH'
        ? b.price - a.price || b.quality - a.quality
        : a.price - b.price || b.quality - a.quality
    );
    const deduped: SingleCandleLevel[] = [];
    for (const lv of levels) {
      const overlaps = deduped.some(
        (d) => Math.abs((d.price - lv.price) / lv.price) * 100 <= preset.overlapTolPct
      );
      if (!overlaps) deduped.push(lv);
    }

    // Sort nearest to live price first
    deduped.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));
    return deduped.slice(0, maxLevelsPerSide);
  };

  return [...evalSide('HIGH'), ...evalSide('LOW')];
}

/**
 * Проверяет СТРОГО пробой уровня 1 свечой:
 * - Свеча открылась до уровня и прошла >= minBreakPct СТРОГО ЗА уровнем
 * - Верхнего жёсткого лимита на длину свечи нет: чем длиннее пробойная свеча, тем охотнее бот входит (с TP перед уровнем на tpBufferPct, по умолчанию 0.20%)
 */
export function evaluateSingleCandleBreakout(params: {
  candles: Candle[];
  levels: SingleCandleLevel[];
  livePrice: number;
  minBreakPct: number;
  tpBufferPct: number;
  directionMode: 'dip_long' | 'pump_short' | 'contrarian';
}): SingleCandleBreakoutMatch[] {
  const { candles, levels, livePrice, minBreakPct, tpBufferPct, directionMode } = params;
  if (candles.length < 3 || !levels.length || livePrice <= 0) return [];

  const liveCandle = candles[candles.length - 1];
  const prevClosed = candles[candles.length - 2];
  if (!liveCandle || !prevClosed) return [];

  const matches: SingleCandleBreakoutMatch[] = [];

  for (const lv of levels) {
    if (lv.side === 'HIGH') {
      if (directionMode === 'dip_long') continue;
      if (liveCandle.open > lv.price * 1.0008) continue;
      if (prevClosed.close > lv.price * 1.0008) continue;
      if (livePrice <= lv.price) continue;

      const breakoutPartPct = ((livePrice - lv.price) / lv.price) * 100;
      if (breakoutPartPct < minBreakPct) continue;

      const wholeCandlePct =
        liveCandle.open > 0
          ? ((livePrice - liveCandle.open) / liveCandle.open) * 100
          : breakoutPartPct;
      const tpPrice = lv.price * (1 + tpBufferPct / 100);
      if (tpPrice >= livePrice) continue;
      const expectedTpPct = ((livePrice - tpPrice) / livePrice) * 100;
      if (expectedTpPct < 0.15) continue;

      matches.push({
        level: lv,
        tradeSide: 'SHORT',
        entryPrice: livePrice,
        breakoutPartPct,
        wholeCandlePct,
        tpPrice,
        expectedTpPct,
        qualified: true,
      });
    } else {
      if (directionMode === 'pump_short') continue;
      if (liveCandle.open < lv.price * 0.9992) continue;
      if (prevClosed.close < lv.price * 0.9992) continue;
      if (livePrice >= lv.price) continue;

      const breakoutPartPct = ((lv.price - livePrice) / lv.price) * 100;
      if (breakoutPartPct < minBreakPct) continue;

      const wholeCandlePct =
        liveCandle.open > 0
          ? ((liveCandle.open - livePrice) / liveCandle.open) * 100
          : breakoutPartPct;
      const tpPrice = lv.price * (1 - tpBufferPct / 100);
      if (tpPrice <= livePrice) continue;
      const expectedTpPct = ((tpPrice - livePrice) / livePrice) * 100;
      if (expectedTpPct < 0.15) continue;

      matches.push({
        level: lv,
        tradeSide: 'LONG',
        entryPrice: livePrice,
        breakoutPartPct,
        wholeCandlePct,
        tpPrice,
        expectedTpPct,
        qualified: true,
      });
    }
  }

  // Prefer biggest extension past level first (larger profit back to level), then highest quality
  matches.sort((a, b) => b.breakoutPartPct - a.breakoutPartPct || b.level.quality - a.level.quality);
  return matches;
}

/**
 * Находит исторические пробои 1 свечой для наглядной разметки кружками на графике.
 */
export function detectHistoricalSingleCandleSetups(
  candles: Candle[],
  options: {
    style?: SingleCandleStyle;
    minBreakPct: number;
    tpBufferPct: number;
    minQuality?: number;
    maxSignals?: number;
  }
): HistoricalSingleCandleSetup[] {
  const style: SingleCandleStyle = options.style === 'active' ? 'active' : 'quality';
  const preset = SINGLE_STYLE_PRESETS[style];
  if (candles.length < (style === 'active' ? 14 : 22)) return [];

  const minBreakPct = Math.max(0.15, options.minBreakPct);
  const tpBufferPct = Math.max(0.02, options.tpBufferPct);
  const minQuality = options.minQuality ?? preset.defaultMinQuality;
  const maxSignals = options.maxSignals ?? preset.maxSignals;

  const found: HistoricalSingleCandleSetup[] = [];
  const usedLevelTimes = new Set<string>();
  const lastClosedIdx = candles.length - 2;
  const startIdx = style === 'active' ? 10 : 16;

  for (let i = startIdx; i <= lastClosedIdx; i++) {
    const bar = candles[i];
    const windowStart = Math.max(0, i - (style === 'active' ? 50 : 120));
    const slice = candles.slice(windowStart, i + 1);
    const levels = detectSingleCandleLevels(slice, {
      style,
      minQuality,
      maxLevelsPerSide: style === 'active' ? 8 : 4,
      leftBars: preset.leftBars,
      rightBars: preset.rightBars,
    });

    for (const lv of levels) {
      const lvKey = `${lv.side}:${lv.time}`;
      if (usedLevelTimes.has(lvKey)) continue;

      if (lv.side === 'HIGH') {
        if (bar.open > lv.price * 1.0008) continue;
        const extPct = ((bar.high - lv.price) / lv.price) * 100;
        if (extPct < minBreakPct) continue;
        const tpPrice = lv.price * (1 + tpBufferPct / 100);
        if (tpPrice >= bar.high) continue;
        usedLevelTimes.add(lvKey);
        found.push({
          id: `HSC-H-${bar.time}`,
          candleIndex: i,
          time: bar.time,
          levelIndex: windowStart + lv.index,
          levelTime: lv.time,
          levelPrice: lv.price,
          extremePrice: bar.high,
          side: 'HIGH',
          breakoutPartPct: extPct,
          tpPrice,
          quality: lv.quality,
        });
        break;
      } else {
        if (bar.open < lv.price * 0.9992) continue;
        const extPct = ((lv.price - bar.low) / lv.price) * 100;
        if (extPct < minBreakPct) continue;
        const tpPrice = lv.price * (1 - tpBufferPct / 100);
        if (tpPrice <= bar.low) continue;
        usedLevelTimes.add(lvKey);
        found.push({
          id: `HSC-L-${bar.time}`,
          candleIndex: i,
          time: bar.time,
          levelIndex: windowStart + lv.index,
          levelTime: lv.time,
          levelPrice: lv.price,
          extremePrice: bar.low,
          side: 'LOW',
          breakoutPartPct: extPct,
          tpPrice,
          quality: lv.quality,
        });
        break;
      }
    }
  }

  return found.slice(-maxSignals);
}
