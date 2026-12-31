import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  HelpCircle,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BotAccountPayload,
  BotConfig,
  BotStatusPayload,
  CloseReason,
  DirectionMode,
  EntryMode,
  ExchangeId,
  KlineInterval,
  ManualCascadeStatus,
  MarketType,
  PositionSide,
  WatchMode,
} from '../types/market';
import { formatPct, formatPrice, formatUsd } from '../utils/spreadMath';
import { InlineNumInput } from './InlineNumInput';

interface BotViewProps {
  botStatus: BotStatusPayload | null;
  accountCheck: BotAccountPayload | null;
  accountLoading: boolean;
  actionError: string | null;
  actionMessage: string | null;
  selectedSymbol: string;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<boolean>;
  onStart: () => Promise<void>;
  onStop: () => Promise<void>;
  onClosePosition: (id: string, forceLocal?: boolean) => Promise<boolean>;
  onCloseAllPositions: (forceLocal?: boolean) => Promise<boolean>;
  onManualTrade: (params: {
    exchange: ExchangeId;
    symbol: string;
    side: PositionSide;
  }) => Promise<boolean>;
  onResetDemo: (startBalance?: number) => Promise<void>;
  onCheckAccount: () => Promise<void>;
  onClearNotice: () => void;
  onUpdateManualCascade?: (
    id: string,
    patch: Partial<{
      status: ManualCascadeStatus;
      price: number;
      anchorTime: number;
      triggerPct: number;
      takeProfitPct: number;
      stopLossPct: number;
    }>
  ) => Promise<boolean>;
  onDeleteManualCascade?: (id: string) => Promise<boolean>;
}

const REASON_LABELS: Record<CloseReason, string> = {
  take_profit: 'Прибыль (TP)',
  trailing_tp: 'Трейлинг TP',
  partial_tp: 'Часть TP',
  stop_loss: 'Стоп-лосс',
  manual: 'Вручную',
  timeout: 'Таймаут',
  external: 'Закрыта на бирже',
};

