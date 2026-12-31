import type {
  DepthMode,
  ExchangeBook,
  ExchangeId,
  OrderLevel,
  ProcessedLevel,
  SpreadOpportunity,
} from '../types/market';

export function getPriceDecimals(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 10000) return 1;
  if (price >= 1000) return 2;
  if (price >= 100) return 2;
  if (price >= 10) return 3;
  if (price >= 1) return 4;
  if (price >= 0.05) return 5;
  return 6;
}

export function getDecimalsForStep(step: number, refPrice: number): number {
  if (step <= 0) return getPriceDecimals(refPrice);
  const str = step.toString();
  if (str.includes('e-')) {
    return Number(str.split('e-')[1]) || 6;
  }
  const idx = str.indexOf('.');
  return idx === -1 ? 0 : str.length - idx - 1;
}

export function formatPrice(value: number, refPrice?: number, tickStep = 0): string {
  if (!Number.isFinite(value)) return '—';
  const ref = refPrice ?? value;
  const decimals = tickStep > 0 ? getDecimalsForStep(tickStep, ref) : getPriceDecimals(ref);
  return value.toLocaleString('ru-RU', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000000) return `${(value / 1000000).toFixed(2)}М`;
  if (value >= 10000) return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  if (value >= 100) return value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value >= 1) return value.toLocaleString('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  if (value >= 0.01) return value.toLocaleString('ru-RU', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  return value.toLocaleString('ru-RU', { minimumFractionDigits: 5, maximumFractionDigits: 5 });
}

export function formatUsd(value: number, compact = true): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (compact) {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}М`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}К`;
    if (abs >= 1_000) return `${sign}$${abs.toLocaleString('ru-RU', { maximumFractionDigits: 0 })}`;
  }
  if (abs >= 100) return `${sign}$${abs.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (abs >= 1) return `${sign}$${abs.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (abs >= 0.01) return `${sign}$${abs.toLocaleString('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 4 })}`;
  return `${sign}$${abs.toLocaleString('ru-RU', { minimumFractionDigits: 4, maximumFractionDigits: 6 })}`;
}

export function formatPct(value: number, digits = 3, withSign = false): string {
  if (!Number.isFinite(value)) return '—';
  const sign = withSign && value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

export function normalizeBookPrice(
  price: number,
  quote: 'USDT' | 'USD',
  normalizeUsdToUsdt: boolean,
  usdtUsdRate: number
): number {
  if (quote === 'USD' && normalizeUsdToUsdt && usdtUsdRate > 0) {
    return price / usdtUsdRate;
  }
  return price;
}

export function getNormalizedBook(
  book: ExchangeBook,
  _normalizeUsdToUsdt: boolean,
  _usdtUsdRate: number
): ExchangeBook {
  return book;
}

export function groupLevels(
  levels: OrderLevel[],
  side: 'bid' | 'ask',
  tickStep: number,
  maxLevels: number
): OrderLevel[] {
  if (tickStep <= 0) {
    return levels.slice(0, maxLevels);
  }
  const map = new Map<number, number>();
  const precision = Math.max(8, getDecimalsForStep(tickStep, levels[0]?.price ?? 1) + 2);
  for (const level of levels) {
    const rawBucket =
      side === 'bid'
        ? Math.floor(level.price / tickStep + 1e-12) * tickStep
        : Math.ceil(level.price / tickStep - 1e-12) * tickStep;
    const bucket = Number(rawBucket.toFixed(precision));
    map.set(bucket, (map.get(bucket) ?? 0) + level.size);
  }
  const grouped = Array.from(map.entries()).map(([price, size]) => ({ price, size }));
  grouped.sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price));
  return grouped.slice(0, maxLevels);
}

