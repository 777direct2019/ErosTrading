import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Flame,
  Play,
  Plus,
  Search,
  Square,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BotAccountPayload,
  BotConfig,
  BotStatusPayload,
  DirectionMode,
  ExchangeId,
  ManualCascadeStatus,
  MarketType,
  PositionSide,
  ScreenerCoin,
  ScreenerPayload,
  ScreenerRankMode,
} from '../types/market';
import { formatPct, formatPrice, formatUsd } from '../utils/spreadMath';
import { LivePriceChart } from './LivePriceChart';

interface ScreenerViewProps {
  screener: ScreenerPayload | null;
  botStatus: BotStatusPayload | null;
  accountCheck: BotAccountPayload | null;
  exchange: ExchangeId;
  market: MarketType;
  chartSymbol: string;
  windowSec: 10 | 30 | 60 | 180 | 300;
  onSelectChartSymbol: (baseAsset: string) => void;
  onChangeWindow: (win: 10 | 30 | 60 | 180 | 300) => void;
  onOpenOrderBook: (baseAsset: string) => void;
  onToggleCustomCoin: (baseAsset: string) => void;
  onQuickTrade: (symbol: string, side: PositionSide) => void;
  onUpdateBotConfig: (patch: Partial<BotConfig>) => Promise<boolean>;
  onStartBot: () => Promise<void>;
  onStopBot: () => Promise<void>;
  onClosePosition: (id: string, forceLocal?: boolean) => Promise<boolean>;
  onCloseAllPositions: (forceLocal?: boolean) => Promise<boolean>;
  onOpenBotTab: () => void;
  actionError?: string | null;
  actionMessage?: string | null;
  onClearNotice?: () => void;
  onAddManualCascade?: (params: {
    exchange: ExchangeId;
    market: MarketType;
    symbol: string;
    side: PositionSide;
    price: number;
    anchorTime?: number;
    triggerPct: number;
    takeProfitPct: number;
    stopLossPct?: number;
  }) => Promise<boolean>;
  onUpdateManualCascade?: (
    id: string,
    patch: Partial<{
      price: number;
      anchorTime: number;
      triggerPct: number;
      takeProfitPct: number;
      stopLossPct: number;
      status: ManualCascadeStatus;
    }>
  ) => Promise<boolean>;
  onDeleteManualCascade?: (id: string) => Promise<boolean>;
}

const WINDOW_OPTIONS: Array<{ val: 10 | 30 | 60 | 180 | 300; label: string }> = [
  { val: 10, label: '10с' },
  { val: 30, label: '30с' },
  { val: 60, label: '1м' },
  { val: 180, label: '3м' },
  { val: 300, label: '5м' },
];

type SortKey = 'default' | 'volatility' | 'volume' | 'trades' | 'spike' | 'buyShare' | 'sellShare';