export function BotView({
  botStatus,
  accountCheck,
  accountLoading,
  actionError,
  actionMessage,
  selectedSymbol,
  onUpdateConfig,
  onStart,
  onStop,
  onClosePosition,
  onCloseAllPositions,
  onManualTrade,
  onResetDemo,
  onCheckAccount,
  onClearNotice,
  onUpdateManualCascade,
  onDeleteManualCascade,
}: BotViewProps) {
  const cfg = botStatus?.config;
  const [draft, setDraft] = useState<Partial<BotConfig>>({});
  const [customCoin, setCustomCoin] = useState('');
  const [manualSym, setManualSym] = useState(selectedSymbol);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [strategyTab, setStrategyTab] = useState<EntryMode>('cascade_only');
  const didInitTabRef = useRef(false);
  const [activeHint, setActiveHint] = useState<{
    text: string;
    rect: DOMRect;
    pinned: boolean;
  } | null>(null);

  useEffect(() => {
    if (!activeHint) return;
    const close = () => setActiveHint(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [activeHint]);

  const copyEnvName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      setCopiedKey(name);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === name ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  useEffect(() => {
    setManualSym(selectedSymbol);
  }, [selectedSymbol]);

  useEffect(() => {
    if (cfg) {
      if (!didInitTabRef.current) {
        didInitTabRef.current = true;
        setStrategyTab(cfg.entryMode === 'spike' ? 'spike' : 'cascade_only');
      }
      setDraft({
        exchange: cfg.exchange,
        market: cfg.market,
        watchMode: cfg.watchMode,
        topLimit: cfg.topLimit ?? 30,
        cascadeTf: cfg.cascadeTf,
        cascadeSensitivity: cfg.cascadeSensitivity,
        cascadeMaxLevels: cfg.cascadeMaxLevels,
        cascadeReversalPct: cfg.cascadeReversalPct,
        directionMode: cfg.directionMode,
        spikeThresholdPct: cfg.spikeThresholdPct,
        entryPullbackPct: cfg.entryPullbackPct ?? 0.35,
        spikeWindowSec: cfg.spikeWindowSec,
        singleCandleTf: cfg.singleCandleTf ?? '5m',
        singleCandleStyle: cfg.singleCandleStyle ?? 'quality',
        singleCandleMinBreakPct: cfg.singleCandleMinBreakPct ?? 1.0,
        singleCandleTpBufferPct: cfg.singleCandleTpBufferPct ?? 0.2,
        singleCandleMinQuality: cfg.singleCandleMinQuality ?? 52,
        takeProfitPct: cfg.takeProfitPct,
        trailingTpEnabled: cfg.trailingTpEnabled,
        trailingCallbackPct: cfg.trailingCallbackPct,
        stopLossPct: cfg.stopLossPct,
        dailyLossLimitUsd: cfg.dailyLossLimitUsd,
        maxHoldSec: cfg.maxHoldSec,
        marginUsdt: cfg.marginUsdt,
        leverage: cfg.leverage,
        maxOpenPositions: cfg.maxOpenPositions,
        cooldownSec: cfg.cooldownSec,
        feePct: cfg.feePct,
        dcaEnabled: cfg.dcaEnabled,
        dcaStepPct: cfg.dcaStepPct,
        dcaOrderUsdt: cfg.dcaOrderUsdt,
        dcaMaxTotalUsdt: cfg.dcaMaxTotalUsdt,
        dcaMaxOrders: cfg.dcaMaxOrders,
      });
    }
  }, [
    cfg?.exchange,
    cfg?.market,
    cfg?.watchMode,
    cfg?.topLimit,
    cfg?.cascadeTf,
    cfg?.cascadeSensitivity,
    cfg?.cascadeMaxLevels,
    cfg?.cascadeReversalPct,
    cfg?.directionMode,
    cfg?.spikeThresholdPct,
    cfg?.entryPullbackPct,
    cfg?.spikeWindowSec,
    cfg?.singleCandleTf,
    cfg?.singleCandleStyle,
    cfg?.singleCandleMinBreakPct,
    cfg?.singleCandleTpBufferPct,
    cfg?.singleCandleMinQuality,
    cfg?.takeProfitPct,
    cfg?.trailingTpEnabled,
    cfg?.trailingCallbackPct,
    cfg?.stopLossPct,
    cfg?.dailyLossLimitUsd,
    cfg?.maxHoldSec,
    cfg?.marginUsdt,
    cfg?.leverage,
    cfg?.maxOpenPositions,
    cfg?.cooldownSec,
    cfg?.feePct,
    cfg?.dcaEnabled,
    cfg?.dcaStepPct,
    cfg?.dcaOrderUsdt,
    cfg?.dcaMaxTotalUsdt,
    cfg?.dcaMaxOrders,
  ]);

  if (!botStatus || !cfg) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-[#1E2736] dark:bg-[#121821] dark:text-slate-400">
        Подключаемся к движку торгового бота…
      </div>
    );
  }

  const exName = cfg.exchange === 'bybit' ? 'Bybit' : 'Binance';
  const activeApiReady =
    cfg.exchange === 'bybit'
      ? botStatus.apiEnv.bybitConfigured
      : botStatus.apiEnv.binanceConfigured;
  const activeAccount =
    cfg.exchange === 'bybit' ? accountCheck?.bybit : accountCheck?.binance;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateConfig(draft);
  };

  const handleAddCustomCoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customCoin.trim().toUpperCase().replace(/\/?USDT$/, '');
    if (!/^[A-Z0-9]{1,12}$/.test(clean)) return;
    await onUpdateConfig({ customSymbols: Array.from(new Set([...cfg.customSymbols, clean])) });
    setCustomCoin('');
  };

  return (
    <div className="space-y-5">
      {(actionError || actionMessage) && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs font-medium ${
            actionError
              ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300'
              : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300'
          }`}
        >
          <span>{actionError || actionMessage}</span>
          <button type="button" onClick={onClearNotice} aria-label="Скрыть">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Control Header & Live KPIs */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Торговый бот · {exName} ({cfg.market === 'futures' ? 'Фьючерсы' : 'Спот'})
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  cfg.running
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${cfg.running ? 'bg-emerald-500' : 'bg-slate-400'}`}
                />
                {cfg.running ? 'Активен' : 'Остановлен'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {cfg.entryMode === 'cascade_only' ? (
                <>
                  Открывает сделку на{' '}
                  <span className="font-mono font-semibold">${cfg.marginUsdt}</span>{' '}
                  <strong>ТОЛЬКО при простреле уровня каскада</strong> на{' '}
                  <span className="font-mono font-semibold">≥ {cfg.spikeThresholdPct}%</span>
                  {(cfg.entryPullbackPct ?? 0) > 0
                    ? ` (ловит пик, откат ${cfg.entryPullbackPct}%)`
                    : ' (сразу)'}{' '}
                  (ТФ{' '}
                  <span className="font-mono font-semibold">{cfg.cascadeTf}</span>) и ждёт прибыли{' '}
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    +{cfg.takeProfitPct}%
                  </span>
                  {cfg.stopLossPct === 0 ? ' (без стоп-лосса)' : ` (SL −${cfg.stopLossPct}%)`}.
                </>
              ) : (
                <>
                  Открывает сделку на{' '}
                  <span className="font-mono font-semibold">${cfg.marginUsdt}</span>{' '}
                  <strong>при пробое уровня 1 свечой</strong> ({cfg.singleCandleStyle === 'active' ? 'Активная A' : 'Качественная'}, ТФ{' '}
                  <span className="font-mono font-semibold">{cfg.singleCandleTf ?? '5m'}</span>, мин. пробой{' '}
                  <span className="font-mono font-semibold">≥ {cfg.singleCandleMinBreakPct ?? 1}%</span> за уровнем, без верхнего лимита). <strong>Прибыль не фиксирована</strong> — она равна силе пробоя минус отступ{' '}
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {cfg.singleCandleTpBufferPct ?? 0.2}%
                  </span>{' '}
                  перед уровнем (фикс. TP, скан каждые ~0.65с
                  {cfg.stopLossPct === 0 ? ', без стоп-лосса' : `, SL −${cfg.stopLossPct}%`}).
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-slate-100 p-0.5 dark:bg-[#171F2C]">
              <button
                type="button"
                onClick={() => void onUpdateConfig({ mode: 'demo' })}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  cfg.mode === 'demo'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Демо (живые цены)
              </button>
              <button
                type="button"
                onClick={() => void onUpdateConfig({ mode: 'live' })}
                title={
                  activeApiReady
                    ? `Включить реальные ордера на ${exName}`
                    : `На этом адресе ключи ${exName} не обнаружены — проверьте Settings → Secrets и переопубликуйте`
                }
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  cfg.mode === 'live'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : activeApiReady
                    ? 'text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/20'
                    : 'text-slate-400 hover:bg-slate-200/70 dark:text-slate-500 dark:hover:bg-[#222C3D]'
                }`}
              >
                Реальный API
              </button>
            </div>

            {cfg.running ? (
              <button
                type="button"
                onClick={() => void onStop()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-500 whitespace-nowrap sm:w-auto sm:py-2"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Остановить бота
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onStart()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 whitespace-nowrap sm:w-auto sm:py-2"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Запустить бота
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3 lg:grid-cols-6 dark:border-[#1A2230]">
          <div>
            {cfg.mode === 'live' || activeAccount?.ok ? (
              <>
                <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {exName} ({botStatus.apiEnv.useTestnet ? 'Testnet' : 'Mainnet'}) · Live
                </p>
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {botStatus.liveEquity !== undefined
                    ? `${formatUsd(botStatus.liveEquity, false)}`
                    : activeAccount?.ok
                    ? `${formatUsd(activeAccount.equityUsdt ?? activeAccount.walletUsdt ?? activeAccount.availableUsdt ?? 0, false)}`
                    : accountLoading
                    ? 'Загрузка…'
                    : '—'}
                </p>
                <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                  {botStatus.liveWalletUsdt !== undefined
                    ? `свободно ${formatUsd(botStatus.liveAvailableUsdt ?? 0, false)} · кошелёк ${formatUsd(botStatus.liveWalletUsdt, false)}${
                        botStatus.detectedFeePct && botStatus.detectedFeePct > (cfg.feePct || 0.055) + 0.005
                          ? ` · ком. ${botStatus.detectedFeePct.toFixed(3)}%`
                          : ''
                      }`
                    : activeAccount?.ok
                    ? `свободно ${formatUsd(activeAccount.availableUsdt ?? 0, false)} · кошелёк ${formatUsd(activeAccount.walletUsdt ?? 0, false)}`
                    : activeAccount?.error || 'нажмите проверку API'}
                </p>
              </>
            ) : (
              <>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Демо-эквити</p>
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {formatUsd(botStatus.demoEquity, false)}
                </p>
                <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                  свободно {formatUsd(botStatus.demoBalance, false)}
                </p>
              </>
            )}
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Открыто сделок</p>
            <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
              {botStatus.openPositions.length} / {cfg.maxOpenPositions}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Текущий PnL</p>
            <p
              className={`font-mono text-base font-bold tabular-nums ${
                botStatus.stats.totalUnrealizedPnl >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {botStatus.stats.totalUnrealizedPnl >= 0 ? '+' : ''}
              {formatUsd(botStatus.stats.totalUnrealizedPnl, false)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Закрытый PnL</p>
            <p
              className={`font-mono text-base font-bold tabular-nums ${
                botStatus.stats.totalRealizedPnl >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {botStatus.stats.totalRealizedPnl >= 0 ? '+' : ''}
              {formatUsd(botStatus.stats.totalRealizedPnl, false)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Всего закрыто</p>
            <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
              {botStatus.stats.totalTrades}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Win Rate</p>
            <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
              {botStatus.stats.winRatePct.toFixed(1)}%
            </p>
          </div>
        </div>

        {/* Daily Loss Risk Meter */}
        {botStatus.risk && (
          <div className="mt-4 border-t border-slate-100 pt-3 dark:border-[#1A2230]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Защита депозита (дневной лимит убытка)
                </span>
                {botStatus.risk.dailyLossTriggered && (
                  <span className="rounded bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    Лимит сработал — бот на паузе
                  </span>
                )}
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                Сегодня:{' '}
                <strong
                  className={
                    botStatus.risk.todayRealizedPnl >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {botStatus.risk.todayRealizedPnl >= 0 ? '+' : ''}
                  {formatUsd(botStatus.risk.todayRealizedPnl, false)}
                </strong>
                {botStatus.risk.dailyLossLimitUsd > 0
                  ? ` / лимит −$${botStatus.risk.dailyLossLimitUsd}`
                  : ' (лимит выключен)'}
              </span>
            </div>
            {botStatus.risk.dailyLossLimitUsd > 0 && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#1C2532]">
                <div
                  className={`h-full transition-all duration-300 ${
                    botStatus.risk.dailyLossUsedPct >= 80
                      ? 'bg-rose-500'
                      : botStatus.risk.dailyLossUsedPct >= 40
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${botStatus.risk.dailyLossUsedPct}%` }}
                />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Server-side API Connection Status (no key inputs in UI) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-500" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Подключение API {exName} (через защищённые Secrets или .env)
              </h3>
              <p className="mt-0.5 max-w-2xl text-xs text-slate-500 dark:text-slate-400">
                Поле ввода реальных API-ключей намеренно не размещается на самой странице сайта: на
                опубликованной ссылке введённые ключи не защищены и могли бы дать доступ к вашим
                средствам. Храните ключи только на сервере — в <strong>Settings → Secrets</strong>{' '}
                (после добавления переопубликуйте сайт) или в файле <code>.env</code> при запуске
                на своём ПК/VPS.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void copyEnvName(
                  cfg.exchange === 'bybit'
                    ? 'BYBIT_API_KEY=\nBYBIT_API_SECRET=\nTRADING_USE_TESTNET=false\n'
                    : 'BINANCE_API_KEY=\nBINANCE_API_SECRET=\nTRADING_USE_TESTNET=false\n'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200"
            >
              {copiedKey?.includes('TRADING_USE_TESTNET=') ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                  Шаблон .env скопирован
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Шаблон .env
                </>
              )}
            </button>

            <button
              type="button"
              disabled={accountLoading}
              onClick={() => void onCheckAccount()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${accountLoading ? 'animate-spin' : ''}`} />
              Проверить API и баланс
            </button>
          </div>
        </div>

        {/* 3-step setup guide */}
        <ol className="mt-4 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
          <li className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 dark:border-[#1E2736] dark:bg-[#171F2C]/60">
            <span className="font-mono text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
              Шаг 1
            </span>
            <p className="mt-0.5 text-slate-700 dark:text-slate-200">
              Создайте API-ключ в {exName} с правами <strong>торговля</strong> (без вывода
              средств). Для реального счёта укажите <code>TRADING_USE_TESTNET=false</code>.
            </p>
          </li>
          <li className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 dark:border-[#1E2736] dark:bg-[#171F2C]/60">
            <span className="font-mono text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
              Шаг 2
            </span>
            <p className="mt-0.5 text-slate-700 dark:text-slate-200">
              В <strong>AI Studio → Settings → Secrets</strong> добавьте ключи ниже и нажмите{' '}
              <strong>Publish</strong> повторно (или вставьте в локальный <code>.env</code>).
            </p>
          </li>
          <li className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 dark:border-[#1E2736] dark:bg-[#171F2C]/60">
            <span className="font-mono text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
              Шаг 3
            </span>
            <p className="mt-0.5 text-slate-700 dark:text-slate-200">
              Нажмите <strong>«Проверить API и баланс»</strong>, убедитесь в балансе и переключите
              режим на <strong>«Реальный API»</strong>.
            </p>
          </li>
        </ol>

        {/* Required env variables with 1-click copy and boolean status */}
        <div className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 dark:divide-[#1A2230] dark:border-[#243044]">
          {(cfg.exchange === 'bybit'
            ? [
                {
                  name: 'BYBIT_API_KEY',
                  desc: 'Публичный API Key от аккаунта Bybit (Testnet или Mainnet)',
                  present: botStatus.apiEnv.bybitKeyPresent,
                  statusText: botStatus.apiEnv.bybitKeyPresent ? 'Задан' : 'Не задан',
                },
                {
                  name: 'BYBIT_API_SECRET',
                  desc: 'Секретный ключ для подписи ордеров HMAC-SHA256 на сервере',
                  present: botStatus.apiEnv.bybitSecretPresent,
                  statusText: botStatus.apiEnv.bybitSecretPresent ? 'Задан' : 'Не задан',
                },
              ]
            : [
                {
                  name: 'BINANCE_API_KEY',
                  desc: 'Публичный API Key от аккаунта Binance (Testnet или Mainnet)',
                  present: botStatus.apiEnv.binanceKeyPresent,
                  statusText: botStatus.apiEnv.binanceKeyPresent ? 'Задан' : 'Не задан',
                },
                {
                  name: 'BINANCE_API_SECRET',
                  desc: 'Секретный ключ для подписи ордеров HMAC-SHA256 на сервере',
                  present: botStatus.apiEnv.binanceSecretPresent,
                  statusText: botStatus.apiEnv.binanceSecretPresent ? 'Задан' : 'Не задан',
                },
              ]
          )
            .concat([
              {
                name: 'TRADING_USE_TESTNET',
                desc: 'true — безопасный Testnet (по умолчанию), false — реальные средства Mainnet',
                present: true,
                statusText: botStatus.apiEnv.useTestnet ? 'Testnet (true)' : 'Mainnet (false)',
              },
            ])
            .map((item) => (
              <div
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div className="flex items-start gap-2.5">
                  <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <div>
                    <code className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                      {item.name}
                    </code>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      item.name === 'TRADING_USE_TESTNET'
                        ? botStatus.apiEnv.useTestnet
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-amber-600 dark:text-amber-400'
                        : item.present
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {item.statusText}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyEnvName(item.name)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200"
                  >
                    {copiedKey === item.name ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Скопировать имя
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
        </div>

        {/* Live check summary */}
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs dark:border-[#243044]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-white">
                Статус ключей {exName}
              </span>
              <span
                className={`font-semibold ${
                  activeApiReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              >
                {activeApiReady ? 'Оба ключа заданы' : 'Ожидаются в Secrets'}
              </span>
            </div>
            {activeAccount?.ok && (
              <p className="mt-1 font-mono text-[11px] text-emerald-600 tabular-nums dark:text-emerald-400">
                Доступно: {formatUsd(activeAccount.availableUsdt ?? 0, false)}
                {typeof activeAccount.walletUsdt === 'number' &&
                  activeAccount.walletUsdt !== activeAccount.availableUsdt && (
                    <span className="ml-2 text-slate-500 dark:text-slate-400">
                      · Кошелёк: {formatUsd(activeAccount.walletUsdt, false)}
                    </span>
                  )}
              </p>
            )}
            {activeAccount?.configured && !activeAccount.ok && (
              <p className="mt-1 text-[11px] text-rose-500">{activeAccount.error}</p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs dark:border-[#243044]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-white">Сеть исполнения</span>
              <span
                className={`font-mono font-semibold ${
                  botStatus.apiEnv.useTestnet
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {botStatus.apiEnv.useTestnet ? 'Testnet (тестовая)' : 'Mainnet (боевая)'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              После добавления Secrets перезагрузите превью или нажмите проверку баланса.
            </p>
          </div>
        </div>
      </section>

      {/* 2 Dedicated Trading Mode Windows */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setStrategyTab('spike')}
          className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-left transition-colors ${
            strategyTab === 'spike'
              ? 'border-blue-500 bg-blue-50/70 shadow-sm dark:border-blue-500/70 dark:bg-blue-500/10'
              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-[#1E2736] dark:bg-[#121821] dark:hover:border-[#2C3A52]'
          }`}
        >
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                Обычная торговля
              </span>
              {cfg.entryMode === 'spike' && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Активен
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Пробой качественного уровня строго 1 свечой — вход от части за уровнем, TP перед уровнем.
            </p>
          </div>
          <span
            className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${
              cfg.entryMode === 'spike' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => setStrategyTab('cascade_only')}
          className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-left transition-colors ${
            strategyTab === 'cascade_only'
              ? 'border-cyan-500 bg-cyan-50/70 shadow-sm dark:border-cyan-500/70 dark:bg-cyan-500/10'
              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-[#1E2736] dark:bg-[#121821] dark:hover:border-[#2C3A52]'
          }`}
        >
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                Торговля каскадов
              </span>
              {cfg.entryMode === 'cascade_only' && (
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-700 dark:text-cyan-300">
                  Активен
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Строго по прострелам уровней структуры ZigZag и вашим ручным каскадам.
            </p>
          </div>
          <span
            className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${
              cfg.entryMode === 'cascade_only' ? 'bg-cyan-500' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          />
        </button>
      </div>

      {/* Parameters + Custom Coins / Manual Tester */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.6fr_1fr]">
        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {strategyTab === 'cascade_only'
                  ? 'Торговля каскадов — параметры'
                  : 'Обычная торговля — параметры'}
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {strategyTab === 'cascade_only'
                  ? 'ЛОНГ-каскад (пробой вверх ≥ %) → SHORT · ШОРТ-каскад (пробой вниз ≥ %) → LONG. Меньшие пробои игнорируются.'
                  : 'Учитывается только часть свечи ПОСЛЕ пробоя уровня (не вся свеча). Тейк-профит ставится перед уровнем на заданный отступ.'}
              </p>
            </div>
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap"
            >
              Сохранить параметры
            </button>
          </div>

          {cfg.entryMode !== strategyTab && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/[0.08] dark:text-amber-200">
              <span>
                Сейчас у бота активен другой режим:{' '}
                <strong>
                  {cfg.entryMode === 'cascade_only' ? 'Торговля каскадов' : 'Обычная торговля'}
                </strong>
                .
              </span>
              <button
                type="button"
                onClick={() => void onUpdateConfig({ entryMode: strategyTab })}
                className="rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 whitespace-nowrap dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
              >
                {strategyTab === 'cascade_only'
                  ? 'Включить торговлю каскадов'
                  : 'Включить обычную торговлю'}
              </button>
            </div>
          )}

          {(() => {
            const effMarket = draft.market ?? cfg.market;
            const effMargin = Number(draft.marginUsdt ?? cfg.marginUsdt) || 0;
            const effLev = effMarket === 'futures' ? Math.max(1, Number(draft.leverage ?? cfg.leverage) || 1) : 1;
            const effNotional = effMargin * effLev;
            const minNotional = effMarket === 'futures' ? 5 : 1;
            const avail = activeAccount?.ok ? activeAccount.availableUsdt ?? 0 : null;
            const overBalance = avail !== null && effMargin > avail;
            const underMin = effNotional < minNotional;
            const neededLev =
              effMarket === 'futures' && effMargin > 0
                ? Math.ceil(minNotional / effMargin)
                : null;
            const canFitFutures =
              effMarket === 'futures' && avail !== null && avail >= 0.11;
            const handleFitBalance = async () => {
              if (!avail || avail <= 0.1) return;
              const fitMargin = Math.max(0.1, Math.floor(avail * 0.9 * 100) / 100);
              const fitLev =
                effMarket === 'futures'
                  ? Math.min(50, Math.max(1, Math.ceil(5.2 / fitMargin)))
                  : 1;
              const patch: Partial<BotConfig> = {
                marginUsdt: fitMargin,
                leverage: fitLev,
                dcaEnabled: fitMargin * 2 <= avail ? draft.dcaEnabled : false,
                dcaOrderUsdt: fitMargin,
                dcaMaxTotalUsdt: Math.max(fitMargin, Math.floor(avail * 100) / 100),
              };
              setDraft((prev) => ({ ...prev, ...patch }));
              await onUpdateConfig(patch);
            };
            return (
              <div
                className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                  underMin || overBalance
                    ? 'border-amber-500/40 bg-amber-50/70 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/[0.08] dark:text-amber-200'
                    : 'border-emerald-500/30 bg-emerald-50/60 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/[0.06] dark:text-emerald-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold tabular-nums">
                    Объём ордера: ${effNotional.toFixed(2)}
                    {effLev > 1 ? ` ($${effMargin.toFixed(2)} × ${effLev}x)` : ''}
                    <span className="ml-2 font-sans text-[11px] font-normal opacity-80">
                      · мин. биржи ≈ ${minNotional.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-[11px] opacity-90">
                    {overBalance && avail !== null
                      ? `Сумма $${effMargin.toFixed(2)} больше доступного баланса $${avail.toFixed(2)}.`
                      : underMin
                      ? neededLev !== null && neededLev <= 50
                        ? `Меньше минимума биржи — нужно плечо от ${neededLev}x или сумма от $${(minNotional / effLev).toFixed(2)}.`
                        : `Меньше минимума биржи $${minNotional.toFixed(2)}.`
                      : 'Объём подходит под минимальные требования биржи.'}
                  </div>
                </div>
                {canFitFutures && (
                  <button
                    type="button"
                    onClick={() => void handleFitBalance()}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 whitespace-nowrap dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                  >
                    Подогнать под ${avail!.toFixed(2)}
                  </button>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 gap-3.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Биржа</span>
              <select
                value={draft.exchange ?? 'bybit'}
                onChange={(e) => setDraft({ ...draft, exchange: e.target.value as ExchangeId })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value="bybit">Bybit</option>
                <option value="binance">Binance</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Рынок</span>
              <select
                value={draft.market ?? 'futures'}
                onChange={(e) => setDraft({ ...draft, market: e.target.value as MarketType })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value="futures">Фьючерсы (USDT-M)</option>
                <option value="spot">Спот</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Логика сделок</span>
              <select
                value={draft.directionMode ?? 'contrarian'}
                onChange={(e) =>
                  setDraft({ ...draft, directionMode: e.target.value as DirectionMode })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value="dip_long">Просадка → LONG (купить и ждать рост)</option>
                <option value="pump_short">Памп → SHORT (продать и ждать откат)</option>
                <option value="contrarian">Обе стороны (просадка→LONG, памп→SHORT)</option>
              </select>
            </label>

            {strategyTab === 'cascade_only' ? (
              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">
                  Мин. прострел уровня (%)
                </span>
                <input
                  type="number"
                  min={0.05}
                  max={50}
                  step={0.1}
                  value={draft.spikeThresholdPct ?? 2.0}
                  onChange={(e) =>
                    setDraft({ ...draft, spikeThresholdPct: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>
            ) : (
              <label className="flex flex-col gap-1">
                <span
                  className="text-slate-500 dark:text-slate-400"
                  title="От какого % пробоя СТРОГО за уровнем бот открывает сделку (минимум 1%). Верхнего лимита нет — чем длиннее пробойная свеча, тем больше прибыль до TP."
                >
                  Мин. пробой для сработки (%, от 1)
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  step={0.1}
                  value={draft.singleCandleMinBreakPct ?? 1.0}
                  onChange={(e) =>
                    setDraft({ ...draft, singleCandleMinBreakPct: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>
            )}

            <label className="flex flex-col gap-1">
              <span
                className="text-slate-500 dark:text-slate-400"
                title="Если свеча летит 3→5→7%+, бот ждёт пик и входит на откате. 0 = вход сразу на пороге."
              >
                Откат от пика (%, 0=сразу)
              </span>
              <input
                type="number"
                min={0}
                max={10}
                step={0.05}
                value={draft.entryPullbackPct ?? 0.35}
                onChange={(e) =>
                  setDraft({ ...draft, entryPullbackPct: Number(e.target.value) })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-cyan-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-cyan-300"
              />
            </label>

            {strategyTab === 'cascade_only' ? (
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Таймфрейм каскадов</span>
                  <select
                    value={draft.cascadeTf ?? '5m'}
                    onChange={(e) =>
                      setDraft({ ...draft, cascadeTf: e.target.value as KlineInterval })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  >
                    <option value="1m">1м</option>
                    <option value="3m">3м</option>
                    <option value="5m">5м</option>
                    <option value="15m">15м</option>
                    <option value="30m">30м</option>
                    <option value="1h">1ч</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Структура ZigZag</span>
                  <select
                    value={draft.cascadeSensitivity ?? 'normal'}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        cascadeSensitivity: e.target.value as BotConfig['cascadeSensitivity'],
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  >
                    <option value="fine">Мелкие</option>
                    <option value="normal">Средние</option>
                    <option value="major">Крупные</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Уровней на сторону</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    step={1}
                    value={draft.cascadeMaxLevels ?? 4}
                    onChange={(e) =>
                      setDraft({ ...draft, cascadeMaxLevels: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Разворот % (0 = авто)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.1}
                    value={draft.cascadeReversalPct ?? 0}
                    onChange={(e) =>
                      setDraft({ ...draft, cascadeReversalPct: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Таймфрейм 1 свечи</span>
                  <select
                    value={draft.singleCandleTf ?? '5m'}
                    onChange={(e) =>
                      setDraft({ ...draft, singleCandleTf: e.target.value as KlineInterval })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  >
                    <option value="1m">1м</option>
                    <option value="3m">3м</option>
                    <option value="5m">5м</option>
                    <option value="15m">15м</option>
                    <option value="30m">30м</option>
                    <option value="1h">1ч</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span
                    className="text-slate-500 dark:text-slate-400"
                    title="Это НЕ цель прибыли, а только маленький отступ перед самим уровнем (например 0.15–0.20%). Прибыль = вся длина пробоя минус этот отступ."
                  >
                    Отступ TP от уровня (%, не прибыль)
                  </span>
                  <input
                    type="number"
                    min={0.02}
                    max={5}
                    step={0.05}
                    value={draft.singleCandleTpBufferPct ?? 0.2}
                    onChange={(e) =>
                      setDraft({ ...draft, singleCandleTpBufferPct: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-emerald-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-emerald-400"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span
                    className="text-slate-500 dark:text-slate-400"
                    title="Качественная — меньше, но более крупные и чистые уровни. Активная (A) — больше локальных уровней по тренду и диапазону."
                  >
                    Режим уровней
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-[#171F2C]">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          singleCandleStyle: 'quality',
                          singleCandleMinQuality: 52,
                        })
                      }
                      className={`rounded-md px-2 py-1.5 text-[11px] font-bold transition-colors ${
                        (draft.singleCandleStyle ?? 'quality') === 'quality'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      Качественная
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          singleCandleStyle: 'active',
                          singleCandleMinQuality: 28,
                        })
                      }
                      className={`rounded-md px-2 py-1.5 text-[11px] font-bold transition-colors ${
                        draft.singleCandleStyle === 'active'
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      Активная (A)
                    </button>
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span
                    className="text-slate-500 dark:text-slate-400"
                    title="Оценка силы и чистоты уровня (0–95). Чем выше значение, тем более чистые и подтверждённые уровни берёт бот."
                  >
                    Мин. качество уровня (0–95)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={95}
                    step={5}
                    value={draft.singleCandleMinQuality ?? 52}
                    onChange={(e) =>
                      setDraft({ ...draft, singleCandleMinQuality: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-blue-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-blue-300"
                  />
                </label>
              </>
            )}

            {strategyTab === 'cascade_only' ? (
              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">Закрыть при прибыли +%</span>
                <input
                  type="number"
                  min={0.05}
                  max={50}
                  step={0.1}
                  value={draft.takeProfitPct ?? 1.0}
                  onChange={(e) =>
                    setDraft({ ...draft, takeProfitPct: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-emerald-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-emerald-400"
                />
              </label>
            ) : (
              <div className="flex flex-col justify-center rounded-lg border border-blue-500/25 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
                <span className="font-semibold">Мин. прибыль при сработке</span>
                <span className="mt-0.5 font-mono tabular-nums opacity-90">
                  {(draft.singleCandleMinBreakPct ?? 1).toFixed(2)}% −{' '}
                  {(draft.singleCandleTpBufferPct ?? 0.2).toFixed(2)}% ={' '}
                  {Math.max(
                    0,
                    (draft.singleCandleMinBreakPct ?? 1) - (draft.singleCandleTpBufferPct ?? 0.2)
                  ).toFixed(2)}
                  % (фикс. TP)
                </span>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Сумма сделки ($)</span>
              <input
                type="number"
                min={0.1}
                max={100000}
                step={0.1}
                value={draft.marginUsdt ?? 50}
                onChange={(e) => setDraft({ ...draft, marginUsdt: Number(e.target.value) })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Плечо (для фьючерсов)</span>
              <input
                type="number"
                min={1}
                max={50}
                step={1}
                value={draft.leverage ?? 1}
                onChange={(e) => setDraft({ ...draft, leverage: Number(e.target.value) })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Стоп-лосс (%, 0 = ждать TP)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.1}
                value={draft.stopLossPct ?? 0}
                onChange={(e) => setDraft({ ...draft, stopLossPct: Number(e.target.value) })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-rose-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-rose-400"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Какие монеты отслеживать</span>
              <select
                value={draft.watchMode ?? 'top10'}
                onChange={(e) => setDraft({ ...draft, watchMode: e.target.value as WatchMode })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value="top10">Топ-{draft.topLimit ?? 30} самых активных</option>
                <option value="custom">Только мои монеты</option>
                <option value="top10_plus_custom">Топ-{draft.topLimit ?? 30} + мои монеты</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Монет в скринере (до 30)</span>
              <select
                value={draft.topLimit ?? 30}
                onChange={(e) => setDraft({ ...draft, topLimit: Number(e.target.value) })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              >
                <option value={10}>10 монет</option>
                <option value={15}>15 монет</option>
                <option value={20}>20 монет</option>
                <option value={25}>25 монет</option>
                <option value={30}>30 монет</option>
                {![10, 15, 20, 25, 30].includes(draft.topLimit ?? 30) && (
                  <option value={draft.topLimit ?? 30}>{draft.topLimit ?? 30} монет</option>
                )}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Макс. открытых сделок</span>
              <input
                type="number"
                min={1}
                max={10}
                step={1}
                value={draft.maxOpenPositions ?? 3}
                onChange={(e) =>
                  setDraft({ ...draft, maxOpenPositions: Number(e.target.value) })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Пауза после закрытия (с)</span>
              <input
                type="number"
                min={5}
                max={3600}
                step={5}
                value={draft.cooldownSec ?? 60}
                onChange={(e) => setDraft({ ...draft, cooldownSec: Number(e.target.value) })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Трейлинг тейк-профит</span>
              {strategyTab === 'spike' ? (
                <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-[11px] font-semibold text-slate-500 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-400">
                  Фикс. TP перед уровнем (выкл.)
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setDraft({ ...draft, trailingTpEnabled: !(draft.trailingTpEnabled ?? true) })
                  }
                  className={`rounded-lg border px-3 py-2 text-left font-semibold transition-colors ${
                    (draft.trailingTpEnabled ?? true)
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-400'
                  }`}
                >
                  {(draft.trailingTpEnabled ?? true)
                    ? 'Включён (тянет прибыль)'
                    : 'Выключен (обычный TP)'}
                </button>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Откат трейлинга (%)</span>
              <input
                type="number"
                min={0.05}
                max={10}
                step={0.05}
                disabled={strategyTab === 'spike' || !(draft.trailingTpEnabled ?? true)}
                value={draft.trailingCallbackPct ?? 0.3}
                onChange={(e) =>
                  setDraft({ ...draft, trailingCallbackPct: Number(e.target.value) })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-amber-700 tabular-nums disabled:opacity-45 dark:border-[#243044] dark:bg-[#171F2C] dark:text-amber-400"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Дневной лимит убытка ($, 0=выкл)</span>
              <input
                type="number"
                min={0}
                max={100000}
                step={10}
                value={draft.dailyLossLimitUsd ?? 50}
                onChange={(e) =>
                  setDraft({ ...draft, dailyLossLimitUsd: Number(e.target.value) })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-semibold text-rose-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-rose-400"
              />
            </label>
          </div>

          <div className="mt-4 rounded-lg border border-violet-500/25 bg-violet-50/40 p-3.5 dark:border-violet-500/30 dark:bg-violet-500/[0.06]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Авто-усреднение (DCA)
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Если цена идёт против позиции, бот докупает через заданный шаг, но не превышая лимит бюджета на сделку.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDraft({ ...draft, dcaEnabled: !(draft.dcaEnabled ?? true) })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  (draft.dcaEnabled ?? true)
                    ? 'border-violet-500/50 bg-violet-600 text-white hover:bg-violet-500'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-400'
                }`}
              >
                {(draft.dcaEnabled ?? true) ? 'Включено' : 'Выключено'}
              </button>
            </div>

            <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">Шаг против цены (%)</span>
                <input
                  type="number"
                  min={0.1}
                  max={50}
                  step={0.1}
                  disabled={!(draft.dcaEnabled ?? true)}
                  value={draft.dcaStepPct ?? 1.5}
                  onChange={(e) =>
                    setDraft({ ...draft, dcaStepPct: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-semibold text-violet-700 tabular-nums disabled:opacity-45 dark:border-[#243044] dark:bg-[#171F2C] dark:text-violet-300"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">Сумма докупки ($)</span>
                <input
                  type="number"
                  min={0.1}
                  max={100000}
                  step={0.1}
                  disabled={!(draft.dcaEnabled ?? true)}
                  value={draft.dcaOrderUsdt ?? 50}
                  onChange={(e) =>
                    setDraft({ ...draft, dcaOrderUsdt: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums disabled:opacity-45 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">Лимит на сделку ($)</span>
                <input
                  type="number"
                  min={0.1}
                  max={500000}
                  step={0.5}
                  disabled={!(draft.dcaEnabled ?? true)}
                  value={draft.dcaMaxTotalUsdt ?? 200}
                  onChange={(e) =>
                    setDraft({ ...draft, dcaMaxTotalUsdt: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums disabled:opacity-45 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-slate-500 dark:text-slate-400">Макс. докупок</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  disabled={!(draft.dcaEnabled ?? true)}
                  value={draft.dcaMaxOrders ?? 3}
                  onChange={(e) =>
                    setDraft({ ...draft, dcaMaxOrders: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums disabled:opacity-45 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>
            </div>
          </div>
        </form>

        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Мои монеты для бота
            </h3>
            <form onSubmit={(e) => void handleAddCustomCoin(e)} className="my-3 flex gap-2">
              <input
                type="text"
                value={customCoin}
                onChange={(e) => setCustomCoin(e.target.value.toUpperCase())}
                placeholder="Напр. DOGE"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Добавить
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {cfg.customSymbols.map((sym) => (
                <span
                  key={sym}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold text-slate-800 dark:bg-[#171F2C] dark:text-slate-200"
                >
                  {sym}
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateConfig({
                        customSymbols: cfg.customSymbols.filter((c) => c !== sym),
                      })
                    }
                    className="text-slate-400 hover:text-rose-500"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Тестовая сделка на {exName} ({cfg.mode === 'live' ? 'LIVE' : 'ДЕМО'})
            </h3>
            <p className="mt-0.5 mb-3 text-xs text-slate-500 dark:text-slate-400">
              Откройте сделку вручную, чтобы проверить авто-закрытие по TP +{cfg.takeProfitPct}%.
            </p>
            <input
              type="text"
              value={manualSym}
              onChange={(e) => setManualSym(e.target.value.toUpperCase())}
              className="mb-3 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-semibold text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  void onManualTrade({ exchange: cfg.exchange, symbol: manualSym, side: 'LONG' })
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                LONG
              </button>
              <button
                type="button"
                disabled={cfg.market === 'spot'}
                onClick={() =>
                  void onManualTrade({ exchange: cfg.exchange, symbol: manualSym, side: 'SHORT' })
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-40"
              >
                <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                SHORT
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Live Peak-Momentum Breakouts Being Tracked */}
      {botStatus.pendingBreakouts && botStatus.pendingBreakouts.length > 0 && (
        <section className="rounded-xl border border-cyan-500/40 bg-cyan-50/60 p-4 dark:border-cyan-500/35 dark:bg-cyan-500/[0.07]">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-cyan-900 dark:text-cyan-200">
              Отслеживание пика прострела ({botStatus.pendingBreakouts.length})
            </h3>
            <span className="text-[11px] text-cyan-700 dark:text-cyan-300/80">
              Свеча идёт дальше порога — бот ждёт лучшую цену и войдёт при откате {cfg.entryPullbackPct}%
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {botStatus.pendingBreakouts.map((pb) => {
              const sign = pb.tradeSide === 'SHORT' ? '+' : '−';
              return (
                <div
                  key={pb.key}
                  className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-white px-3 py-1.5 font-mono text-[11px] tabular-nums dark:bg-[#121821]"
                >
                  <span className="font-bold text-slate-900 dark:text-white">{pb.baseAsset}</span>
                  <span
                    className={`font-bold ${
                      pb.tradeSide === 'SHORT'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    → {pb.tradeSide}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    сейчас {sign}{pb.currentMovePct.toFixed(2)}%
                  </span>
                  <span className="font-bold text-cyan-700 dark:text-cyan-300">
                    пик {sign}{pb.bestMovePct.toFixed(2)}%
                  </span>
                  <span className="text-slate-400">
                    откат {pb.pullbackPct.toFixed(2)}%/{pb.targetPullbackPct}%
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Open Positions */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-[#1E2736]">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Активные сделки ({botStatus.openPositions.length})
          </h3>
          {botStatus.openPositions.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`font-mono text-xs font-bold tabular-nums ${
                  botStatus.stats.totalUnrealizedPnl >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {botStatus.stats.totalUnrealizedPnl >= 0 ? 'Итого прибыль: +' : 'Итого убыток: −'}$
                {Math.abs(botStatus.stats.totalUnrealizedPnl).toFixed(2)}
              </span>
              {botStatus.openPositions.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void onCloseAllPositions(false)}
                    className="rounded border border-rose-300 px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-400 dark:hover:bg-rose-500/15"
                  >
                    Закрыть все ({botStatus.openPositions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => void onCloseAllPositions(true)}
                    title="Убрать все сделки из списка без отправки ордеров на биржу"
                    className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:text-slate-300 dark:hover:bg-[#1C2636]"
                  >
                    Снять все
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        {/* Mobile Open Positions Cards */}
        <div className="divide-y divide-slate-100 md:hidden dark:divide-[#1A2230]">
          {!botStatus.openPositions.length ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Открытых сделок нет. Запустите бота или откройте тест вручную.
            </div>
          ) : (
            botStatus.openPositions.map((pos) => (
              <div key={`mp-${pos.id}`} className="space-y-2 px-3 py-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {pos.baseAsset}
                      </span>
                      <span
                        className={`font-mono text-xs font-bold ${
                          pos.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {pos.side}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {pos.mode === 'live' ? 'LIVE' : 'ДЕМО'} · ${pos.marginUsdt.toFixed(0)}
                        {pos.leverage > 1 ? `×${pos.leverage}` : ''}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {formatPrice(pos.entryPrice, pos.entryPrice)} →{' '}
                      {formatPrice(pos.currentPrice, pos.entryPrice)}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div
                      className={`text-sm font-bold ${
                        pos.unrealizedPnlUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {pos.unrealizedPnlUsd >= 0 ? '+' : '−'}$
                      {Math.abs(pos.unrealizedPnlUsd).toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {formatPct(pos.unrealizedMovePct, 2, true)} · TP +{pos.takeProfitPct}%
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void onClosePosition(pos.id, false)}
                    className="rounded-md border border-rose-300 px-3 py-1.5 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-400"
                  >
                    Закрыть
                  </button>
                  <button
                    type="button"
                    onClick={() => void onClosePosition(pos.id, true)}
                    className="rounded-md border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-500 dark:border-[#243044] dark:text-slate-400"
                  >
                    Снять
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]">
                <th className="px-4 py-2.5">Монета</th>
                <th className="px-3 py-2.5">Сторона</th>
                <th className="px-3 py-2.5 text-right">Вход</th>
                <th className="px-3 py-2.5 text-right">Текущая</th>
                <th className="px-3 py-2.5 text-right">Сумма</th>
                <th className="px-3 py-2.5 text-right">Цель TP / SL</th>
                <th className="px-3 py-2.5 text-right">PnL (движение)</th>
                <th className="px-4 py-2.5 text-right">Закрыть</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1A2230]">
              {!botStatus.openPositions.length ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                    Открытых сделок нет. Запустите бота или откройте тест вручную.
                  </td>
                </tr>
              ) : (
                botStatus.openPositions.map((pos) => (
                  <tr key={pos.id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                      {pos.baseAsset}{' '}
                      <span className="font-sans text-[10px] font-normal text-slate-400">
                        {pos.exchange === 'bybit' ? 'BYB' : 'BIN'} · {pos.mode === 'live' ? 'LIVE' : 'ДЕМО'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`font-mono font-bold ${
                          pos.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {pos.side}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {formatPrice(pos.entryPrice, pos.entryPrice)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatPrice(pos.currentPrice, pos.entryPrice)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <div>
                        ${pos.marginUsdt.toFixed(0)}
                        {pos.dcaEnabled && pos.dcaMaxTotalUsdt > pos.marginUsdt
                          ? ` / $${pos.dcaMaxTotalUsdt.toFixed(0)}`
                          : ''}
                        {pos.leverage > 1 ? ` × ${pos.leverage}x` : ''}
                      </div>
                      {pos.dcaEnabled && (
                        <div className="text-[10px] text-violet-600 dark:text-violet-400">
                          {pos.dcaCount}/{pos.dcaMaxOrders} док.
                          {pos.nextDcaPrice
                            ? ` · след.: ${formatPrice(pos.nextDcaPrice, pos.entryPrice)}`
                            : ' · лимит'}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <div>
                        +{pos.takeProfitPct}% / {pos.stopLossPct > 0 ? `−${pos.stopLossPct}%` : 'ждать'}
                      </div>
                      {pos.trailingActive ? (
                        <div className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          Трейлинг · пик +{pos.peakMovePct.toFixed(2)}%
                        </div>
                      ) : pos.trailingTpEnabled ? (
                        <div className="text-[10px] text-slate-400">
                          трейлинг откат {pos.trailingCallbackPct}%
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <div
                        className={`font-bold ${
                          pos.unrealizedPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        <span className="mr-1 font-sans text-[10px] font-bold uppercase">
                          {pos.unrealizedPnlUsd >= 0 ? 'Прибыль' : 'Убыток'}
                        </span>
                        {pos.unrealizedPnlUsd >= 0 ? '+' : '−'}$
                        {Math.abs(pos.unrealizedPnlUsd).toFixed(2)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {formatPct(pos.unrealizedMovePct, 2, true)} цены
                        {pos.leverage > 1 ? ` · ROE ${formatPct(pos.unrealizedRoePct, 1, true)}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onClosePosition(pos.id, false)}
                          className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-600 dark:border-[#243044] dark:text-slate-200 dark:hover:bg-rose-500/15"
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
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manual Tradable Cascades Overview (only in Cascades window) */}
      {strategyTab === 'cascade_only' && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-[#1E2736]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Ручные каскады ({botStatus.manualCascades?.length ?? 0})
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              ЛОНГ-каскад (пробой вверх → SHORT) · ШОРТ-каскад (пробой вниз → LONG)
            </span>
          </div>
          {!botStatus.manualCascades?.length ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Ручных каскадов пока нет. Перейдите в «Скринер монет», откройте график и нажмите{' '}
              <strong className="text-slate-700 dark:text-slate-200">«+ Каскад»</strong> или кликните по линии авто-уровня.
            </div>
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]">
                  <th className="px-4 py-2">Монета</th>
                  <th className="px-3 py-2">Тип</th>
                  <th className="px-3 py-2 text-right">Уровень</th>
                  <th className="px-3 py-2 text-right">Пробой</th>
                  <th className="px-3 py-2 text-right">TP / SL</th>
                  <th className="px-3 py-2">Статус</th>
                  <th className="px-4 py-2 text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1A2230]">
                {botStatus.manualCascades.map((mc) => {
                  const isLong = mc.side === 'LONG';
                  return (
                    <tr key={mc.id}>
                      <td className="px-4 py-2 font-mono font-bold text-slate-900 dark:text-white">
                        {mc.baseAsset}{' '}
                        <span className="font-sans text-[10px] font-normal text-slate-400">
                          {mc.exchange === 'bybit' ? 'BYB' : 'BIN'} · {mc.market === 'futures' ? 'FUT' : 'SPOT'}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono font-bold">
                        <span className={isLong ? 'text-cyan-600 dark:text-cyan-400' : 'text-orange-600 dark:text-orange-400'}>
                          {isLong ? 'ЛОНГ → SHORT' : 'ШОРТ → LONG'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-100">
                        {onUpdateManualCascade ? (
                          <InlineNumInput
                            value={mc.price}
                            title="Уровень цены каскада (Enter для сохранения)"
                            onCommit={(next) =>
                              void onUpdateManualCascade(mc.id, { price: Number(next.toPrecision(7)) })
                            }
                            className="w-24 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                          />
                        ) : (
                          formatPrice(mc.price, mc.price)
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {onUpdateManualCascade ? (
                          <span className="inline-flex items-center gap-0.5">
                            <span className="text-[11px]">{isLong ? '+' : '−'}</span>
                            <InlineNumInput
                              value={mc.triggerPct}
                              min={0.05}
                              max={50}
                              title="Процент пробоя для входа (Enter для сохранения)"
                              onCommit={(next) =>
                                void onUpdateManualCascade(mc.id, { triggerPct: next })
                              }
                              className="w-14 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                            />
                            <span className="text-[11px] text-slate-400">%</span>
                          </span>
                        ) : (
                          <>
                            {isLong ? '+' : '−'}
                            {mc.triggerPct}%
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {onUpdateManualCascade ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="text-emerald-600 dark:text-emerald-400">+</span>
                            <InlineNumInput
                              value={mc.takeProfitPct}
                              min={0.05}
                              max={100}
                              title="Тейк-профит %"
                              onCommit={(next) =>
                                void onUpdateManualCascade(mc.id, { takeProfitPct: next })
                              }
                              className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-right font-mono text-xs font-semibold text-emerald-700 focus:border-emerald-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-emerald-300"
                            />
                            <span className="text-slate-400">/</span>
                            <InlineNumInput
                              value={mc.stopLossPct}
                              min={0}
                              max={100}
                              allowZero
                              title="Стоп-лосс % (0 = ждать без стопа)"
                              onCommit={(next) =>
                                void onUpdateManualCascade(mc.id, { stopLossPct: next })
                              }
                              className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-right font-mono text-xs font-semibold text-rose-600 focus:border-rose-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-rose-300"
                            />
                            <span className="text-[10px] text-slate-400">%</span>
                          </span>
                        ) : (
                          <>
                            <span className="text-emerald-600 dark:text-emerald-400">+{mc.takeProfitPct}%</span>
                            <span className="text-slate-400"> / </span>
                            <span className="text-rose-500">
                              {mc.stopLossPct > 0 ? `−${mc.stopLossPct}%` : 'ждать'}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            mc.status === 'armed'
                              ? 'text-cyan-600 dark:text-cyan-400'
                              : mc.status === 'triggered'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {mc.status === 'armed' ? 'Ждёт пробоя' : mc.status === 'triggered' ? 'Сработал' : 'Пауза'}
                        </span>
                        {mc.lastError && (
                          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-rose-500">
                            <span>{mc.lastError}</span>
                            {mc.lastErrorHint && (
                              <button
                                type="button"
                                onMouseEnter={(e) => {
                                  const r = e.currentTarget.getBoundingClientRect();
                                  setActiveHint({
                                    text: mc.lastErrorHint!,
                                    rect: r,
                                    pinned: false,
                                  });
                                }}
                                onMouseLeave={() =>
                                  setActiveHint((prev) => (prev && !prev.pinned ? null : prev))
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const r = e.currentTarget.getBoundingClientRect();
                                  setActiveHint((prev) =>
                                    prev && prev.pinned && prev.text === mc.lastErrorHint
                                      ? null
                                      : { text: mc.lastErrorHint!, rect: r, pinned: true }
                                  );
                                }}
                                aria-label="Показать решение ошибки"
                                title="Наведите или нажмите, чтобы увидеть решение"
                                className="inline-flex shrink-0 items-center justify-center rounded-full text-rose-500 transition-colors hover:bg-rose-500/15 hover:text-rose-400"
                              >
                                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {onUpdateManualCascade && (
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateManualCascade(mc.id, {
                                  status: mc.status === 'armed' ? 'paused' : 'armed',
                                })
                              }
                              className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-[#243044] dark:text-slate-200 dark:hover:bg-[#1C2636]"
                            >
                              {mc.status === 'armed' ? 'Пауза' : 'Сброс'}
                            </button>
                          )}
                          {onDeleteManualCascade && (
                            <button
                              type="button"
                              onClick={() => void onDeleteManualCascade(mc.id)}
                              className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-[#243044] dark:hover:bg-rose-500/15"
                            >
                              Удалить
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </section>
      )}

      {/* Trade History & Journal */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.6fr_1fr]">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-[#1E2736]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              История сделок ({botStatus.tradeHistory.length})
            </h3>
            <div className="flex items-center gap-1.5">
              {botStatus.tradeHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const header = 'time,exchange,market,symbol,side,entry,exit,marginUsd,leverage,netPnlUsd,movePct,reason\n';
                    const rows = botStatus.tradeHistory
                      .map((t) =>
                        [
                          new Date(t.closedAt).toISOString(),
                          t.exchange,
                          t.market,
                          t.baseAsset,
                          t.side,
                          t.entryPrice,
                          t.exitPrice,
                          t.marginUsdt,
                          t.leverage,
                          t.netPnlUsd.toFixed(4),
                          t.priceMovePct.toFixed(4),
                          t.closeReason,
                        ].join(',')
                      )
                      .join('\n');
                    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `erostrading-trades-${new Date().toISOString().slice(0, 10)}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  CSV
                </button>
              )}
              <button
                type="button"
                onClick={() => void onResetDemo(1000)}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1C2636]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Сбросить демо
              </button>
            </div>
          </div>

          {/* Per-coin PnL summary strip */}
          {botStatus.tradeHistory.length > 0 && (() => {
            const byCoin = new Map<string, { pnl: number; count: number; wins: number }>();
            for (const t of botStatus.tradeHistory) {
              const cur = byCoin.get(t.baseAsset) ?? { pnl: 0, count: 0, wins: 0 };
              cur.pnl += t.netPnlUsd;
              cur.count += 1;
              if (t.netPnlUsd > 0) cur.wins += 1;
              byCoin.set(t.baseAsset, cur);
            }
            const ranked = Array.from(byCoin.entries()).sort((a, b) => b[1].pnl - a[1].pnl);
            return (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 text-[11px] dark:border-[#1A2230]">
                <span className="text-slate-400">По монетам:</span>
                {ranked.slice(0, 8).map(([coin, s]) => (
                  <span
                    key={coin}
                    className={`rounded px-1.5 py-0.5 font-mono font-semibold tabular-nums ${
                      s.pnl >= 0
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {coin} {s.pnl >= 0 ? '+' : '−'}${Math.abs(s.pnl).toFixed(2)} ({s.wins}/{s.count})
                  </span>
                ))}
              </div>
            );
          })()}
          <div className="max-h-72 overflow-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="sticky top-0 bg-white dark:bg-[#121821]">
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 dark:border-[#1A2230]">
                  <th className="px-4 py-2">Время</th>
                  <th className="px-3 py-2">Монета</th>
                  <th className="px-3 py-2">Сторона</th>
                  <th className="px-3 py-2 text-right">Вход → Выход</th>
                  <th className="px-3 py-2 text-right">Причина</th>
                  <th className="px-4 py-2 text-right">Прибыль</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1A2230]">
                {!botStatus.tradeHistory.length ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      История сделок пока пуста.
                    </td>
                  </tr>
                ) : (
                  botStatus.tradeHistory.map((trade) => (
                    <tr key={trade.id}>
                      <td className="px-4 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(trade.closedAt).toLocaleTimeString('ru-RU')}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                        {trade.baseAsset}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`font-mono font-bold ${
                            trade.side === 'LONG'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {trade.side}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                        {formatPrice(trade.entryPrice, trade.entryPrice)} →{' '}
                        {formatPrice(trade.exitPrice, trade.entryPrice)}
                      </td>
                      <td className="px-3 py-2 text-right text-[11px] text-slate-500 dark:text-slate-400">
                        {REASON_LABELS[trade.closeReason]}
                      </td>
                      <td
                        className={`px-4 py-2 text-right font-mono font-bold tabular-nums ${
                          trade.netPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {trade.netPnlUsd >= 0 ? '+' : ''}
                        {formatUsd(trade.netPnlUsd, false)}{' '}
                        <span className="text-[10px] font-normal">
                          ({formatPct(trade.priceMovePct, 2, true)})
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
          <div className="border-b border-slate-200 px-4 py-3 dark:border-[#1E2736]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Журнал событий бота
            </h3>
          </div>
          <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-[#1A2230]">
            {botStatus.events.map((ev) => (
              <div key={ev.id} className="flex items-start gap-2 px-4 py-2 text-xs">
                <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                  {new Date(ev.time).toLocaleTimeString('ru-RU')}
                </span>
                <span
                  className={`min-w-0 flex-1 ${
                    ev.level === 'error'
                      ? 'text-rose-600 dark:text-rose-400'
                      : ev.level === 'warn'
                      ? 'text-amber-600 dark:text-amber-400'
                      : ev.level === 'trade'
                      ? 'font-medium text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {ev.message}
                </span>
                {ev.hint && (
                  <button
                    type="button"
                    onMouseEnter={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setActiveHint({ text: ev.hint!, rect: r, pinned: false });
                    }}
                    onMouseLeave={() =>
                      setActiveHint((prev) => (prev && !prev.pinned ? null : prev))
                    }
                    onFocus={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setActiveHint({ text: ev.hint!, rect: r, pinned: false });
                    }}
                    onBlur={() =>
                      setActiveHint((prev) => (prev && !prev.pinned ? null : prev))
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      const r = e.currentTarget.getBoundingClientRect();
                      setActiveHint((prev) =>
                        prev && prev.pinned && prev.text === ev.hint
                          ? null
                          : { text: ev.hint!, rect: r, pinned: true }
                      );
                    }}
                    aria-label="Как исправить ошибку"
                    title="Наведите или нажмите, чтобы увидеть решение"
                    className={`mt-0.5 inline-flex shrink-0 items-center justify-center rounded-full p-0.5 transition-colors ${
                      ev.level === 'error'
                        ? 'text-rose-500 hover:bg-rose-500/15 hover:text-rose-400'
                        : 'text-amber-500 hover:bg-amber-500/15 hover:text-amber-400'
                    }`}
                  >
                    <HelpCircle className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Floating solution popover for error/warning ? buttons (never clipped by scroll containers) */}
      {activeHint && (() => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const boxW = Math.min(320, vw - 24);
        const left = Math.max(12, Math.min(vw - boxW - 12, activeHint.rect.right - boxW));
        const openAbove = activeHint.rect.bottom + 130 > vh && activeHint.rect.top > 140;
        const topStyle = openAbove
          ? { bottom: `${Math.max(12, vh - activeHint.rect.top + 8)}px` }
          : { top: `${Math.min(vh - 120, activeHint.rect.bottom + 8)}px` };
        return (
          <div
            role="tooltip"
            style={{ left: `${left}px`, width: `${boxW}px`, ...topStyle }}
            onMouseEnter={() => setActiveHint((prev) => prev)}
            onMouseLeave={() => setActiveHint((prev) => (prev && !prev.pinned ? null : prev))}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 rounded-lg border border-slate-300 bg-slate-900 p-3 text-xs leading-relaxed text-slate-100 shadow-2xl dark:border-[#334155] dark:bg-[#0B1220]"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-cyan-400">
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Как исправить
              </span>
              {activeHint.pinned && (
                <button
                  type="button"
                  onClick={() => setActiveHint(null)}
                  aria-label="Закрыть подсказку"
                  className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-200">{activeHint.text}</p>
          </div>
        );
      })()}
    </div>
  );
}
