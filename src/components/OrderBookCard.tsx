import { ChevronLeft, ChevronRight, EyeOff, AlertTriangle } from 'lucide-react';
import { COLOR_PALETTES, EXCHANGE_MAP } from '../constants/exchanges';
import type { ExchangeBook, ExchangeId, ProcessedLevel, UserSettings } from '../types/market';
import {
  formatAmount,
  formatPct,
  formatPrice,
  formatUsd,
  getNormalizedBook,
  processOrderBookSide,
} from '../utils/spreadMath';

interface OrderBookCardProps {
  exchangeId: ExchangeId;
  book?: ExchangeBook;
  settings: UserSettings;
  usdtUsdRate: number;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  isBestBuy: boolean;
  isBestSell: boolean;
  onMove: (id: ExchangeId, direction: 'left' | 'right') => void;
  onHide: (id: ExchangeId) => void;
}

export function OrderBookCard({
  exchangeId,
  book,
  settings,
  usdtUsdRate,
  canMoveLeft,
  canMoveRight,
  isBestBuy,
  isBestSell,
  onMove,
  onHide,
}: OrderBookCardProps) {
  const meta = EXCHANGE_MAP[exchangeId];
  const palette = COLOR_PALETTES[settings.colorScheme];

  const densityRowClass =
    settings.density === 'compact'
      ? 'h-6'
      : settings.density === 'normal'
      ? 'h-7'
      : 'h-8';

  const fontSizeClass =
    settings.fontScale === 'xs'
      ? 'text-[11px]'
      : settings.fontScale === 'sm'
      ? 'text-xs'
      : settings.fontScale === 'md'
      ? 'text-[13px]'
      : 'text-sm';

  const hasData = book && !book.error && book.bids.length > 0 && book.asks.length > 0;
  const norm = hasData
    ? getNormalizedBook(book, settings.normalizeUsdToUsdt, usdtUsdRate)
    : null;

  const refPrice = norm ? (norm.bids[0].price + norm.asks[0].price) / 2 : 0;
  const asksData = norm
    ? processOrderBookSide(
        norm.asks,
        'ask',
        settings.tickStep,
        settings.depth,
        settings.depthMode,
        settings.wallThresholdUsd
      )
    : null;
  const bidsData = norm
    ? processOrderBookSide(
        norm.bids,
        'bid',
        settings.tickStep,
        settings.depth,
        settings.depthMode,
        settings.wallThresholdUsd
      )
    : null;

  const innerSpread = norm ? norm.asks[0].price - norm.bids[0].price : 0;
  const innerSpreadPct = refPrice > 0 ? (innerSpread / refPrice) * 100 : 0;

  const bidNotional = bidsData?.totalNotional ?? 0;
  const askNotional = asksData?.totalNotional ?? 0;
  const totalDepth = bidNotional + askNotional;
  const bidRatioPct = totalDepth > 0 ? (bidNotional / totalDepth) * 100 : 50;

  const quoteTag = book?.market === 'futures' ? 'USDT-M' : meta.quote;

  const showCols = {
    size: settings.columns.size,
    notional: settings.columns.notional,
    cumulative: settings.columns.cumulative,
    depthBar: settings.columns.depthBar,
  };

  const colCount =
    1 +
    (showCols.size ? 1 : 0) +
    (showCols.notional ? 1 : 0) +
    (showCols.cumulative ? 1 : 0);

  const gridTemplate =
    colCount === 1
      ? 'grid-cols-1'
      : colCount === 2
      ? 'grid-cols-2'
      : colCount === 3
      ? 'grid-cols-3'
      : 'grid-cols-4';

  const renderRow = (row: ProcessedLevel, side: 'bid' | 'ask', idx: number) => {
    const isAsk = side === 'ask';
    const textCls = isAsk ? palette.askText : palette.bidText;
    const barCls = isAsk ? palette.askBar : palette.bidBar;
    const wallCls =
      settings.highlightWalls && row.isWall
        ? isAsk
          ? palette.askWallBg
          : palette.bidWallBg
        : '';

    const sizeDisplay =
      settings.sizeUnit === 'base'
        ? formatAmount(row.size)
        : formatUsd(row.notional, true);

    return (
      <div
        key={`${side}-${row.price}-${idx}`}
        className={`relative grid ${gridTemplate} items-center gap-1 px-2.5 font-mono tabular-nums transition-colors hover:bg-slate-100/70 dark:hover:bg-white/[0.04] ${densityRowClass} ${fontSizeClass} ${wallCls}`}
      >
        {showCols.depthBar && (
          <span
            aria-hidden="true"
            style={{ width: `${Math.max(2, row.depthRatio * 100)}%` }}
            className={`pointer-events-none absolute inset-y-0 right-0 ${barCls}`}
          />
        )}
        <span className={`relative z-10 font-medium ${textCls}`}>
          {formatPrice(row.price, refPrice, settings.tickStep)}
        </span>
        {showCols.size && (
          <span className="relative z-10 text-right text-slate-800 dark:text-slate-200">
            {sizeDisplay}
          </span>
        )}
        {showCols.notional && (
          <span className="relative z-10 text-right text-slate-500 dark:text-slate-400">
            {formatUsd(row.notional, true)}
          </span>
        )}
        {showCols.cumulative && (
          <span className="relative z-10 text-right text-slate-500 dark:text-slate-400">
            {formatUsd(row.cumNotional, true)}
          </span>
        )}
      </div>
    );
  };

  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-[#1E2736]">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: meta.accentHex }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {meta.name}
              </h3>
              <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                {quoteTag}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {isBestBuy && (
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  Лучшая покупка
                </span>
              )}
              {isBestSell && (
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  Лучшая продажа
                </span>
              )}
              {!isBestBuy && !isBestSell && settings.showLatency && book && !book.error && (
                <span className="font-mono tabular-nums">{book.latencyMs} мс</span>
              )}
              {!isBestBuy && !isBestSell && !settings.showLatency && (
                <span className="font-mono tabular-nums">
                  Ком. {(settings.exchangeFees[exchangeId] ?? 0.1).toFixed(2)}%
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canMoveLeft}
            onClick={() => onMove(exchangeId, 'left')}
            title="Передвинуть влево"
            aria-label={`Передвинуть ${meta.name} влево`}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canMoveRight}
            onClick={() => onMove(exchangeId, 'right')}
            title="Передвинуть вправо"
            aria-label={`Передвинуть ${meta.name} вправо`}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onHide(exchangeId)}
            title="Скрыть стакан"
            aria-label={`Скрыть стакан ${meta.name}`}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Content */}
      {!book ? (
        <div className="flex flex-1 flex-col gap-1.5 p-3">
          {Array.from({ length: Math.min(10, settings.depth) }).map((_, i) => (
            <div
              key={i}
              className="h-5 animate-pulse rounded bg-slate-100 dark:bg-[#1A2332]"
            />
          ))}
        </div>
      ) : book.error || !hasData ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
          <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden="true" />
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {book.error || 'Нет данных по этой паре'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Пара {book.pair} может не торговаться на {meta.name}
          </p>
        </div>
      ) : settings.bookLayout === 'split' ? (
        <div className="flex flex-1 flex-col">
          {/* Column headers */}
          <div
            className={`grid ${gridTemplate} border-b border-slate-100 px-2.5 py-1.5 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]`}
          >
            <span>Цена</span>
            {showCols.size && (
              <span className="text-right">
                {settings.sizeUnit === 'base' ? 'Объём' : 'Сумма'}
              </span>
            )}
            {showCols.notional && <span className="text-right">USD</span>}
            {showCols.cumulative && <span className="text-right">Накоп.</span>}
          </div>

          {/* Asks reversed so lowest ask sits near the spread divider */}
          <div className="flex flex-col">
            {[...(asksData?.rows ?? [])].reverse().map((row, i) => renderRow(row, 'ask', i))}
          </div>

          {/* Spread divider */}
          <div className="flex items-center justify-between border-y border-slate-100 bg-slate-50 px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-[#1A2230] dark:bg-[#0F151E]">
            <span className="font-bold text-slate-900 dark:text-white">
              {formatPrice(refPrice, refPrice, settings.tickStep)}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              спред {formatPct(innerSpreadPct, 3)}
            </span>
          </div>

          {/* Bids */}
          <div className="flex flex-col">
            {(bidsData?.rows ?? []).map((row, i) => renderRow(row, 'bid', i))}
          </div>
        </div>
      ) : (
        /* Side-by-side mode */
        <div className="flex flex-1 flex-col">
          <div className="grid grid-cols-2 border-b border-slate-100 px-2.5 py-1.5 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]">
            <div className="flex justify-between pr-2">
              <span>Объём</span>
              <span>Покупка</span>
            </div>
            <div className="flex justify-between pl-2">
              <span>Продажа</span>
              <span>Объём</span>
            </div>
          </div>

          <div className="flex flex-col">
            {Array.from({
              length: Math.max(bidsData?.rows.length ?? 0, asksData?.rows.length ?? 0),
            }).map((_, idx) => {
              const bid = bidsData?.rows[idx];
              const ask = asksData?.rows[idx];
              return (
                <div
                  key={idx}
                  className={`grid grid-cols-2 font-mono tabular-nums ${densityRowClass} ${fontSizeClass}`}
                >
                  {/* Bid side */}
                  <div
                    className={`relative flex items-center justify-between pl-2.5 pr-2 ${
                      settings.highlightWalls && bid?.isWall ? palette.bidWallBg : ''
                    }`}
                  >
                    {bid && showCols.depthBar && (
                      <span
                        aria-hidden="true"
                        style={{ width: `${Math.max(2, bid.depthRatio * 100)}%` }}
                        className={`pointer-events-none absolute inset-y-0 right-0 ${palette.bidBar}`}
                      />
                    )}
                    <span className="relative z-10 text-slate-600 dark:text-slate-300">
                      {bid
                        ? settings.sizeUnit === 'base'
                          ? formatAmount(bid.size)
                          : formatUsd(bid.notional)
                        : ''}
                    </span>
                    <span className={`relative z-10 font-medium ${palette.bidText}`}>
                      {bid ? formatPrice(bid.price, refPrice, settings.tickStep) : ''}
                    </span>
                  </div>

                  {/* Ask side */}
                  <div
                    className={`relative flex items-center justify-between border-l border-slate-100 pl-2 pr-2.5 dark:border-[#1A2230] ${
                      settings.highlightWalls && ask?.isWall ? palette.askWallBg : ''
                    }`}
                  >
                    {ask && showCols.depthBar && (
                      <span
                        aria-hidden="true"
                        style={{ width: `${Math.max(2, ask.depthRatio * 100)}%` }}
                        className={`pointer-events-none absolute inset-y-0 left-0 ${palette.askBar}`}
                      />
                    )}
                    <span className={`relative z-10 font-medium ${palette.askText}`}>
                      {ask ? formatPrice(ask.price, refPrice, settings.tickStep) : ''}
                    </span>
                    <span className="relative z-10 text-slate-600 dark:text-slate-300">
                      {ask
                        ? settings.sizeUnit === 'base'
                          ? formatAmount(ask.size)
                          : formatUsd(ask.notional)
                        : ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Depth imbalance bar */}
      {settings.showImbalanceBar && hasData && (
        <div className="border-t border-slate-100 px-3 py-2 dark:border-[#1A2230]">
          <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
            <span className={palette.bidText}>
              Покупка {bidRatioPct.toFixed(0)}% · {formatUsd(bidNotional)}
            </span>
            <span className={palette.askText}>
              {formatUsd(askNotional)} · {(100 - bidRatioPct).toFixed(0)}%
            </span>
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#1C2532]">
            <div
              className={`h-full transition-all duration-200 ${palette.bidSolid}`}
              style={{ width: `${bidRatioPct}%` }}
            />
            <div
              className={`h-full transition-all duration-200 ${palette.askSolid}`}
              style={{ width: `${100 - bidRatioPct}%` }}
            />
          </div>
        </div>
      )}
    </article>
  );
}