export function ScreenerView({
  screener,
  botStatus,
  accountCheck,
  exchange,
  market,
  chartSymbol,
  windowSec,
  onSelectChartSymbol,
  onChangeWindow,
  onOpenOrderBook,
  onToggleCustomCoin,
  onQuickTrade,
  onUpdateBotConfig,
  onStartBot,
  onStopBot,
  onClosePosition,
  onCloseAllPositions,
  onOpenBotTab,
  actionError,
  actionMessage,
  onClearNotice,
  onAddManualCascade,
  onUpdateManualCascade,
  onDeleteManualCascade,
}: ScreenerViewProps) {
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [customInput, setCustomInput] = useState('');
  const [filterText, setFilterText] = useState('');
  const [onlyHyperTop10, setOnlyHyperTop10] = useState(false);

  const cfg = botStatus?.config;
  const threshold = cfg?.spikeThresholdPct ?? 1.0;
  const exName = exchange === 'bybit' ? 'Bybit' : 'Binance';

  const hyperTop10Coins = useMemo(
    () =>
      (screener?.coins ?? [])
        .filter((c) => c.isHyperTop10)
        .sort((a, b) => (a.hyperRank ?? 99) - (b.hyperRank ?? 99)),
    [screener]
  );

  const sortedCoins = useMemo(() => {
    const raw = screener?.coins ?? [];
    const q = filterText.trim().toUpperCase();
    const filtered = raw.filter((c) => {
      if (onlyHyperTop10 && !c.isHyperTop10) return false;
      if (q && !c.baseAsset.includes(q)) return false;
      return true;
    });
    if (sortBy === 'default') return filtered;

    return [...filtered].sort((a, b) => {
      if (sortBy === 'volatility') return b.volatility24hPct - a.volatility24hPct;
      if (sortBy === 'trades') return b.tradesPerMin - a.tradesPerMin;
      if (sortBy === 'spike') return Math.abs(b.spikePct) - Math.abs(a.spikePct);
      if (sortBy === 'buyShare') return b.buySharePct - a.buySharePct;
      if (sortBy === 'sellShare') return (100 - b.buySharePct) - (100 - a.buySharePct);
      return b.volume24hUsd - a.volume24hUsd;
    });
  }, [screener, sortBy, filterText, onlyHyperTop10]);

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customInput.trim().toUpperCase().replace(/\/?USDT$/, '');
    if (!/^[A-Z0-9]{1,12}$/.test(clean)) return;
    onToggleCustomCoin(clean);
    setCustomInput('');
  };

  const apiConfigured =
    exchange === 'bybit'
      ? botStatus?.apiEnv.bybitConfigured
      : botStatus?.apiEnv.binanceConfigured;
  const activeAccount = exchange === 'bybit' ? accountCheck?.bybit : accountCheck?.binance;

  return (
    <div className="space-y-4">
      {/* Compact Bot Control Bar right above the Top 10 screener */}
      {cfg && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 dark:border-[#1E2736] dark:bg-[#121821]">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {exName} · {market === 'futures' ? 'Фьючерсы USDT-M' : 'Спот'}
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      cfg.running
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        cfg.running ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    {cfg.running ? 'Бот работает' : 'Бот остановлен'}
                  </span>
                  <span className="text-xs text-slate-400">
                    · API:{' '}
                    <strong className={apiConfigured ? 'text-emerald-500' : 'text-slate-400'}>
                      {apiConfigured ? 'подключён' : 'не задан'}
                    </strong>
                    {activeAccount?.ok && (
                      <>
                        {' · Баланс: '}
                        <strong className="font-mono text-slate-800 tabular-nums dark:text-white">
                          {formatUsd(activeAccount.availableUsdt ?? 0, false)}
                        </strong>
                      </>
                    )}
                  </span>
                  {apiConfigured && (
                    <div className="flex rounded-md bg-slate-100 p-0.5 text-[11px] dark:bg-[#171F2C]">
                      <button
                        type="button"
                        onClick={() => void onUpdateBotConfig({ mode: 'demo' })}
                        className={`rounded px-2 py-0.5 font-semibold ${
                          cfg.mode === 'demo'
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        Демо
                      </button>
                      <button
                        type="button"
                        onClick={() => void onUpdateBotConfig({ mode: 'live' })}
                        className={`rounded px-2 py-0.5 font-semibold ${
                          cfg.mode === 'live'
                            ? 'bg-amber-500 text-slate-950'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        LIVE
                      </button>
                    </div>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {cfg.entryMode === 'cascade_only' ? (
                    <>
                      Режим <strong>Каскады</strong>: вход <strong>ТОЛЬКО</strong> при простреле уровня на{' '}
                      <span className="font-mono font-semibold">≥{cfg.spikeThresholdPct}%</span> (
                      {cfg.cascadeTf}) ·{' '}
                    </>
                  ) : (
                    <>
                      Режим <strong>Обычная</strong>: топ-{cfg.topLimit ?? 30} монет, вход на скачке ≥
                      <span className="font-mono font-semibold">{cfg.spikeThresholdPct}%</span> ·{' '}
                    </>
                  )}
                  {cfg.trailingTpEnabled ? 'трейлинг на' : 'закрывает на'}{' '}
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    +{cfg.takeProfitPct}%
                  </span>
                  {cfg.trailingTpEnabled ? ` (откат ${cfg.trailingCallbackPct}%)` : ''}
                  {cfg.dcaEnabled && (
                    <>
                      {' · DCA шаг '}
                      <span className="font-mono font-semibold text-violet-600 dark:text-violet-400">
                        −{cfg.dcaStepPct}%
                      </span>
                      {' / $'}
                      {cfg.dcaOrderUsdt} (до ${cfg.dcaMaxTotalUsdt})
                    </>
                  )}
                  {botStatus && botStatus.stats.totalTrades > 0 && (
                    <>
                      {' · Закрыто: '}
                      <span
                        className={`font-mono font-semibold ${
                          botStatus.stats.totalRealizedPnl >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {botStatus.stats.totalRealizedPnl >= 0 ? '+' : '−'}$
                        {Math.abs(botStatus.stats.totalRealizedPnl).toFixed(2)}
                      </span>{' '}
                      ({botStatus.stats.winRatePct.toFixed(0)}% win)
                    </>
                  )}
                  .
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs sm:flex sm:flex-wrap sm:items-center">
              <div className="col-span-2 inline-flex rounded-md bg-slate-100 p-0.5 sm:col-span-1 dark:bg-[#171F2C]">
                <button
                  type="button"
                  onClick={() => void onUpdateBotConfig({ entryMode: 'spike' })}
                  className={`flex-1 rounded px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:flex-none sm:py-1 ${
                    cfg.entryMode === 'spike'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Обычная
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateBotConfig({ entryMode: 'cascade_only' })}
                  className={`flex-1 rounded px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:flex-none sm:py-1 ${
                    cfg.entryMode === 'cascade_only'
                      ? 'bg-cyan-500 text-slate-950 shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Каскады
                </button>
              </div>

              <label className="flex items-center justify-between gap-1 text-slate-500 sm:justify-start dark:text-slate-400">
                <span className="truncate">{cfg.entryMode === 'cascade_only' ? 'Пробой %' : 'Вход %'}</span>
                <input
                  type="number"
                  min={0.1}
                  max={30}
                  step={0.1}
                  value={cfg.spikeThresholdPct}
                  onChange={(e) =>
                    void onUpdateBotConfig({ spikeThresholdPct: Number(e.target.value) })
                  }
                  className="w-16 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>

              <label className="flex items-center justify-between gap-1 text-slate-500 sm:justify-start dark:text-slate-400">
                <span className="truncate">Сумма $</span>
                <input
                  type="number"
                  min={0.1}
                  max={100000}
                  step={0.1}
                  value={cfg.marginUsdt}
                  onChange={(e) =>
                    void onUpdateBotConfig({ marginUsdt: Number(e.target.value) })
                  }
                  className="w-20 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>

              <label className="flex items-center justify-between gap-1 text-slate-500 sm:justify-start dark:text-slate-400">
                <span className="truncate">Цель TP %</span>
                <input
                  type="number"
                  min={0.1}
                  max={50}
                  step={0.1}
                  value={cfg.takeProfitPct}
                  onChange={(e) =>
                    void onUpdateBotConfig({ takeProfitPct: Number(e.target.value) })
                  }
                  className="w-16 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono font-semibold text-emerald-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-emerald-400"
                />
              </label>

              <select
                value={cfg.directionMode}
                onChange={(e) =>
                  void onUpdateBotConfig({ directionMode: e.target.value as DirectionMode })
                }
                aria-label="Режим входа бота"
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-800 sm:w-auto dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value="dip_long">Просадка → LONG</option>
                <option value="pump_short">Памп → SHORT</option>
                <option value="contrarian">Обе стороны</option>
              </select>

              {cfg.running ? (
                <button
                  type="button"
                  onClick={() => void onStopBot()}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500 whitespace-nowrap sm:col-span-1"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Стоп
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void onStartBot()}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 whitespace-nowrap sm:col-span-1"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Запустить бота
                </button>
              )}

              <button
                type="button"
                onClick={onOpenBotTab}
                className="col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap sm:col-span-1 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200"
              >
                API и все настройки
              </button>
            </div>
          </div>
        </section>
      )}

      {(actionError || actionMessage) && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-4 py-2 text-xs font-medium ${
            actionError
              ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300'
              : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300'
          }`}
        >
          <span>{actionError || actionMessage}</span>
          {onClearNotice && (
            <button type="button" onClick={onClearNotice} aria-label="Скрыть">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Active Open Positions Snapshot (visible immediately when there are trades!) */}
      {botStatus && botStatus.openPositions.length > 0 && (() => {
        const totalPnl = botStatus.stats.totalUnrealizedPnl;
        const totalProfit = totalPnl >= 0;
        return (
          <section
            className={`overflow-hidden rounded-xl border bg-white dark:bg-[#121821] ${
              totalProfit ? 'border-emerald-500/45' : 'border-rose-500/45'
            }`}
          >
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-[#1E2736] ${
                totalProfit
                  ? 'bg-emerald-50/60 dark:bg-emerald-500/[0.06]'
                  : 'bg-rose-50/60 dark:bg-rose-500/[0.06]'
              }`}
            >
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Открытые сделки ({botStatus.openPositions.length}) ·{' '}
                {cfg?.running
                  ? `Ожидаем цель TP +${cfg?.takeProfitPct}%`
                  : 'Бот остановлен — проверьте сделки'}
              </h3>
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    totalProfit
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {totalProfit ? 'Общая прибыль: +' : 'Общий убыток: −'}$
                  {Math.abs(totalPnl).toFixed(2)}
                </span>
                {botStatus.openPositions.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onCloseAllPositions(false)}
                      className="rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-[#171F2C] dark:text-rose-400 dark:hover:bg-rose-500/15"
                    >
                      Закрыть все ({botStatus.openPositions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => void onCloseAllPositions(true)}
                      title="Убрать все сделки из списка без отправки ордеров на биржу"
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-300 dark:hover:bg-[#1C2636]"
                    >
                      Снять все
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-[#1A2230]">
              {botStatus.openPositions.map((pos) => {
                const isProfit = pos.unrealizedPnlUsd >= 0;
                const progressPct = Math.max(
                  0,
                  Math.min(100, (pos.unrealizedMovePct / Math.max(0.01, pos.takeProfitPct)) * 100)
                );
                return (
                  <div
                    key={pos.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs ${
                      isProfit
                        ? 'bg-emerald-50/20 dark:bg-emerald-500/[0.02]'
                        : 'bg-rose-50/25 dark:bg-rose-500/[0.03]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`font-mono font-bold ${
                          pos.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {pos.side}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectChartSymbol(pos.baseAsset)}
                        className="font-mono font-bold text-slate-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400"
                        title="Показать сделку на графике"
                      >
                        {pos.baseAsset}
                      </button>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {formatPrice(pos.entryPrice, pos.entryPrice)} →{' '}
                        {formatPrice(pos.currentPrice, pos.entryPrice)}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {pos.dcaEnabled
                          ? `$${pos.marginUsdt.toFixed(0)}/$${pos.dcaMaxTotalUsdt.toFixed(0)}`
                          : `$${pos.marginUsdt.toFixed(0)}`}
                        {pos.leverage > 1 ? ` × ${pos.leverage}x` : ''}
                      </span>
                      {pos.dcaEnabled && (
                        <span className="font-mono text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                          · DCA {pos.dcaCount}/{pos.dcaMaxOrders}
                          {pos.nextDcaPrice
                            ? ` · след. ${formatPrice(pos.nextDcaPrice, pos.entryPrice)}`
                            : ' · лимит'}
                        </span>
                      )}
                      {pos.trailingActive && (
                        <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          · Трейлинг пик +{pos.peakMovePct.toFixed(2)}%
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="hidden items-center gap-2 sm:flex">
                        <span className="text-[11px] text-slate-400">к цели TP</span>
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-[#1C2532]">
                          <div
                            className={`h-full transition-all ${isProfit ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatPct(pos.unrealizedMovePct, 2, true)} / +{pos.takeProfitPct}%
                        </span>
                      </div>

                      <div
                        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                          isProfit
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <span className="font-sans text-[10px] font-bold uppercase tracking-wide">
                          {isProfit ? 'Прибыль' : 'Убыток'}
                        </span>
                        <span>
                          {isProfit ? '+' : '−'}${Math.abs(pos.unrealizedPnlUsd).toFixed(2)}
                        </span>
                        <span className="text-[10px] font-semibold opacity-80">
                          ({formatPct(pos.unrealizedMovePct, 2, true)}
                          {pos.leverage > 1 ? ` · ROE ${formatPct(pos.unrealizedRoePct, 1, true)}` : ''})
                        </span>
                      </div>

                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onClosePosition(pos.id, false)}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-600 dark:border-[#243044] dark:text-slate-200 dark:hover:bg-rose-500/15"
                        >
                          Закрыть
                        </button>
                        <button
                          type="button"
                          onClick={() => void onClosePosition(pos.id, true)}
                          title="Снять из списка без ордера на биржу (если уже закрыта вручную или зависла)"
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-[#243044] dark:text-slate-400 dark:hover:bg-[#1C2636] dark:hover:text-slate-200"
                        >
                          Снять
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Live Price Chart with Entry / TP / Trailing / SL lines */}
      <LivePriceChart
        exchange={exchange}
        market={market}
        symbol={chartSymbol}
        openPositions={botStatus?.openPositions ?? []}
        tradeHistory={botStatus?.tradeHistory ?? []}
        availableSymbols={(screener?.coins ?? []).map((c) => c.baseAsset)}
        botRunning={Boolean(cfg?.running)}
        manualCascades={botStatus?.manualCascades ?? []}
        defaultTakeProfitPct={cfg?.takeProfitPct ?? 1.0}
        botEntryMode={cfg?.entryMode ?? 'cascade_only'}
        singleCandleStyle={cfg?.singleCandleStyle ?? 'quality'}
        singleCandleMinBreakPct={cfg?.singleCandleMinBreakPct ?? 1.0}
        singleCandleTpBufferPct={cfg?.singleCandleTpBufferPct ?? 0.2}
        singleCandleMinQuality={cfg?.singleCandleMinQuality ?? 52}
        onSelectSymbol={onSelectChartSymbol}
        onQuickTrade={onQuickTrade}
        onAddManualCascade={onAddManualCascade}
        onUpdateManualCascade={onUpdateManualCascade}
        onDeleteManualCascade={onDeleteManualCascade}
      />

      {/* Top 10 Screener Table with Buy/Sell Activity */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between dark:border-[#1E2736]">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Топ-{cfg?.topLimit ?? 30} рабочих монет за 24ч · {exName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Показываются и участвуют в торговле до {cfg?.topLimit ?? 30} монет с объёмом от{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {formatUsd(cfg?.minVolume24hUsd ?? 250_000)}
              </span>{' '}
              до{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {formatUsd(cfg?.maxVolume24hUsd ?? 10_000_000_000)}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cfg && (
              <>
                <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>Монет:</span>
                  <select
                    value={cfg.topLimit ?? 30}
                    aria-label="Количество монет в скринере"
                    onChange={(e) =>
                      void onUpdateBotConfig({ topLimit: Number(e.target.value) })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
                  >
                    <option value={10}>10</option>
                    <option value={15}>15</option>
                    <option value={20}>20</option>
                    <option value={25}>25</option>
                    <option value={30}>30</option>
                  </select>
                </label>

                <select
                  value={cfg.rankMode}
                  aria-label="Критерий отбора монет"
                  onChange={(e) =>
                    void onUpdateBotConfig({ rankMode: e.target.value as ScreenerRankMode })
                  }
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
                >
                  <option value="hyper_volatile">Топ-10: Сверхволат. + объём</option>
                  <option value="active_volatile">Топ: Волатильные + объём</option>
                  <option value="volatility">Топ: Макс. размах 24ч</option>
                  <option value="change24h">Топ: Макс. изм. 24ч</option>
                  <option value="volume">Топ: Макс. объём 24ч</option>
                </select>

                <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>Объём от:</span>
                  <select
                    value={cfg.minVolume24hUsd}
                    onChange={(e) =>
                      void onUpdateBotConfig({ minVolume24hUsd: Number(e.target.value) })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
                  >
                    <option value={250_000}>$250К</option>
                    <option value={500_000}>$500К</option>
                    <option value={1_000_000}>$1М</option>
                    <option value={5_000_000}>$5М</option>
                    <option value={10_000_000}>$10М</option>
                    <option value={20_000_000}>$20М</option>
                    <option value={50_000_000}>$50М</option>
                    <option value={100_000_000}>$100М</option>
                  </select>
                </label>

                <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>до:</span>
                  <select
                    value={cfg.maxVolume24hUsd}
                    onChange={(e) =>
                      void onUpdateBotConfig({ maxVolume24hUsd: Number(e.target.value) })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
                  >
                    <option value={10_000_000}>$10М</option>
                    <option value={50_000_000}>$50М</option>
                    <option value={100_000_000}>$100М</option>
                    <option value={500_000_000}>$500М</option>
                    <option value={1_000_000_000}>$1 млрд</option>
                    <option value={5_000_000_000}>$5 млрд</option>
                    <option value={10_000_000_000}>$10 млрд</option>
                  </select>
                </label>
              </>
            )}

            <div className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-[#171F2C]">
              {WINDOW_OPTIONS.map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => onChangeWindow(opt.val)}
                  className={`rounded px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                    windowSec === opt.val
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
            >
              <option value="default">Порядок топа</option>
              <option value="volatility">Сорт: Волат. 24ч</option>
              <option value="volume">Сорт: Объём 24ч</option>
              <option value="trades">Сорт: Сделок / мин</option>
              <option value="spike">Сорт: Движение %</option>
              <option value="buyShare">Сорт: Покупки %</option>
              <option value="sellShare">Сорт: Продажи %</option>
            </select>
          </div>
        </div>

        {/* Add custom coin + search */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2.5 sm:px-4 dark:border-[#1A2230]">
          <form onSubmit={handleAddCustom} className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none">
            <input
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value.toUpperCase())}
              placeholder="Добавить монету (SUI)"
              className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none sm:w-52 sm:flex-none sm:py-1 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:py-1 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">В список</span>
            </button>
          </form>

          <button
            type="button"
            onClick={() => setOnlyHyperTop10((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:py-1 ${
              onlyHyperTop10
                ? 'border-orange-500/60 bg-orange-500 text-white shadow-sm'
                : 'border-orange-500/30 bg-orange-50 text-orange-700 hover:bg-orange-100 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300 dark:hover:bg-orange-500/20'
            }`}
          >
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Топ-10 сверхвол.</span>
          </button>

          <div className="relative flex w-full items-center sm:ml-auto sm:w-auto">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Фильтр монет…"
              className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none sm:w-36 sm:py-1 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
            />
          </div>
        </div>

        {/* Auto-selected Hyper-Volatile Top-10 Strip (for 1-candle breakout trading) */}
        {hyperTop10Coins.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-orange-200/70 bg-orange-50/60 px-3 py-2 sm:px-4 dark:border-orange-500/20 dark:bg-orange-500/[0.06]">
            <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-bold text-orange-700 dark:text-orange-300">
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              Топ-10 сверхволат. ({exName}):
            </span>
            {hyperTop10Coins.map((c) => {
              const active = chartSymbol === c.baseAsset;
              return (
                <button
                  key={`ht10-${c.symbol}`}
                  type="button"
                  onClick={() => onSelectChartSymbol(c.baseAsset)}
                  title={`#${c.hyperRank} по сверхволатильности · размах ${c.volatility24hPct.toFixed(1)}% · объём ${formatUsd(c.volume24hUsd)}`}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-500 text-white shadow-sm'
                      : 'border-orange-300/70 bg-white text-slate-800 hover:border-orange-400 dark:border-orange-500/30 dark:bg-[#171F2C] dark:text-slate-100 dark:hover:border-orange-400/60'
                  }`}
                >
                  <span className={active ? 'text-orange-100' : 'text-orange-600 dark:text-orange-400'}>
                    #{c.hyperRank}
                  </span>
                  <span>{c.baseAsset}</span>
                  <span className={active ? 'text-white/90' : 'text-amber-600 dark:text-amber-400'}>
                    {c.volatility24hPct.toFixed(1)}%
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {screener?.error && (
          <div className="border-b border-amber-400/40 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            {screener.error}
          </div>
        )}

        {/* Mobile Card List (no horizontal table scrolling on phones) */}
        <div className="divide-y divide-slate-100 md:hidden dark:divide-[#1A2230]">
          {!sortedCoins.length ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Загружаем монеты с {exName}…
            </div>
          ) : (
            sortedCoins.map((coin: ScreenerCoin) => {
              const sellSharePct = 100 - coin.buySharePct;
              const signalHit = Math.abs(coin.spikePct) >= threshold;
              const openPos = botStatus?.openPositions.find(
                (p) => p.exchange === exchange && p.symbol === coin.symbol
              );
              const spikeColor = signalHit
                ? coin.spikePct <= 0
                  ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold'
                  : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold'
                : coin.spikePct > 0.03
                ? 'text-emerald-600 dark:text-emerald-400'
                : coin.spikePct < -0.03
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-500 dark:text-slate-400';

              return (
                <div
                  key={`m-${coin.symbol}`}
                  className={`space-y-2 px-3 py-3 text-xs ${
                    signalHit ? 'bg-amber-50/40 dark:bg-amber-500/[0.06]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectChartSymbol(coin.baseAsset)}
                          className={`font-mono text-sm font-bold ${
                            chartSymbol === coin.baseAsset
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {coin.baseAsset}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenOrderBook(coin.baseAsset)}
                          aria-label={`Стакан ${coin.baseAsset}`}
                          className="rounded p-0.5 text-slate-400 hover:text-blue-600"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {coin.isHyperTop10 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-orange-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                            <Flame className="h-2.5 w-2.5" aria-hidden="true" />#{coin.hyperRank}
                          </span>
                        )}
                        {openPos && (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                              openPos.unrealizedPnlUsd >= 0
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {openPos.side} {openPos.unrealizedPnlUsd >= 0 ? '+' : '−'}$
                            {Math.abs(openPos.unrealizedPnlUsd).toFixed(2)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-slate-400 tabular-nums">
                        <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                          Волат. {coin.volatility24hPct.toFixed(1)}%
                        </span>
                        <span className="font-mono">Объём {formatUsd(coin.volume24hUsd)}</span>
                        {coin.tradesPerMin > 0 && (
                          <span className="font-mono">{coin.tradesPerMin} сд/м</span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {formatPrice(coin.price, coin.price)}
                      </div>
                      <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px]">
                        <span
                          className={
                            coin.priceChange24hPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          24ч {formatPct(coin.priceChange24hPct, 1, true)}
                        </span>
                        <span className={`rounded px-1 py-0.5 ${spikeColor}`}>
                          {formatPct(coin.spikePct, 2, true)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#1C2532]">
                    <div className="h-full bg-emerald-500" style={{ width: `${coin.buySharePct}%` }} />
                    <div className="h-full bg-rose-500" style={{ width: `${sellSharePct}%` }} />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      Куп {coin.buySharePct.toFixed(0)}% / Прод {sellSharePct.toFixed(0)}%
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onQuickTrade(coin.baseAsset, 'LONG')}
                        className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
                      >
                        <TrendingUp className="h-3 w-3" aria-hidden="true" />
                        Long
                      </button>
                      {market === 'futures' && (
                        <button
                          type="button"
                          onClick={() => onQuickTrade(coin.baseAsset, 'SHORT')}
                          className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/15 px-3 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300"
                        >
                          <TrendingDown className="h-3 w-3" aria-hidden="true" />
                          Short
                        </button>
                      )}
                      {coin.isCustom && (
                        <button
                          type="button"
                          onClick={() => onToggleCustomCoin(coin.baseAsset)}
                          aria-label={`Убрать ${coin.baseAsset}`}
                          className="rounded p-1 text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1060px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]">
                <th className="px-4 py-2.5">Монета</th>
                <th className="px-3 py-2.5 text-right">Цена</th>
                <th className="px-3 py-2.5 text-right">Волат. 24ч (размах)</th>
                <th className="px-3 py-2.5 text-right">Изм. 24ч</th>
                <th className="px-3 py-2.5 text-right">Скачок ({windowSec}с)</th>
                <th className="px-3 py-2.5">Покупки / продажи</th>
                <th className="px-3 py-2.5 text-right">Сделок/мин</th>
                <th className="px-3 py-2.5 text-right">Объём 24ч</th>
                <th className="px-4 py-2.5 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1A2230]">
              {!sortedCoins.length ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    Загружаем самые волатильные и объёмные монеты за 24ч с {exName}…
                  </td>
                </tr>
              ) : (
                sortedCoins.map((coin: ScreenerCoin) => {
                  const sellSharePct = 100 - coin.buySharePct;
                  const signalHit = Math.abs(coin.spikePct) >= threshold;
                  const spikeColor = signalHit
                    ? coin.spikePct <= 0
                      ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold'
                      : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold'
                    : coin.spikePct > 0.03
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : coin.spikePct < -0.03
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-500 dark:text-slate-400';

                  return (
                    <tr
                      key={coin.symbol}
                      className={`transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.02] ${
                        signalHit ? 'bg-amber-50/40 dark:bg-amber-500/[0.06]' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectChartSymbol(coin.baseAsset)}
                            title="Показать на графике выше"
                            className={`font-mono text-sm font-bold transition-colors ${
                              chartSymbol === coin.baseAsset
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-slate-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400'
                            }`}
                          >
                            {coin.baseAsset}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenOrderBook(coin.baseAsset)}
                            title={`Открыть стакан ${coin.baseAsset}`}
                            aria-label={`Открыть стакан ${coin.baseAsset}`}
                            className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {(() => {
                            const openPos = botStatus?.openPositions.find(
                              (p) => p.exchange === exchange && p.symbol === coin.symbol
                            );
                            if (openPos) {
                              const ok = openPos.unrealizedPnlUsd >= 0;
                              return (
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                                    ok
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  {openPos.side} {ok ? '+' : '−'}${Math.abs(openPos.unrealizedPnlUsd).toFixed(2)} (
                                  {formatPct(openPos.unrealizedMovePct, 2, true)})
                                </span>
                              );
                            }
                            return (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                {coin.isHyperTop10 && (
                                  <span
                                    title="Автоматически отобрана со всей биржи в Топ-10 сверхволатильных для 1-свечной торговли"
                                    className="inline-flex items-center gap-0.5 rounded bg-orange-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
                                  >
                                    <Flame className="h-2.5 w-2.5" aria-hidden="true" />
                                    Сверхвол. #{coin.hyperRank}
                                  </span>
                                )}
                                {!coin.isHyperTop10 && (
                                  <span>{coin.isTop10 ? `Топ-${cfg?.topLimit ?? 30}` : 'Своя'}</span>
                                )}
                                {coin.cooldownLeftSec > 0 ? ` · ${coin.cooldownLeftSec}с` : ''}
                              </span>
                            );
                          })()}
                        </div>
                        {typeof coin.minOrderUsd === 'number' && (
                          <div
                            className={`mt-0.5 font-mono text-[10px] tabular-nums ${
                              coin.canAffordWithBot
                                ? 'text-emerald-600/90 dark:text-emerald-400/80'
                                : 'text-amber-600/90 dark:text-amber-400/80'
                            }`}
                          >
                            мин. ордер ${coin.minOrderUsd < 10 ? coin.minOrderUsd.toFixed(1) : Math.ceil(coin.minOrderUsd)}
                            {coin.canAffordWithBot ? ' ✓' : ' (мало объёма)'}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                        {formatPrice(coin.price, coin.price)}
                      </td>

                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-bold text-amber-600 dark:text-amber-400">
                          {coin.volatility24hPct.toFixed(1)}%
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatPrice(coin.low24h, coin.price)}–{formatPrice(coin.high24h, coin.price)}
                        </div>
                      </td>

                      <td
                        className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                          coin.priceChange24hPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatPct(coin.priceChange24hPct, 2, true)}
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <span className={`inline-block rounded px-1.5 py-0.5 font-mono text-xs tabular-nums ${spikeColor}`}>
                          {formatPct(coin.spikePct, 2, true)}
                        </span>
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="flex w-48 flex-col gap-1">
                          <div className="flex justify-between font-mono text-[10px] tabular-nums">
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              Куп {coin.buySharePct.toFixed(0)}% ({formatUsd(coin.buyVolumeUsd)})
                            </span>
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              Прод {sellSharePct.toFixed(0)}%
                            </span>
                          </div>
                          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#1C2532]">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${coin.buySharePct}%` }}
                            />
                            <div
                              className="h-full bg-rose-500 transition-all duration-300"
                              style={{ width: `${sellSharePct}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums dark:text-slate-200">
                        {coin.tradesPerMin > 0 ? coin.tradesPerMin.toLocaleString('ru-RU') : '—'}
                      </td>

                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums dark:text-slate-200">
                        {formatUsd(coin.volume24hUsd)}
                      </td>

                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onQuickTrade(coin.baseAsset, 'LONG')}
                            title={
                              typeof coin.minOrderUsd === 'number'
                                ? `Мин. ордер ${coin.baseAsset}: $${coin.minOrderUsd.toFixed(2)}`
                                : undefined
                            }
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                          >
                            <TrendingUp className="h-3 w-3" aria-hidden="true" />
                            Long
                          </button>
                          {market === 'futures' && (
                            <button
                              type="button"
                              onClick={() => onQuickTrade(coin.baseAsset, 'SHORT')}
                              title={
                                typeof coin.minOrderUsd === 'number'
                                  ? `Мин. ордер ${coin.baseAsset}: $${coin.minOrderUsd.toFixed(2)}`
                                  : undefined
                              }
                              className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                            >
                              <TrendingDown className="h-3 w-3" aria-hidden="true" />
                              Short
                            </button>
                          )}
                          {coin.isCustom && (
                            <button
                              type="button"
                              onClick={() => onToggleCustomCoin(coin.baseAsset)}
                              title="Убрать из списка"
                              aria-label={`Убрать ${coin.baseAsset}`}
                              className="rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
