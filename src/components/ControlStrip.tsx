import { useState, type FormEvent } from 'react';
import { Moon, Pause, Play, RefreshCw, Search, Star, Sun } from 'lucide-react';
import { POPULAR_SYMBOLS, getTickStepOptions } from '../constants/exchanges';
import type { ConnectionState } from '../hooks/useOrderBooks';
import type { ExchangeId, MarketType, UserSettings } from '../types/market';

interface ControlStripProps {
  settings: UserSettings;
  connectionState: ConnectionState;
  isPaused: boolean;
  referencePrice: number;
  lastUpdatedAt: number | null;
  showTickStep?: boolean;
  onSelectSymbol: (symbol: string) => boolean;
  onToggleFavorite: (symbol: string) => void;
  onTogglePause: () => void;
  onRefreshNow: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onSwitchMarket: (market: MarketType) => void;
  onSwitchExchange: (exchange: ExchangeId) => void;
}

export function ControlStrip({
  settings,
  connectionState,
  isPaused,
  referencePrice,
  lastUpdatedAt,
  showTickStep = false,
  onSelectSymbol,
  onToggleFavorite,
  onTogglePause,
  onRefreshNow,
  onUpdateSettings,
  onSwitchMarket,
  onSwitchExchange,
}: ControlStripProps) {
  const [tickerInput, setTickerInput] = useState('');
  const [tickerError, setTickerError] = useState<string | null>(null);

  const isFav = settings.favorites.includes(settings.symbol);
  const quickList = Array.from(
    new Set([...settings.favorites, ...POPULAR_SYMBOLS.slice(0, 6)])
  ).slice(0, 7);

  const tickOptions = getTickStepOptions(referencePrice);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!tickerInput.trim()) return;
    const ok = onSelectSymbol(tickerInput);
    if (ok) {
      setTickerInput('');
      setTickerError(null);
    } else {
      setTickerError('2–12 лат. букв');
    }
  };

  const stateMeta: Record<ConnectionState, { label: string; dot: string; text: string }> = {
    live: {
      label: 'В эфире',
      dot: 'bg-emerald-500',
      text: 'text-emerald-700 dark:text-emerald-400',
    },
    connecting: {
      label: 'Подключение',
      dot: 'bg-amber-500',
      text: 'text-amber-700 dark:text-amber-400',
    },
    paused: {
      label: 'Пауза',
      dot: 'bg-slate-400',
      text: 'text-slate-600 dark:text-slate-400',
    },
    error: {
      label: 'Повтор связи',
      dot: 'bg-rose-500',
      text: 'text-rose-700 dark:text-rose-400',
    },
  };

  const meta = stateMeta[connectionState];

  return (
    <section className="border-b border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#0F141C]">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2 px-3 py-2 sm:gap-3 sm:px-6 sm:py-2.5 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Single Exchange selector + Market selector + Asset switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-[#171F2C]"
            role="group"
            aria-label="Выбор биржи"
          >
            <button
              type="button"
              onClick={() => onSwitchExchange('bybit')}
              className={`rounded px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                settings.activeExchange === 'bybit'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Bybit
            </button>
            <button
              type="button"
              onClick={() => onSwitchExchange('binance')}
              className={`rounded px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                settings.activeExchange === 'binance'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Binance
            </button>
          </div>

          <div
            className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-[#171F2C]"
            role="group"
            aria-label="Тип рынка"
          >
            <button
              type="button"
              onClick={() => onSwitchMarket('futures')}
              className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                settings.market === 'futures'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Фьючерсы
            </button>
            <button
              type="button"
              onClick={() => onSwitchMarket('spot')}
              className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                settings.market === 'spot'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Спот
            </button>
          </div>

          <div className="flex items-center gap-1 pr-1">
            <button
              type="button"
              onClick={() => onToggleFavorite(settings.symbol)}
              title={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
              aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
              className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-amber-500 dark:hover:bg-slate-800"
            >
              <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
              {settings.symbol}/USDT
            </span>
          </div>

          <div className="flex w-full items-center gap-1 overflow-x-auto pb-0.5 sm:w-auto sm:pb-0">
            {quickList.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectSymbol(sym)}
                className={`rounded-md px-2 py-1 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  sym === settings.symbol
                    ? 'bg-slate-900 text-white dark:bg-[#263246]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-[#171F2C] dark:text-slate-300 dark:hover:bg-[#1F2A3B]'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={tickerInput}
              onChange={(e) => {
                setTickerInput(e.target.value.toUpperCase());
                if (tickerError) setTickerError(null);
              }}
              placeholder="Тикер…"
              aria-label="Ввести свой тикер"
              className="w-24 rounded-md border border-slate-200 bg-slate-50 py-1 pl-7 pr-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#141B26] dark:text-slate-100"
            />
            {tickerError && (
              <span className="ml-2 text-xs text-rose-500 whitespace-nowrap">{tickerError}</span>
            )}
          </form>
        </div>

        {/* Right: Step (only on orderbook), live status, refresh, theme */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {showTickStep && (
            <label className="hidden items-center gap-1 text-slate-500 xl:flex dark:text-slate-400">
              <span>Шаг:</span>
              <select
                value={settings.tickStep}
                onChange={(e) => onUpdateSettings({ tickStep: Number(e.target.value) })}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-[#243044] dark:bg-[#141B26] dark:text-slate-100"
              >
                {tickOptions.map((step) => (
                  <option key={step} value={step}>
                    {step === 0 ? 'Авто' : step}
                  </option>
                ))}
              </select>
            </label>
          )}

          {lastUpdatedAt && (
            <span className="hidden font-mono text-[11px] text-slate-400 tabular-nums 2xl:inline">
              {new Date(lastUpdatedAt).toLocaleTimeString('ru-RU')}
            </span>
          )}

          <button
            type="button"
            onClick={onTogglePause}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-semibold transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-[#243044] dark:bg-[#141B26] dark:hover:bg-[#1C2636]"
          >
            <span className={`h-2 w-2 rounded-full ${meta.dot}`} aria-hidden="true" />
            <span className={meta.text}>{meta.label}</span>
            {isPaused ? (
              <Play className="ml-0.5 h-3 w-3 text-slate-500 dark:text-slate-300" />
            ) : (
              <Pause className="ml-0.5 h-3 w-3 text-slate-500 dark:text-slate-300" />
            )}
          </button>

          <button
            type="button"
            onClick={onRefreshNow}
            title="Обновить сейчас"
            aria-label="Обновить данные сейчас"
            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 dark:border-[#243044] dark:bg-[#141B26] dark:text-slate-300 dark:hover:bg-[#1C2636]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            title={settings.theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
            aria-label="Переключить тему"
            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 dark:border-[#243044] dark:bg-[#141B26] dark:text-slate-300 dark:hover:bg-[#1C2636]"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