export function processOrderBookSide(
  levels: OrderLevel[],
  side: 'bid' | 'ask',
  tickStep: number,
  maxLevels: number,
  depthMode: DepthMode,
  wallThresholdUsd: number
): { rows: ProcessedLevel[]; totalSize: number; totalNotional: number } {
  const grouped = groupLevels(levels, side, tickStep, maxLevels);
  let cumSize = 0;
  let cumNotional = 0;
  const rows: ProcessedLevel[] = grouped.map((level) => {
    const notional = level.price * level.size;
    cumSize += level.size;
    cumNotional += notional;
    return {
      price: level.price,
      size: level.size,
      notional,
      cumSize,
      cumNotional,
      depthRatio: 0,
      isWall: wallThresholdUsd > 0 && notional >= wallThresholdUsd,
    };
  });

  const maxMetric =
    depthMode === 'cumulative'
      ? Math.max(1e-12, cumNotional)
      : Math.max(1e-12, ...rows.map((r) => r.notional));

  for (const row of rows) {
    row.depthRatio = Math.min(
      1,
      (depthMode === 'cumulative' ? row.cumNotional : row.notional) / maxMetric
    );
  }

  return { rows, totalSize: cumSize, totalNotional: cumNotional };
}

export interface BookSummary {
  exchange: ExchangeId;
  quote: 'USDT' | 'USD';
  bestBid: number;
  bestAsk: number;
  mid: number;
  innerSpreadAbs: number;
  innerSpreadPct: number;
  bidNotional: number;
  askNotional: number;
  imbalancePct: number; // 0..100 bid share
  latencyMs: number;
  error?: string;
}

export function summarizeBook(
  book: ExchangeBook,
  normalizeUsdToUsdt: boolean,
  usdtUsdRate: number
): BookSummary | null {
  if (book.error || !book.bids.length || !book.asks.length) return null;
  const norm = getNormalizedBook(book, normalizeUsdToUsdt, usdtUsdRate);
  const bestBid = norm.bids[0].price;
  const bestAsk = norm.asks[0].price;
  const mid = (bestBid + bestAsk) / 2;
  const innerSpreadAbs = Math.max(0, bestAsk - bestBid);
  const innerSpreadPct = mid > 0 ? (innerSpreadAbs / mid) * 100 : 0;
  const bidNotional = norm.bids.reduce((sum, l) => sum + l.price * l.size, 0);
  const askNotional = norm.asks.reduce((sum, l) => sum + l.price * l.size, 0);
  const totalNotional = bidNotional + askNotional;
  const imbalancePct = totalNotional > 0 ? (bidNotional / totalNotional) * 100 : 50;

  return {
    exchange: book.exchange,
    quote: book.quote,
    bestBid,
    bestAsk,
    mid,
    innerSpreadAbs,
    innerSpreadPct,
    bidNotional,
    askNotional,
    imbalancePct,
    latencyMs: book.latencyMs,
  };
}

export function computeSpreadOpportunities(
  books: ExchangeBook[],
  fees: Record<ExchangeId, number>,
  options: {
    normalizeUsdToUsdt: boolean;
    usdtUsdRate: number;
    includeUsdExchanges: boolean;
  }
): {
  best: SpreadOpportunity | null;
  opportunities: SpreadOpportunity[];
  matrix: Record<string, SpreadOpportunity>;
} {
  const validBooks = books
    .filter((b) => !b.error && b.bids.length > 0 && b.asks.length > 0)
    .filter((b) => options.includeUsdExchanges || b.quote === 'USDT')
    .map((b) => getNormalizedBook(b, options.normalizeUsdToUsdt, options.usdtUsdRate));

  const opportunities: SpreadOpportunity[] = [];
  const matrix: Record<string, SpreadOpportunity> = {};

  for (const buyBook of validBooks) {
    for (const sellBook of validBooks) {
      if (buyBook.exchange === sellBook.exchange) continue;
      const buyLevel = buyBook.asks[0];
      const sellLevel = sellBook.bids[0];
      if (!buyLevel || !sellLevel || buyLevel.price <= 0) continue;

      const grossDiff = sellLevel.price - buyLevel.price;
      const grossPct = (grossDiff / buyLevel.price) * 100;
      const feesPct = (fees[buyBook.exchange] ?? 0.1) + (fees[sellBook.exchange] ?? 0.1);
      const netPct = grossPct - feesPct;
      const netDiffPerUnit = sellLevel.price * (1 - (fees[sellBook.exchange] ?? 0.1) / 100) -
        buyLevel.price * (1 + (fees[buyBook.exchange] ?? 0.1) / 100);
      const maxInstantQty = Math.min(buyLevel.size, sellLevel.size);
      const maxInstantUsd = maxInstantQty * buyLevel.price;
      const maxInstantNetUsd = maxInstantQty * netDiffPerUnit;

      const opp: SpreadOpportunity = {
        buyExchange: buyBook.exchange,
        sellExchange: sellBook.exchange,
        buyPrice: buyLevel.price,
        sellPrice: sellLevel.price,
        buyQuote: 'USDT',
        sellQuote: 'USDT',
        grossDiff,
        grossPct,
        feesPct,
        netPct,
        netDiffPerUnit,
        buySizeAtTop: buyLevel.size,
        sellSizeAtTop: sellLevel.size,
        maxInstantQty,
        maxInstantUsd,
        maxInstantNetUsd,
      };
      opportunities.push(opp);
      matrix[`${buyBook.exchange}->${sellBook.exchange}`] = opp;
    }
  }

  opportunities.sort((a, b) => b.grossPct - a.grossPct);

  return {
    best: opportunities[0] ?? null,
    opportunities,
    matrix,
  };
}

export function buildConsolidatedBook(
  books: ExchangeBook[],
  options: {
    normalizeUsdToUsdt: boolean;
    usdtUsdRate: number;
    includeUsdExchanges: boolean;
    tickStep: number;
    maxLevels: number;
    depthMode: DepthMode;
    wallThresholdUsd: number;
  }
): { bids: ProcessedLevel[]; asks: ProcessedLevel[]; bestBid: number; bestAsk: number } {
  const validBooks = books
    .filter((b) => !b.error && b.bids.length > 0 && b.asks.length > 0)
    .filter((b) => options.includeUsdExchanges || b.quote === 'USDT')
    .map((b) => getNormalizedBook(b, options.normalizeUsdToUsdt, options.usdtUsdRate));

  const mergeSide = (side: 'bid' | 'ask'): ProcessedLevel[] => {
    const bucketMap = new Map<number, { size: number; sources: Set<ExchangeId> }>();
    const samplePrice = validBooks[0]?.bids[0]?.price ?? validBooks[0]?.asks[0]?.price ?? 1;
    const step = options.tickStep;
    const precision = step > 0 ? Math.max(8, getDecimalsForStep(step, samplePrice) + 2) : getPriceDecimals(samplePrice) + 2;

    for (const book of validBooks) {
      const levels = side === 'bid' ? book.bids : book.asks;
      for (const level of levels) {
        const keyPrice =
          step > 0
            ? Number(
                (
                  (side === 'bid'
                    ? Math.floor(level.price / step + 1e-12)
                    : Math.ceil(level.price / step - 1e-12)) * step
                ).toFixed(precision)
              )
            : Number(level.price.toFixed(precision));
        const existing = bucketMap.get(keyPrice);
        if (existing) {
          existing.size += level.size;
          existing.sources.add(book.exchange);
        } else {
          bucketMap.set(keyPrice, {
            size: level.size,
            sources: new Set([book.exchange]),
          });
        }
      }
    }

    const sorted = Array.from(bucketMap.entries())
      .map(([price, data]) => ({
        price,
        size: data.size,
        sources: Array.from(data.sources),
      }))
      .sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price))
      .slice(0, options.maxLevels);

    let cumSize = 0;
    let cumNotional = 0;
    const rows: ProcessedLevel[] = sorted.map((item) => {
      const notional = item.price * item.size;
      cumSize += item.size;
      cumNotional += notional;
      return {
        price: item.price,
        size: item.size,
        notional,
        cumSize,
        cumNotional,
        depthRatio: 0,
        isWall: options.wallThresholdUsd > 0 && notional >= options.wallThresholdUsd,
        sources: item.sources,
      };
    });

    const maxMetric =
      options.depthMode === 'cumulative'
        ? Math.max(1e-12, cumNotional)
        : Math.max(1e-12, ...rows.map((r) => r.notional));

    for (const row of rows) {
      row.depthRatio = Math.min(
        1,
        (options.depthMode === 'cumulative' ? row.cumNotional : row.notional) / maxMetric
      );
    }

    return rows;
  };

  const bids = mergeSide('bid');
  const asks = mergeSide('ask');
  return {
    bids,
    asks,
    bestBid: bids[0]?.price ?? 0,
    bestAsk: asks[0]?.price ?? 0,
  };
}

export interface VwapFillResult {
  requestedQty: number;
  filledQty: number;
  fillPct: number;
  avgPrice: number;
  topPrice: number;
  worstPrice: number;
  slippagePct: number;
  grossTotalUsd: number;
  levelsUsed: number;
}

export function walkOrderBook(levels: OrderLevel[], qty: number): VwapFillResult {
  if (!levels.length || qty <= 0) {
    return {
      requestedQty: qty,
      filledQty: 0,
      fillPct: 0,
      avgPrice: 0,
      topPrice: levels[0]?.price ?? 0,
      worstPrice: 0,
      slippagePct: 0,
      grossTotalUsd: 0,
      levelsUsed: 0,
    };
  }
  let remaining = qty;
  let filledQty = 0;
  let grossTotalUsd = 0;
  let worstPrice = levels[0].price;
  let levelsUsed = 0;

  for (const level of levels) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, level.size);
    filledQty += take;
    grossTotalUsd += take * level.price;
    worstPrice = level.price;
    remaining -= take;
    levelsUsed += 1;
  }

  const avgPrice = filledQty > 0 ? grossTotalUsd / filledQty : 0;
  const topPrice = levels[0].price;
  const slippagePct = topPrice > 0 ? Math.abs((avgPrice - topPrice) / topPrice) * 100 : 0;

  return {
    requestedQty: qty,
    filledQty,
    fillPct: qty > 0 ? (filledQty / qty) * 100 : 0,
    avgPrice,
    topPrice,
    worstPrice,
    slippagePct,
    grossTotalUsd,
    levelsUsed,
  };
}

export function walkOrderBookByUsd(levels: OrderLevel[], usdBudget: number): VwapFillResult {
  if (!levels.length || usdBudget <= 0) {
    return {
      requestedQty: 0,
      filledQty: 0,
      fillPct: 0,
      avgPrice: 0,
      topPrice: levels[0]?.price ?? 0,
      worstPrice: 0,
      slippagePct: 0,
      grossTotalUsd: 0,
      levelsUsed: 0,
    };
  }
  let remainingUsd = usdBudget;
  let filledQty = 0;
  let grossTotalUsd = 0;
  let worstPrice = levels[0].price;
  let levelsUsed = 0;

  for (const level of levels) {
    if (remainingUsd <= 0) break;
    const levelUsd = level.price * level.size;
    const takeUsd = Math.min(remainingUsd, levelUsd);
    const takeQty = takeUsd / level.price;
    filledQty += takeQty;
    grossTotalUsd += takeUsd;
    worstPrice = level.price;
    remainingUsd -= takeUsd;
    levelsUsed += 1;
  }

  const avgPrice = filledQty > 0 ? grossTotalUsd / filledQty : 0;
  const topPrice = levels[0].price;
  const slippagePct = topPrice > 0 ? Math.abs((avgPrice - topPrice) / topPrice) * 100 : 0;

  return {
    requestedQty: filledQty,
    filledQty,
    fillPct: usdBudget > 0 ? (grossTotalUsd / usdBudget) * 100 : 0,
    avgPrice,
    topPrice,
    worstPrice,
    slippagePct,
    grossTotalUsd,
    levelsUsed,
  };
}
