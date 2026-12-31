import { useMemo, useState } from 'react';
import { ChevronDown, RefreshCw, SlidersHorizontal, Zap } from 'lucide-react';
import type {
  BotConfig,
  BotStatusPayload,
  RulerMeasureMode,
  TradeDirectionMode,
  VolatilityCycleKind,
  WavePreset,
} from '../types/market';
import { clampTpBeforeLevel, computeDcaAmounts, computeDcaPlan, WAVE_PRESETS } from '../utils/waves';
import { WaveTerminalChart } from './WaveTerminalChart';
import { TrailingSchematic } from './TrailingSchematic';

interface StrategyViewProps {
  status: BotStatusPayload;
  selectedSymbol: string;
  onUpdateConfig: (patch: Partial<BotConfig>) => void;
  onAnalyzeVolatility?: () => Promise<boolean>;
  onApplyVolatilityProposal?: () => Promise<boolean>;
  onDismissVolatilityProposal?: () => Promise<boolean>;
}

const PRESET_ORDER: WavePreset[] = ['large', 'normal', 'frequent'];

const RULER_MODES: Array<{ id: RulerMeasureMode; title: string; desc: string }> = [
  {
    id: 'level_to_extreme',
    title: 'От уровня до края',
    desc: 'Рекомендуется · строго за уровнем',
  },
  {
    id: 'level_to_close',
    title: 'От уровня до закрытия',
    desc: 'Только если тело закрылось за уровнем',
  },
  {
    id: 'full_candle',
    title: 'Весь размер свечи',
    desc: 'От min до max всей пробивной свечи',
  },
];

const DIRECTION_MODES: Array<{ id: TradeDirectionMode; title: string; desc: string }> = [
  {
    id: 'rebound',
    title: 'Отскок от уровня',
    desc: 'Пробой вниз → Лонг · пробой вверх → Шорт',
  },
  {
    id: 'breakout',
    title: 'По пробою',
    desc: 'Пробой вниз → Шорт · пробой вверх → Лонг',
  },
];

export function StrategyView({
  status,
  selectedSymbol,
  onUpdateConfig,
  onAnalyzeVolatility,
  onApplyVolatilityProposal,
  onDismissVolatilityProposal,
}: StrategyViewProps) {
  const { config } = status;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [volBusy, setVolBusy] = useState(false);

  const previewSymbol =
    selectedSymbol || status.volatileTop10[0]?.symbol || 'BTCUSDT';
  const previewPrice = status.volatileTop10.find((r) => r.symbol === previewSymbol)?.price;

  const dcaAmounts = useMemo(
    () =>
      computeDcaAmounts({
        baseMarginUsdt: config.marginUsdt,
        dcaEnabled: config.dcaEnabled,
        dcaMode: config.dcaMode,
        dcaCount: config.dcaCount,
        dcaMultiplier: config.dcaMultiplier,
        dcaManualAmounts: config.dcaManualAmounts,
      }),
    [
      config.marginUsdt,
      config.dcaEnabled,
      config.dcaMode,
      config.dcaCount,
      config.dcaMultiplier,
      config.dcaManualAmounts,
    ]
  );

  // Parallel example trade schematics from a $100.00 level: UP break (resistance) & DOWN break (support)
  const buildSchematic = (breakSide: 'HIGH' | 'LOW') => {
    const levelP = 100;
    const isRebound = config.tradeDirection === 'rebound';
    const tradeSide: 'LONG' | 'SHORT' =
      breakSide === 'HIGH' ? (isRebound ? 'SHORT' : 'LONG') : isRebound ? 'LONG' : 'SHORT';
    const entryP =
      breakSide === 'HIGH'
        ? levelP * (1 + config.entryOffsetPct / 100)
        : levelP * (1 - config.entryOffsetPct / 100);
    const tpCalc = clampTpBeforeLevel({
      tradeSide,
      direction: config.tradeDirection,
      levelPrice: levelP,
      entryPrice: entryP,
      takeProfitPct: config.takeProfitPct,
    });
    const plan = computeDcaPlan({
      side: tradeSide,
      entryPrice: entryP,
      baseMarginUsdt: config.marginUsdt,
      leverage: config.leverage,
      takeProfitPct: config.takeProfitPct,
      levelPrice: levelP,
      direction: config.tradeDirection,
      dcaEnabled: config.dcaEnabled,
      dcaMode: config.dcaMode,
      dcaStepPct: config.dcaStepPct,
      dcaCount: config.dcaCount,
      dcaMultiplier: config.dcaMultiplier,
      dcaManualAmounts: config.dcaManualAmounts,
    });
    return { breakSide, tradeSide, levelP, entryP, tpP: tpCalc.tpPrice, tpCalc, plan };
  };

  const schematics = useMemo(
    () => ({
      up: buildSchematic('HIGH'),
      down: buildSchematic('LOW'),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      config.tradeDirection,
      config.entryOffsetPct,
      config.takeProfitPct,
      config.marginUsdt,
      config.leverage,
      config.dcaEnabled,
      config.dcaMode,
      config.dcaStepPct,
      config.dcaCount,
      config.dcaMultiplier,
      config.dcaManualAmounts,
    ]
  );
  const schematic = schematics.down;

  const handleManualAmountChange = (index: number, rawVal: string) => {
    const num = Math.max(1, Number(rawVal) || config.marginUsdt);
    const next = [...config.dcaManualAmounts];
    while (next.length < config.dcaCount) {
      next.push(config.marginUsdt);
    }
    next[index] = Math.round(num * 100) / 100;
    onUpdateConfig({ dcaManualAmounts: next });
  };

  return (
    <div className="space-y-4">
      {config.ultraScalpEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5 text-[13px] font-bold text-amber-300">
            <Zap className="h-4 w-4 shrink-0" />
            <span>
              Сейчас работает отдельный режим «Ультра-быстрый скальпинг» (порог ≥
              {config.ultraScalpTriggerPct}% от хая/лоя 3 пред. 1м-свечей, реакция мгновенно по тику).
              Торговля по волнам и уровням ниже отключена.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onUpdateConfig({ ultraScalpEnabled: false })}
            className="rounded-lg border border-amber-400/50 bg-[#181207] px-3 py-1.5 text-[12px] font-bold text-amber-200 transition-colors hover:bg-amber-500/20"
          >
            Вернуться к волнам
          </button>
        </div>
      )}

      {/* Standalone Ultra-Fast Scalping Card */}
      <section
        className={`rounded-xl border p-3.5 sm:p-6 transition-colors ${
          config.ultraScalpEnabled
            ? 'border-amber-500/60 bg-[#14110A]'
            : 'border-[#1C2635] bg-[#0E141D]'
        }`}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                config.ultraScalpEnabled
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                  : 'border-[#243247] bg-[#111926] text-amber-400'
              }`}
            >
              <Zap className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-extrabold text-white sm:text-[16px]">
                Ультра-быстрый скальпинг (любые скачки)
              </h2>
              <p className="text-[11.5px] text-slate-400 sm:text-[12px]">
                Отдельный режим без уровней и волн: любая монета скакнула на заданный % — бот сразу
                входит в сделку.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onUpdateConfig({ ultraScalpEnabled: !config.ultraScalpEnabled })}
            className={`inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13px] font-extrabold transition-colors sm:w-auto ${
              config.ultraScalpEnabled
                ? 'bg-amber-500 text-[#0B0D12] hover:bg-amber-400'
                : 'border border-amber-500/40 bg-[#171921] text-amber-300 hover:bg-amber-500/15'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{config.ultraScalpEnabled ? 'ВКЛЮЧЁН (нажмите, чтобы выкл)' : 'Включить режим'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Trigger % slider */}
          <div className="rounded-xl border border-[#1C2635] bg-[#0A1018] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-200">
                Минимальный скачок для входа
              </span>
              <span className="font-mono text-[14px] font-extrabold tabular-nums text-amber-400">
                {config.ultraScalpTriggerPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={15}
              step={0.1}
              value={config.ultraScalpTriggerPct}
              onChange={(e) =>
                onUpdateConfig({ ultraScalpTriggerPct: Number(e.target.value) })
              }
              className="eros-slider w-full"
            />
            <div className="mt-1.5 text-[11.5px] text-slate-400">
              Например, 1.5% — любой импульс на 1.5% вверх или вниз откроет сделку сразу без уровней
            </div>
          </div>

          {/* Honest server speed indicator (replaces misleading 60s window selector) */}
          <div className="rounded-xl border border-[#1C2635] bg-[#0A1018] p-4 flex flex-col justify-between">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-slate-200">
                Скорость реакции сервера
              </span>
              <span className="font-mono text-[12.5px] font-bold text-[#34D399]">
                Мгновенно (&lt;50 мс)
              </span>
            </div>
            <div className="rounded-lg border border-emerald-500/25 bg-[#091612] px-3 py-2 text-[12px] text-emerald-200">
              Бот <strong className="text-white">не ждёт 60 секунд</strong> — проверка идёт по каждому
              тику WebSocket в моменте.
            </div>
            <div className="mt-1.5 text-[11.5px] text-slate-400">
              Точка отсчёта: хай/лой 3 предыдущих завершённых 1м-свечей. Пробой даже за 1 сек срабатывает сразу.
            </div>
          </div>
        </div>

        {/* Direction buttons */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onUpdateConfig({ ultraScalpDirection: 'rebound' })}
            className={`rounded-xl border px-4 py-3 text-left transition-colors ${
              config.ultraScalpDirection === 'rebound'
                ? 'border-amber-500 bg-amber-500/15'
                : 'border-[#1C2635] bg-[#0A1018] hover:border-[#2B3B52]'
            }`}
          >
            <div className="text-[13.5px] font-bold text-white">На откат (против скачка)</div>
            <div className="mt-0.5 text-[12px] text-slate-400">
              Резкий рост → Шорт · резкий пролив → Лонг
            </div>
          </button>
          <button
            type="button"
            onClick={() => onUpdateConfig({ ultraScalpDirection: 'breakout' })}
            className={`rounded-xl border px-4 py-3 text-left transition-colors ${
              config.ultraScalpDirection === 'breakout'
                ? 'border-amber-500 bg-amber-500/15'
                : 'border-[#1C2635] bg-[#0A1018] hover:border-[#2B3B52]'
            }`}
          >
            <div className="text-[13.5px] font-bold text-white">По ходу скачка (импульс)</div>
            <div className="mt-0.5 text-[12px] text-slate-400">
              Резкий рост → Лонг · резкий пролив → Шорт
            </div>
          </button>
        </div>

        {/* Cycle-based Volatility Analyzer (proposal-only, never changes settings silently) */}
        {(() => {
          const volOn = Boolean(config.ultraScalpAutoVolatilityEnabled);
          const volWindow: 5 | 10 | 15 | 60 =
            config.ultraScalpVolWindowMin === 5 ||
            config.ultraScalpVolWindowMin === 10 ||
            config.ultraScalpVolWindowMin === 15 ||
            config.ultraScalpVolWindowMin === 60
              ? config.ultraScalpVolWindowMin
              : 15;
          const va = status.volatilityAnalysis ?? null;
          const proposal = va?.proposal ?? null;
          const cycleColors: Record<
            VolatilityCycleKind,
            { bar: string; text: string; border: string; bg: string }
          > = {
            calm: {
              bar: 'bg-sky-400',
              text: 'text-sky-300',
              border: 'border-sky-500/25',
              bg: 'bg-sky-500/[0.06]',
            },
            normal: {
              bar: 'bg-emerald-400',
              text: 'text-[#34D399]',
              border: 'border-emerald-500/25',
              bg: 'bg-emerald-500/[0.06]',
            },
            active: {
              bar: 'bg-amber-400',
              text: 'text-amber-300',
              border: 'border-amber-500/25',
              bg: 'bg-amber-500/[0.06]',
            },
            extreme: {
              bar: 'bg-rose-400',
              text: 'text-rose-300',
              border: 'border-rose-500/25',
              bg: 'bg-rose-500/[0.06]',
            },
          };
          const windowOptions: Array<{ value: 5 | 10 | 15 | 60; label: string }> = [
            { value: 5, label: '5м' },
            { value: 10, label: '10м' },
            { value: 15, label: '15м' },
            { value: 60, label: '1ч' },
          ];
          const trendLabel =
            va?.trend === 'rising'
              ? 'растёт'
              : va?.trend === 'falling'
                ? 'спадает'
                : 'стабильно';

          const runAction = async (fn?: () => Promise<boolean>) => {
            if (!fn || volBusy) return;
            setVolBusy(true);
            try {
              await fn();
            } finally {
              setVolBusy(false);
            }
          };

          return (
            <div
              className={`mt-4 rounded-xl border p-3.5 transition-colors ${
                volOn
                  ? 'border-cyan-500/45 bg-cyan-500/[0.05]'
                  : 'border-[#1C2635] bg-[#0A1018]'
              }`}
            >
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-bold text-white">
                    Анализ волатильности по циклам (предложения)
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-slate-400">
                    Разбирает 1м-свечи по Топ-25 монетам на циклы и присылает предложение оптимальных %. Без вашего нажатия «Применить» настройки не меняются.
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`text-[11px] font-bold ${
                      volOn ? 'text-cyan-300' : 'text-slate-500'
                    }`}
                  >
                    {volOn ? 'Вкл' : 'Выкл'}
                  </span>
                  <input
                    type="checkbox"
                    checked={volOn}
                    onChange={(e) =>
                      onUpdateConfig({ ultraScalpAutoVolatilityEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-cyan-400"
                  />
                </div>
              </label>

              {volOn && (
                <div className="mt-3 space-y-3 border-t border-cyan-500/20 pt-3">
                  {/* Window selector + Refresh */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11.5px] text-slate-400">Окно анализа:</span>
                      {windowOptions.map((opt) => {
                        const active = volWindow === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => onUpdateConfig({ ultraScalpVolWindowMin: opt.value })}
                            className={`rounded-md border px-2.5 py-1 font-mono text-[11.5px] font-bold transition-colors ${
                              active
                                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                                : 'border-[#243247] bg-[#0B121B] text-slate-400 hover:border-slate-500 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      disabled={volBusy}
                      onClick={() => void runAction(onAnalyzeVolatility)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/35 bg-[#0A1822] px-2.5 py-1 text-[11.5px] font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/15 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${volBusy ? 'animate-spin' : ''}`} />
                      <span>Обновить</span>
                    </button>
                  </div>

                  {/* Cycle distribution bar + 4 buckets */}
                  {va && va.candlesCount > 0 ? (
                    <>
                      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#131C28]">
                        {va.cycles.map((c) =>
                          c.pct > 0 ? (
                            <div
                              key={c.kind}
                              style={{ width: `${c.pct}%` }}
                              className={`${cycleColors[c.kind].bar} transition-all duration-300`}
                              title={`${c.label} (${c.rangeLabel}): ${c.pct}%`}
                            />
                          ) : null
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {va.cycles.map((c) => {
                          const st = cycleColors[c.kind];
                          const isDom = c.kind === va.dominantCycle;
                          return (
                            <div
                              key={c.kind}
                              className={`rounded-lg border px-2.5 py-2 ${st.border} ${st.bg} ${
                                isDom ? 'ring-1 ring-white/20' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px]">
                                <span className={`font-bold ${st.text}`}>{c.label}</span>
                                <span className="font-mono text-[10.5px] text-slate-400">
                                  {c.rangeLabel}
                                </span>
                              </div>
                              <div className="mt-1 flex items-baseline justify-between font-mono">
                                <span className="text-[14px] font-extrabold text-white">
                                  {c.pct}%
                                </span>
                                <span className="text-[10px] text-slate-400">{c.count} св.</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <div className="font-mono">
                          Средний ход <strong className="text-slate-200">{va.avgRangePct}%</strong>
                          {' · '}75% свечей ≤{' '}
                          <strong className="text-slate-200">{va.p75RangePct}%</strong>
                          {' · '}Пик <strong className="text-amber-300">{va.maxRangePct}%</strong>
                          {' · '}Фон <strong className="text-cyan-300">{trendLabel}</strong>
                        </div>
                        <div className="font-mono text-slate-500">
                          {va.coinsCount} монет · {va.candlesCount} свечей
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg border border-[#1C2635] bg-[#0B121B] px-3 py-2 text-[12px] text-slate-400">
                      {va?.optimalNote || 'Нажмите «Обновить» или подождите пару секунд — загружаем 1м-свечи по Топ-25 монетам.'}
                    </div>
                  )}

                  {/* Active Proposal Box */}
                  {proposal ? (
                    <div className="rounded-xl border border-amber-400/50 bg-[#17130A] p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-[12.5px] font-extrabold text-amber-300">
                            Предложение по настройкам (за {proposal.windowMin === 60 ? '1ч' : `${proposal.windowMin}м`})
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-slate-300">
                            {proposal.reason}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {proposal.changes.map((ch) => (
                          <div
                            key={ch.field}
                            className="flex items-center justify-between rounded-lg border border-amber-500/20 bg-[#0D1118] px-3 py-1.5 text-[11.5px]"
                          >
                            <span className="text-slate-300">{ch.label}</span>
                            <span className="font-mono font-bold">
                              <span className="text-slate-400">{ch.currentValue}%</span>
                              <span className="mx-1.5 text-slate-600">→</span>
                              <span className="text-amber-300">{ch.proposedValue}%</span>
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        <span className="text-[11px] text-slate-400">
                          Сумма входа $, плечо 1× и суммы усреднений не затрагиваются.
                        </span>
                        <div className="flex w-full items-center gap-2 sm:w-auto">
                          <button
                            type="button"
                            disabled={volBusy}
                            onClick={() => void runAction(onDismissVolatilityProposal)}
                            className="flex-1 rounded-lg border border-[#2C3A4E] bg-[#101823] px-3 py-2 text-[12px] font-semibold text-slate-300 transition-colors hover:bg-[#182230] disabled:opacity-50 sm:flex-initial sm:py-1.5"
                          >
                            Отклонить
                          </button>
                          <button
                            type="button"
                            disabled={volBusy}
                            onClick={() => void runAction(onApplyVolatilityProposal)}
                            className="flex-1 rounded-lg bg-amber-500 px-3.5 py-2 text-[12px] font-extrabold text-[#0B0D12] transition-colors hover:bg-amber-400 disabled:opacity-50 sm:flex-initial sm:py-1.5"
                          >
                            Применить
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : va && va.candlesCount > 0 ? (
                    <div className="rounded-lg border border-emerald-500/25 bg-[#091511] px-3 py-2 text-[12px] text-emerald-200">
                      {va.optimalNote}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          );
        })()}

        {/* Numeric independent parameters */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="block rounded-xl border border-[#1C2635] bg-[#0A1018] p-3">
            <span className="mb-1 block text-[11.5px] text-slate-400">
              {config.ultraScalpTrailingTpEnabled ? 'TP / SL-страховка %' : 'Тейк-профит %'}
            </span>
            <input
              type="number"
              min={0.1}
              max={20}
              step={0.1}
              value={config.ultraScalpTpPct}
              onChange={(e) => onUpdateConfig({ ultraScalpTpPct: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-[#34D399] outline-none focus:border-amber-500"
            />
          </label>
          <label className="block rounded-xl border border-[#1C2635] bg-[#0A1018] p-3">
            <span className="mb-1 block text-[11.5px] text-slate-400">Стоп-лосс % (0 = выкл)</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.1}
              value={config.ultraScalpSlPct}
              onChange={(e) => onUpdateConfig({ ultraScalpSlPct: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-[#FB7185] outline-none focus:border-amber-500"
            />
          </label>
          <label className="block rounded-xl border border-[#1C2635] bg-[#0A1018] p-3">
            <span className="mb-1 block text-[11.5px] text-slate-400">
              Сумма входа $ (только скальпинг)
            </span>
            <input
              type="number"
              min={1}
              max={100000}
              step={1}
              value={config.ultraScalpMarginUsdt > 0 ? config.ultraScalpMarginUsdt : 10}
              onChange={(e) => onUpdateConfig({ ultraScalpMarginUsdt: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-white outline-none focus:border-amber-500"
            />
          </label>
          <label className="block rounded-xl border border-[#1C2635] bg-[#0A1018] p-3">
            <span className="mb-1 block text-[11.5px] text-slate-400">Пауза по монете (сек)</span>
            <input
              type="number"
              min={5}
              max={600}
              step={5}
              value={config.ultraScalpCooldownSec}
              onChange={(e) => onUpdateConfig({ ultraScalpCooldownSec: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-white outline-none focus:border-amber-500"
            />
          </label>
        </div>

        {/* DCA toggle (all trailing entry & TP controls now live directly inside the live schematic on the right) */}
        <div className="mt-4">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#1C2635] bg-[#0A1018] p-3.5">
            <div>
              <div className="text-[12.5px] font-bold text-white">Использовать усреднения (свой %)</div>
              <div className="text-[11.5px] text-slate-400">
                Всегда без плеча (1×) · шаг задаётся вами вручную ниже
              </div>
            </div>
            <input
              type="checkbox"
              checked={config.ultraScalpUseDca}
              onChange={(e) => onUpdateConfig({ ultraScalpUseDca: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>
        </div>

        {config.ultraScalpUseDca && (() => {
          const entryBase = config.ultraScalpMarginUsdt > 0 ? config.ultraScalpMarginUsdt : 10;
          const fallbackAmt =
            config.ultraScalpDcaOrderUsdt > 0 ? config.ultraScalpDcaOrderUsdt : entryBase;
          const count = Math.max(1, Math.min(10, Math.floor(config.ultraScalpDcaCount || 1)));
          const manualArr = Array.isArray(config.ultraScalpDcaManualAmounts)
            ? config.ultraScalpDcaManualAmounts
            : [];
          const resolvedAmounts = Array.from({ length: count }, (_, i) => {
            const v = Number(manualArr[i]);
            return Number.isFinite(v) && v > 0 ? v : fallbackAmt;
          });
          const totalBudget = entryBase + resolvedAmounts.reduce((a, b) => a + b, 0);
          const updateStepAmount = (idx: number, raw: string) => {
            const parsed = Number(raw);
            const next = Array.from({ length: Math.max(count, manualArr.length) }, (_, i) => {
              const cur = Number(manualArr[i]);
              return Number.isFinite(cur) && cur > 0 ? cur : 0;
            });
            next[idx] = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
            onUpdateConfig({ ultraScalpDcaManualAmounts: next });
          };
          return (
            <div className="mt-3 space-y-3 rounded-xl border border-amber-500/30 bg-[#110F0A] p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-semibold text-amber-200">
                    Шаг усреднения % (вручную)
                  </span>
                  <input
                    type="number"
                    min={0.2}
                    max={25}
                    step={0.1}
                    value={config.ultraScalpDcaStepPct}
                    onChange={(e) =>
                      onUpdateConfig({ ultraScalpDcaStepPct: Number(e.target.value) })
                    }
                    className="h-9 w-full rounded-lg border border-amber-500/40 bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-amber-300 outline-none focus:border-amber-400"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-semibold text-amber-200">
                    Кол-во усреднений (1–10)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={config.ultraScalpDcaCount}
                    onChange={(e) =>
                      onUpdateConfig({ ultraScalpDcaCount: Number(e.target.value) })
                    }
                    className="h-9 w-full rounded-lg border border-amber-500/40 bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-white outline-none focus:border-amber-400"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-semibold text-amber-200">
                    Базовая сумма уср. $ (0 = вход ${entryBase})
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    value={config.ultraScalpDcaOrderUsdt}
                    onChange={(e) =>
                      onUpdateConfig({ ultraScalpDcaOrderUsdt: Number(e.target.value) })
                    }
                    className="h-9 w-full rounded-lg border border-amber-500/40 bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-white outline-none focus:border-amber-400"
                  />
                </label>
              </div>

              <div className="border-t border-amber-500/20 pt-2.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <span className="font-semibold text-amber-200">
                    Сумма усреднения ($) для каждого ордера:
                  </span>
                  <span className="font-mono font-bold text-slate-300">
                    Всего в сделке (вход + уср.):{' '}
                    <span className="text-amber-300">${totalBudget.toFixed(2)}</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
                  {resolvedAmounts.map((amt, i) => {
                    const cumStepPct = ((i + 1) * config.ultraScalpDcaStepPct).toFixed(1);
                    const hasCustom = Number(manualArr[i]) > 0;
                    return (
                      <label
                        key={`us-dca-${i}`}
                        className="rounded-lg border border-amber-500/25 bg-[#0E141D] px-2.5 py-2"
                      >
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="font-bold text-white">Уср. #{i + 1}</span>
                          <span className="font-mono text-amber-400">−{cumStepPct}%</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-[12px] text-slate-500">$</span>
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            step={1}
                            value={hasCustom ? manualArr[i] : ''}
                            placeholder={String(amt)}
                            onChange={(e) => updateStepAmount(i, e.target.value)}
                            className="h-7 w-full rounded border border-[#243247] bg-[#0A1018] px-2 font-mono text-[12.5px] font-bold text-amber-300 outline-none placeholder:text-slate-500 focus:border-amber-400"
                          />
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Live Trailing Schematics cleanly below DCA: Left = Entry Trailing, Right = Profit Trailing (TP) */}
        <div className="mt-4">
          <TrailingSchematic
            config={config}
            mode="ultra"
            layout="side-by-side"
            onUpdateConfig={onUpdateConfig}
          />
        </div>
      </section>

      {/* Main Strategy Settings Card (waves & levels) */}
      <section
        className={`rounded-xl border border-[#1C2635] bg-[#0E141D] p-3.5 sm:p-6 transition-opacity ${
          config.ultraScalpEnabled ? 'opacity-55' : ''
        }`}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4.5 w-4.5 text-[#3B82F6]" />
            <h1 className="text-[16px] font-extrabold text-white">
              Основная стратегия (волны и уровни)
            </h1>
            {config.ultraScalpEnabled && (
              <span className="rounded-md border border-slate-600/50 bg-[#161E2B] px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                На паузе
              </span>
            )}
          </div>
          <span className="text-[12px] font-medium text-slate-400">Автосохранение</span>
        </div>

        {/* 1-2-3 Guide */}
        <div className="mb-5 rounded-xl border border-[#1C2635] bg-[#0A1018] px-4 py-3.5 text-[13px] leading-relaxed text-slate-300">
          <div className="mb-1.5 text-[12.5px] font-bold text-white">Как работает бот</div>
          <ol className="space-y-1 text-[12.5px] text-slate-300">
            <li>
              1. Выбирает 25 самых волатильных и активных монет Bybit (объём, спред, сделки/мин) на выбранном ТФ (сейчас{' '}
              <span className="font-mono font-bold text-sky-400">
                {({ '1m': '1м', '3m': '3м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ч', '4h': '4ч', '1d': '1Д' } as Record<string, string>)[config.waveTimeframe || '1m'] ?? '1м'}
              </span>
              ).
            </li>
            <li>2. Строит уровни строго по реальным волнам (снизу и сверху), отсеивая мелкий флэт.</li>
            <li>
              3. При пробое волны линейка меряет отступ — на{' '}
              <span className="font-mono font-bold text-[#F59E0B]">{config.entryOffsetPct}%</span>{' '}
              бот входит, а при откате против сделки использует ваши усреднения (без стопа).
            </li>
          </ol>
        </div>

        {/* Wave presets */}
        <div className="mb-5">
          <div className="mb-2 text-[12.5px] font-semibold text-slate-300">
            Какие волны брать в уровни
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {PRESET_ORDER.map((id) => {
              const p = WAVE_PRESETS[id];
              const active = config.wavePreset === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onUpdateConfig({ wavePreset: id, customWaveMinPct: 0 })}
                  className={`rounded-xl border px-4 py-3.5 text-left transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#132036]'
                      : 'border-[#1C2635] bg-[#0A1018] hover:border-[#2B3B52]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-bold text-white">{p.label}</span>
                    <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-400">
                      ≥{p.minWavePct}%
                    </span>
                  </div>
                  <div className="mt-1 text-[12px] text-slate-400">{p.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active trading timeframe */}
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-slate-300">
              Таймфрейм анализа и торговли
            </span>
            <span className="text-[11.5px] text-slate-400">
              Бот строит волны и ищет входы именно по свечам этого ТФ
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {(
              [
                { id: '1m', label: '1м' },
                { id: '3m', label: '3м' },
                { id: '5m', label: '5м' },
                { id: '15m', label: '15м' },
                { id: '1h', label: '1ч' },
                { id: '4h', label: '4ч' },
                { id: '1d', label: '1Д' },
              ] as const
            ).map((tfOpt) => {
              const active = (config.waveTimeframe || '1m') === tfOpt.id;
              return (
                <button
                  key={tfOpt.id}
                  type="button"
                  onClick={() => onUpdateConfig({ waveTimeframe: tfOpt.id })}
                  className={`rounded-lg border py-2 font-mono text-[12.5px] font-bold transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#132036] text-white'
                      : 'border-[#1C2635] bg-[#0A1018] text-slate-400 hover:border-[#2B3B52] hover:text-slate-200'
                  }`}
                >
                  {tfOpt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2 Range Sliders */}
        <div className="mb-5 grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-200">
                Отступ линейки для входа
              </span>
              <span className="font-mono text-[13.5px] font-bold tabular-nums text-[#F59E0B]">
                {config.entryOffsetPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={10}
              step={0.1}
              value={config.entryOffsetPct}
              onChange={(e) => onUpdateConfig({ entryOffsetPct: Number(e.target.value) })}
              className="eros-slider w-full"
            />
            <div className="mt-1.5 text-[11.5px] text-slate-400">
              Сколько % цена проходит за пробитую волну до входа
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-200">
                Тейк-профит (цель от ср. цены)
              </span>
              <span className="font-mono text-[13.5px] font-bold tabular-nums text-[#10B981]">
                +{config.takeProfitPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={15}
              step={0.1}
              value={config.takeProfitPct}
              onChange={(e) => onUpdateConfig({ takeProfitPct: Number(e.target.value) })}
              className="eros-slider w-full"
            />
            <div className="mt-1.5 text-[11.5px] text-slate-400">
              После каждого усреднения тейк автоматически пересчитывается
            </div>
          </div>
        </div>

        {/* Entry Trailing (Pullback from spike extreme) */}
        <div className="mb-6 rounded-xl border border-[#1C2635] bg-[#0A1018] px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-bold text-white">
                Трейлинг входа на резких прострелах (приоритет над обычным входом)
              </div>
              <div className="mt-0.5 text-[11.5px] text-slate-400">
                Когда включён, бот не открывает сделку сразу на обычном входе ({config.entryOffsetPct.toFixed(2)}%), а ждёт заданный порог (если указан), тянет пик до самой верхней/нижней тени и входит только на первом откате.
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-slate-200">
              <input
                type="checkbox"
                checked={config.entryPullbackPct > 0 || Boolean(config.entryAutoPullback)}
                onChange={(e) =>
                  onUpdateConfig({
                    entryPullbackPct: e.target.checked ? 0.5 : 0,
                    ...(!e.target.checked ? { entryAutoPullback: false } : {}),
                  })
                }
                className="h-4 w-4 accent-[#F59E0B]"
              />
              <span>{config.entryPullbackPct > 0 || config.entryAutoPullback ? 'Вкл' : 'Выкл'}</span>
            </label>
          </div>
          {(config.entryPullbackPct > 0 || config.entryAutoPullback) && (() => {
            const effMin =
              (config.entryPullbackMinMovePct ?? 0) > 0
                ? config.entryPullbackMinMovePct
                : config.entryOffsetPct;
            const hasSeparate = (config.entryPullbackMinMovePct ?? 0) > config.entryOffsetPct;
            return (
              <div className="mt-3">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-semibold text-slate-300">Откат от пика для открытия</span>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-semibold text-amber-300">
                      <input
                        type="checkbox"
                        checked={Boolean(config.entryAutoPullback)}
                        onChange={(e) => onUpdateConfig({ entryAutoPullback: e.target.checked })}
                        className="h-3.5 w-3.5 accent-amber-400"
                      />
                      <span>Авто-откат</span>
                    </label>
                    <span className="font-mono font-bold tabular-nums text-[#FBBF24]">
                      {config.entryAutoPullback
                        ? 'Авто 0.30–2.50%'
                        : `${config.entryPullbackPct.toFixed(2)}%`}
                    </span>
                  </div>
                </div>
                {!config.entryAutoPullback ? (
                  <input
                    type="range"
                    min={0.1}
                    max={3}
                    step={0.05}
                    value={config.entryPullbackPct}
                    onChange={(e) => onUpdateConfig({ entryPullbackPct: Number(e.target.value) })}
                    className="eros-slider w-full"
                  />
                ) : (
                  <div className="rounded-lg border border-amber-500/30 bg-[#141008] px-3 py-1.5 font-mono text-[11px] text-amber-200">
                    Автоматический откат = 12% от величины скачка (от 0.30% до 2.50%) · пик не ограничен
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#1C2635] pt-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-slate-300">
                      Включать трейлинг при скачке от %
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {hasSeparate
                        ? `Пробой ${config.entryOffsetPct.toFixed(2)}%–${effMin.toFixed(2)}% открывается сразу · резкий прострел ≥${effMin.toFixed(2)}% автоматически тянет пик`
                        : `0 = от порога пробоя (${config.entryOffsetPct.toFixed(2)}%) · при большем % обычный вход не теряется`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.1}
                      value={config.entryPullbackMinMovePct ?? 0}
                      onChange={(e) =>
                        onUpdateConfig({ entryPullbackMinMovePct: Number(e.target.value) })
                      }
                      className="h-8 w-20 rounded-md border border-amber-500/40 bg-[#0E141D] px-2 text-right font-mono text-[12.5px] font-bold text-[#FBBF24] outline-none focus:border-amber-400"
                    />
                    <span className="font-mono text-[12px] font-bold text-slate-400">%</span>
                  </div>
                </div>
                <div className="mt-2.5 rounded-lg border border-amber-500/20 bg-[#141008] px-3 py-2 text-[11.5px] leading-snug text-slate-300">
                  <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-3">
                    <div className="rounded border border-[#1C2635] bg-[#0B1017] px-2.5 py-1.5">
                      <div className="text-slate-400">
                        {hasSeparate ? '1. До порога (обычно)' : '1. Трейлинг от'}
                      </div>
                      <div className="mt-0.5 font-bold text-emerald-300">
                        {hasSeparate
                          ? `вход на ${config.entryOffsetPct.toFixed(2)}%`
                          : `±${effMin.toFixed(2)}%`}
                      </div>
                    </div>
                    <div className="rounded border border-[#1C2635] bg-[#0B1017] px-2.5 py-1.5">
                      <div className="text-slate-400">
                        {hasSeparate ? `2. Прострел ≥${effMin.toFixed(1)}%` : '2. Откат от пика'}
                      </div>
                      <div className="mt-0.5 font-bold text-[#FBBF24]">
                        {config.entryAutoPullback
                          ? 'авто 12% от пика'
                          : `откат ${config.entryPullbackPct.toFixed(2)}%`}
                      </div>
                    </div>
                    <div className="rounded border border-[#1C2635] bg-[#0B1017] px-2.5 py-1.5">
                      <div className="text-slate-400">3. После входа</div>
                      <div className="mt-0.5 font-bold text-[#34D399]">Трейлинг прибыли отдельно</div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Profit Trailing (Trailing Take-Profit) */}
        <div className="mb-6 rounded-xl border border-emerald-500/30 bg-[#0A1312] px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-bold text-white">
                Трейлинг прибыли (тянуть тейк-профит на откате)
              </div>
              <div className="mt-0.5 text-[11.5px] text-slate-400">
                Когда сделка уходит в плюс, бот не режет прибыль по фиксированному TP, а тянет пик и закрывает при откате назад на заданный %.
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-emerald-300">
              <input
                type="checkbox"
                checked={Boolean(config.trailingTpEnabled)}
                onChange={(e) => onUpdateConfig({ trailingTpEnabled: e.target.checked })}
                className="h-4 w-4 accent-emerald-500"
              />
              <span>{config.trailingTpEnabled ? 'Вкл' : 'Выкл'}</span>
            </label>
          </div>
          {config.trailingTpEnabled && (() => {
            const act =
              config.trailingActivationPct > 0
                ? config.trailingActivationPct
                : config.takeProfitPct;
            const cb = config.trailingCallbackPct ?? 0.3;
            const lockAtAct = Math.max(0, act - cb);
            const peakMid = act + 1.5;
            const lockMid = Math.max(0, peakMid - cb);
            const peakHigh = act + 3;
            const lockHigh = Math.max(0, peakHigh - cb);
            return (
              <div className="mt-3 space-y-3 border-t border-emerald-500/20 pt-3">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-semibold text-emerald-200">
                      1. С какой прибыли начинать тянуть (%)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.1}
                      value={config.trailingActivationPct ?? 0}
                      onChange={(e) =>
                        onUpdateConfig({ trailingActivationPct: Number(e.target.value) })
                      }
                      className="h-9 w-full rounded-lg border border-emerald-500/40 bg-[#0E141D] px-3 font-mono text-[13px] font-bold text-[#34D399] outline-none focus:border-emerald-400"
                    />
                    <span className="mt-1 block text-[10.5px] text-slate-400">
                      0 = включается с TP (+{config.takeProfitPct.toFixed(1)}%). Ниже этого % трейлинг спит.
                    </span>
                  </label>
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                      <span className="font-semibold text-emerald-200">
                        2. Откат назад для закрытия (%)
                      </span>
                      <input
                        type="number"
                        min={0.05}
                        max={20}
                        step={0.05}
                        value={cb}
                        onChange={(e) =>
                          onUpdateConfig({ trailingCallbackPct: Number(e.target.value) })
                        }
                        className="h-7 w-20 rounded-md border border-emerald-500/40 bg-[#0E141D] px-2 text-right font-mono text-[12px] font-bold text-[#34D399] outline-none focus:border-emerald-400"
                      />
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={3}
                      step={0.05}
                      value={Math.min(3, cb)}
                      onChange={(e) =>
                        onUpdateConfig({ trailingCallbackPct: Number(e.target.value) })
                      }
                      className="eros-slider w-full"
                    />
                    <span className="mt-1 block text-[10.5px] text-slate-400">
                      Как только цена спустится от максимума на {cb.toFixed(2)}% — сделка закроется.
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-500/20 bg-[#07100F] px-3 py-2.5 text-[11.5px] text-slate-300">
                  <div className="mb-1.5 font-semibold text-emerald-300">
                    Как это сработает на ваших числах (ограничения потолка нет):
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 font-mono text-[11px]">
                    <div className="rounded border border-[#1C2635] bg-[#0B1416] px-2.5 py-1.5">
                      <div className="text-slate-400">Включился на +{act.toFixed(2)}%</div>
                      <div className="mt-0.5 text-[#34D399] font-bold">
                        стоп → +{lockAtAct.toFixed(2)}%
                      </div>
                    </div>
                    <div className="rounded border border-[#1C2635] bg-[#0B1416] px-2.5 py-1.5">
                      <div className="text-slate-400">Ушло выше +{peakMid.toFixed(2)}%</div>
                      <div className="mt-0.5 text-[#34D399] font-bold">
                        стоп → +{lockMid.toFixed(2)}%
                      </div>
                    </div>
                    <div className="rounded border border-[#1C2635] bg-[#0B1416] px-2.5 py-1.5">
                      <div className="text-slate-400">Ушло до +{peakHigh.toFixed(2)}%</div>
                      <div className="mt-0.5 text-[#34D399] font-bold">
                        стоп → +{lockHigh.toFixed(2)}%
                      </div>
                    </div>
                  </div>
                  <div className="mt-1.5 font-sans text-[11px] text-slate-400">
                    +{act.toFixed(2)}% — это точка старта, а не предел. Фиксированный TP на Bybit не ставится: пока цена растёт, стоп-прибыли ползёт следом, и закроется только на откате{' '}
                    <span className="font-mono font-semibold text-[#34D399]">{cb.toFixed(2)}%</span> от пика.
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Parallel Live Trade Schematics: Short (Up Break) & Long (Down Break) */}
        <div className="mb-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <span className="font-semibold text-slate-300">
              Наглядная схема сделки (пример от уровня $100.00 — параллельно ШОРТ и ЛОНГ)
            </span>
            <span className="text-[11.5px] text-slate-400">
              {config.tradeDirection === 'rebound'
                ? 'В режиме «Отскок» тейк-профит всегда ограничивается строго до уровня'
                : 'В режиме «По пробою» тейк-профит идёт по направлению импульса'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {([schematics.up, schematics.down] as const).map((sc) => {
              const isBreakUp = sc.breakSide === 'HIGH';
              const isLong = sc.tradeSide === 'LONG';
              const dcaSteps = sc.plan.steps;
              const firstDca = dcaSteps[0];

              const allPrices = [
                sc.levelP,
                sc.entryP,
                sc.tpP,
                ...(firstDca ? [firstDca.tpPriceAfter] : []),
                ...dcaSteps.map((s) => s.triggerPrice),
              ];
              const rawMin = Math.min(...allPrices);
              const rawMax = Math.max(...allPrices);
              const span = Math.max(rawMax - rawMin, 2);
              const minP = rawMin - span * 0.16;
              const maxP = rawMax + span * 0.16;

              const svgW = 540;
              const svgH = 225;
              const topY = 20;
              const botY = svgH - 20;
              const yAt = (p: number) => topY + ((maxP - p) / (maxP - minP)) * (botY - topY);

              const yLevel = yAt(sc.levelP);
              const yEntry = yAt(sc.entryP);
              const yTp = yAt(sc.tpP);
              const yNewTp = firstDca ? yAt(firstDca.tpPriceAfter) : null;

              const tpLabel = sc.tpCalc.cappedByLevel
                ? `TP +${sc.tpCalc.effectiveTpPct.toFixed(1)}% (до ур.)`
                : `TP +${config.takeProfitPct.toFixed(1)}%`;

              type RightLbl = { id: string; y: number; text: string; color: string };
              const rightLabels: RightLbl[] = [
                {
                  id: 'lvl',
                  y: yLevel,
                  text: `Уровень $${sc.levelP.toFixed(2)}`,
                  color: '#FB7185',
                },
                {
                  id: 'entry',
                  y: yEntry,
                  text: `Вход $${sc.entryP.toFixed(2)}`,
                  color: isLong ? '#34D399' : '#FB7185',
                },
                {
                  id: 'tp',
                  y: yTp,
                  text: `${tpLabel}`,
                  color: '#34D399',
                },
                ...dcaSteps.map((st) => ({
                  id: `dca-${st.step}`,
                  y: yAt(st.triggerPrice),
                  text: `Уср.${st.step} $${st.marginUsdt}`,
                  color: '#FBBF24',
                })),
              ].sort((a, b) => a.y - b.y);

              const minGap = 15;
              for (let i = 1; i < rightLabels.length; i++) {
                if (rightLabels[i].y - rightLabels[i - 1].y < minGap) {
                  rightLabels[i].y = rightLabels[i - 1].y + minGap;
                }
              }
              if (rightLabels.length && rightLabels[rightLabels.length - 1].y > svgH - 8) {
                const shift = rightLabels[rightLabels.length - 1].y - (svgH - 8);
                for (const l of rightLabels) l.y -= shift;
              }

              const zoneTop = Math.min(yEntry, yTp);
              const zoneH = Math.max(4, Math.abs(yTp - yEntry));
              const rulerTop = Math.min(yLevel, yEntry);
              const rulerH = Math.max(3, Math.abs(yEntry - yLevel));
              const waveStartY = isBreakUp
                ? Math.min(botY - 4, yLevel + 28)
                : Math.max(topY + 4, yLevel - 28);
              const waveMidY = isBreakUp ? yLevel + 10 : yLevel - 10;

              return (
                <div
                  key={sc.breakSide}
                  className="rounded-xl border border-[#1C2635] bg-[#0A1018] p-3.5"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-bold text-slate-200">
                      {isBreakUp ? 'Пробой вверх (сопрот.)' : 'Пробой вниз (поддерж.)'} ·{' '}
                      <span className={isLong ? 'text-[#34D399]' : 'text-[#FB7185]'}>
                        {isLong ? 'ЛОНГ' : 'ШОРТ'}
                      </span>
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
                      <span className="text-[#F59E0B]">
                        {isBreakUp ? '+' : '-'}
                        {config.entryOffsetPct.toFixed(1)}% → ${sc.entryP.toFixed(2)}
                      </span>
                      <span className="text-[#10B981]">
                        TP ${sc.tpP.toFixed(2)}
                        {sc.tpCalc.cappedByLevel ? ' (до ур.)' : ''}
                      </span>
                    </div>
                  </div>

                  <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-[210px] w-full">
                    {/* Subtle left price ticks */}
                    {[minP + span * 0.16, (minP + maxP) / 2, maxP - span * 0.16].map((p, idx) => (
                      <g key={idx}>
                        <line
                          x1={52}
                          x2={376}
                          y1={yAt(p)}
                          y2={yAt(p)}
                          stroke="#131C2A"
                          strokeWidth={1}
                        />
                        <text
                          x={46}
                          y={yAt(p) + 3.5}
                          textAnchor="end"
                          fill="#475569"
                          fontSize="9.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          ${p.toFixed(1)}
                        </text>
                      </g>
                    ))}

                    {/* Level line ($100.00) */}
                    <line
                      x1={56}
                      x2={376}
                      y1={yLevel}
                      y2={yLevel}
                      stroke="#F43F5E"
                      strokeWidth={1.6}
                    />

                    {/* Incoming wave line */}
                    <polyline
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth={1.6}
                      strokeLinejoin="round"
                      points={`58,${waveStartY} 102,${waveMidY} 148,${yLevel} 188,${(yLevel + yEntry) / 2} 214,${yEntry}`}
                    />
                    <circle cx={148} cy={yLevel} r={3.2} fill="#F43F5E" />

                    {/* Orange ruler caliper */}
                    <rect
                      x={222}
                      y={rulerTop}
                      width={10}
                      height={rulerH}
                      fill="rgba(245, 158, 11, 0.25)"
                      stroke="#F59E0B"
                      strokeWidth={1.2}
                    />
                    <text
                      x={216}
                      y={rulerTop + rulerH / 2 + 3.5}
                      textAnchor="end"
                      fill="#FBBF24"
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {isBreakUp ? '+' : '-'}
                      {config.entryOffsetPct.toFixed(1)}%
                    </text>

                    {/* TP green zone (strictly stopped before level in rebound mode!) */}
                    <rect
                      x={236}
                      y={zoneTop}
                      width={140}
                      height={zoneH}
                      fill="rgba(16, 185, 129, 0.14)"
                    />
                    <line
                      x1={236}
                      x2={376}
                      y1={yTp}
                      y2={yTp}
                      stroke="#10B981"
                      strokeWidth={1.4}
                      strokeDasharray="4 3"
                    />

                    {/* Entry dashed line */}
                    <line
                      x1={214}
                      x2={376}
                      y1={yEntry}
                      y2={yEntry}
                      stroke={isLong ? '#10B981' : '#F43F5E'}
                      strokeWidth={1.3}
                      strokeDasharray="3 3"
                    />

                    {/* Recalculated TP after DCA 1 */}
                    {firstDca && yNewTp !== null && (
                      <>
                        <line
                          x1={236}
                          x2={376}
                          y1={yNewTp}
                          y2={yNewTp}
                          stroke="#38BDF8"
                          strokeWidth={1.2}
                          strokeDasharray="3 3"
                        />
                        <text
                          x={306}
                          y={isLong ? yNewTp - 4 : yNewTp + 11}
                          textAnchor="middle"
                          fill="#7DD3FC"
                          fontSize="8.8"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          TP после уср.1 (${firstDca.tpPriceAfter.toFixed(2)})
                        </text>
                      </>
                    )}

                    {/* DCA amber lines */}
                    {dcaSteps.map((step, i) => {
                      const yd = yAt(step.triggerPrice);
                      return (
                        <g key={step.step}>
                          <line
                            x1={236}
                            x2={376}
                            y1={yd}
                            y2={yd}
                            stroke="#F59E0B"
                            strokeWidth={1.1}
                            strokeDasharray="3 3"
                            opacity={0.9}
                          />
                          <circle cx={248 + (i % 5) * 20} cy={yd} r={2.8} fill="#F59E0B" />
                        </g>
                      );
                    })}

                    {/* Entry dot */}
                    <circle
                      cx={214}
                      cy={yEntry}
                      r={5}
                      fill={isLong ? '#10B981' : '#F43F5E'}
                      stroke="#E5ECF5"
                      strokeWidth={1.8}
                    />

                    {/* Non-overlapping right column labels */}
                    {rightLabels.map((l) => (
                      <text
                        key={l.id}
                        x={386}
                        y={l.y + 3.5}
                        fill={l.color}
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {l.text}
                      </text>
                    ))}
                  </svg>
                </div>
              );
            })}
          </div>
        </div>

        {/* Direction cards */}
        <div className="mb-5">
          <div className="mb-2 text-[12.5px] font-semibold text-slate-300">
            Направление сделки после пробоя волны
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {DIRECTION_MODES.map((dm) => {
              const active = config.tradeDirection === dm.id;
              return (
                <button
                  key={dm.id}
                  type="button"
                  onClick={() => onUpdateConfig({ tradeDirection: dm.id })}
                  className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#132036]'
                      : 'border-[#1C2635] bg-[#0A1018] hover:border-[#2B3B52]'
                  }`}
                >
                  <div className="text-[13.5px] font-bold text-white">{dm.title}</div>
                  <div className="mt-0.5 text-[12px] text-slate-400">{dm.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Ruler measurement mode cards */}
        <div className="mb-5">
          <div className="mb-2 text-[12.5px] font-semibold text-slate-300">
            Откуда до куда считать линейку от уровня
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {RULER_MODES.map((rm) => {
              const active = config.rulerMode === rm.id;
              return (
                <button
                  key={rm.id}
                  type="button"
                  onClick={() => onUpdateConfig({ rulerMode: rm.id })}
                  className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#132036]'
                      : 'border-[#1C2635] bg-[#0A1018] hover:border-[#2B3B52]'
                  }`}
                >
                  <div className="text-[13.5px] font-bold text-white">{rm.title}</div>
                  <div className="mt-0.5 text-[12px] text-slate-400">{rm.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* DCA Builder */}
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-bold text-white">
                Усреднения позиции (вместо стоп-лосса)
              </div>
              <div className="text-[11.5px] text-slate-400">
                Если цена идёт против сделки, бот добавит к позиции и сдвинет тейк ближе.
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-slate-200">
              <input
                type="checkbox"
                checked={config.dcaEnabled}
                onChange={(e) => onUpdateConfig({ dcaEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              <span>Вкл</span>
            </label>
          </div>

          <div
            className={`rounded-xl border border-[#1C2635] bg-[#0A1018] p-4 ${
              config.dcaEnabled ? '' : 'opacity-50'
            }`}
          >
            {/* Auto / Manual toggle */}
            <div className="mb-4 grid grid-cols-2 rounded-lg border border-[#1C2635] bg-[#080C12] p-0.5">
              <button
                type="button"
                onClick={() => onUpdateConfig({ dcaMode: 'auto' })}
                className={`h-8 rounded-md text-[12.5px] font-bold transition-colors ${
                  config.dcaMode === 'auto'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Авто (по множителю ×)
              </button>
              <button
                type="button"
                onClick={() => onUpdateConfig({ dcaMode: 'manual' })}
                className={`h-8 rounded-md text-[12.5px] font-bold transition-colors ${
                  config.dcaMode === 'manual'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Вручную в деньгах ($)
              </button>
            </div>

            {config.dcaMode === 'auto' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-slate-400">Шаг усреднения (%)</span>
                  <input
                    type="number"
                    min={0.1}
                    max={50}
                    step={0.1}
                    value={config.dcaStepPct}
                    onChange={(e) => onUpdateConfig({ dcaStepPct: Number(e.target.value) })}
                    className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-slate-400">
                    Сколько раз усреднять
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={1}
                    value={config.dcaCount}
                    onChange={(e) => onUpdateConfig({ dcaCount: Number(e.target.value) })}
                    className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-slate-400">
                    Множитель объёма (×)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    step={0.1}
                    value={config.dcaMultiplier}
                    onChange={(e) => onUpdateConfig({ dcaMultiplier: Number(e.target.value) })}
                    className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11.5px] text-slate-400">
                      Шаг усреднения (%)
                    </span>
                    <input
                      type="number"
                      min={0.1}
                      max={50}
                      step={0.1}
                      value={config.dcaStepPct}
                      onChange={(e) => onUpdateConfig({ dcaStepPct: Number(e.target.value) })}
                      className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11.5px] text-slate-400">
                      Сколько раз усреднять
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={1}
                      value={config.dcaCount}
                      onChange={(e) => onUpdateConfig({ dcaCount: Number(e.target.value) })}
                      className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                    />
                  </label>
                </div>
                {config.dcaCount > 0 && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {Array.from({ length: config.dcaCount }).map((_, idx) => (
                      <label key={idx} className="block">
                        <span className="mb-1 block text-[11px] text-[#FBBF24]">
                          Уср.{idx + 1} ($)
                        </span>
                        <input
                          type="number"
                          min={1}
                          step={5}
                          value={config.dcaManualAmounts[idx] ?? config.marginUsdt}
                          onChange={(e) => handleManualAmountChange(idx, e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#F59E0B]"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Summary line */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] tabular-nums">
              <div className="text-slate-300">
                Вход: <span className="font-bold text-white">${config.marginUsdt}</span>
                {dcaAmounts.map((amt, idx) => (
                  <span key={idx}>
                    {' → '}
                    <span className="text-[#FBBF24]">
                      Уср.{idx + 1}: ${amt}
                    </span>
                  </span>
                ))}
              </div>
              <div className="text-slate-400">
                Всего маржа:{' '}
                <span className="font-bold text-white">
                  ${schematic.plan.totalMarginUsdt.toFixed(2)}
                </span>{' '}
                (объём ${Math.round(schematic.plan.totalNotionalUsdt)})
              </div>
            </div>
          </div>
        </div>

        {/* Margin / Leverage / Max Open */}
        <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-slate-400">Первый вход (USDT)</span>
            <input
              type="number"
              min={1}
              step={5}
              value={config.marginUsdt}
              onChange={(e) => onUpdateConfig({ marginUsdt: Number(e.target.value) })}
              className="h-10 w-full rounded-lg border border-[#1C2635] bg-[#0A1018] px-3 font-mono text-[13.5px] text-white outline-none focus:border-[#2563EB]"
            />
          </label>
          <div className="block">
            <span className="mb-1 block text-[11.5px] text-slate-400">Плечо (×)</span>
            <div className="flex h-10 w-full items-center justify-between rounded-lg border border-[#1C2635] bg-[#0A1018]/70 px-3 font-mono text-[13.5px] text-slate-200">
              <span>1×</span>
              <span className="font-sans text-[11px] font-semibold text-[#34D399]">Без плеча</span>
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-slate-400">Макс. открытых сделок</span>
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              value={config.maxOpenPositions}
              onChange={(e) => onUpdateConfig({ maxOpenPositions: Number(e.target.value) })}
              className="h-10 w-full rounded-lg border border-[#1C2635] bg-[#0A1018] px-3 font-mono text-[13.5px] text-white outline-none focus:border-[#2563EB]"
            />
          </label>
        </div>

        {/* First entry notional bar */}
        <div className="mb-5 flex items-center justify-between rounded-lg border border-[#1C2635] bg-[#0A1018] px-4 py-2.5 text-[12.5px]">
          <span className="text-slate-400">Объём первого входа на бирже (без плеча, 1× — только ваша маржа)</span>
          <span className="font-mono text-[13.5px] font-extrabold tabular-nums text-white">
            ${Math.round(config.marginUsdt)}
          </span>
        </div>

        {/* Checkboxes */}
        <div className="space-y-3 border-t border-[#1C2635] pt-4">
          <label className="flex cursor-pointer items-start justify-between gap-4">
            <div>
              <div className="text-[13px] font-bold text-white">
                Входить сразу, не дожидаясь закрытия свечи
              </div>
              <div className="mt-0.5 text-[12px] text-slate-400">
                Бот откроет сделку, как только текущая 1м свеча пройдёт заданный процент от уровня.
              </div>
            </div>
            <input
              type="checkbox"
              checked={config.enterIntrabar}
              onChange={(e) => onUpdateConfig({ enterIntrabar: e.target.checked })}
              className="mt-1 h-4 w-4 shrink-0 accent-[#2563EB]"
            />
          </label>

          <label className="flex cursor-pointer items-start justify-between gap-4 border-t border-[#161F2D] pt-3">
            <div>
              <div className="text-[13px] font-bold text-white">
                Показывать таблички будущего входа справа от графика
              </div>
              <div className="mt-0.5 text-[12px] text-slate-400">
                Показывает карточки «Вход лонг / Вход шорт» впереди цены от ближайших активных уровней (уровень, вход, тейк, усреднение). В прошлом карточки не рисуются.
              </div>
            </div>
            <input
              type="checkbox"
              checked={config.showFutureCards}
              onChange={(e) => onUpdateConfig({ showFutureCards: e.target.checked })}
              className="mt-1 h-4 w-4 shrink-0 accent-[#2563EB]"
            />
          </label>
        </div>

        {/* Collapsible advanced settings */}
        <div className="mt-4 border-t border-[#161F2D] pt-3">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1 text-[12.5px] font-semibold text-slate-300 transition-colors hover:text-white"
          >
            <span>Дополнительные настройки (волны, стоп-лосс, линейка)</span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {advancedOpen && (
            <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-[#1C2635] bg-[#0A1018] p-4 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-slate-400">
                  Свой мин. размер волны % (0 = авто)
                </span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={0.1}
                  value={config.customWaveMinPct}
                  onChange={(e) => onUpdateConfig({ customWaveMinPct: Number(e.target.value) })}
                  className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-slate-400">
                  Стоп-лосс % (0 = выключен)
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={config.stopLossPct}
                  onChange={(e) => onUpdateConfig({ stopLossPct: Number(e.target.value) })}
                  className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-slate-400">
                  Пауза после сделки по монете (сек)
                </span>
                <input
                  type="number"
                  min={5}
                  max={3600}
                  step={5}
                  value={config.cooldownSec}
                  onChange={(e) => onUpdateConfig({ cooldownSec: Number(e.target.value) })}
                  className="h-9 w-full rounded-lg border border-[#1C2635] bg-[#0E141D] px-3 font-mono text-[13px] text-white outline-none focus:border-[#2563EB]"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Live Preview Chart Card */}
      <section className="overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1C2635] px-5 py-3.5">
          <div>
            <h2 className="text-[14.5px] font-extrabold text-white">
              Живой предпросмотр на графике · {previewSymbol} (1м)
            </h2>
            <p className="mt-0.5 text-[12px] text-slate-400">
              Справа видны уровень, отступ линейки, точка входа, зелёная зона тейк-профита и уровни усреднения в $
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] font-bold tabular-nums">
            <span className="rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1 text-[#FBBF24]">
              Отступ {config.entryOffsetPct}%
            </span>
            <span className="rounded-md border border-[#10B981]/40 bg-[#10B981]/10 px-2.5 py-1 text-[#34D399]">
              TP +{config.takeProfitPct}%
            </span>
            <span className="rounded-md border border-[#3B82F6]/40 bg-[#3B82F6]/10 px-2.5 py-1 text-[#60A5FA]">
              {config.dcaEnabled && config.dcaCount > 0
                ? `Уср. ${config.dcaCount}× · шаг ${config.dcaStepPct}%`
                : 'Без уср.'}
            </span>
          </div>
        </div>

        <div className="p-3">
          <WaveTerminalChart
            symbol={previewSymbol}
            livePrice={previewPrice}
            config={config}
            onUpdateConfig={onUpdateConfig}
            compactPreview
            height={390}
            defaultTf={config.waveTimeframe || '1m'}
          />
        </div>
      </section>
    </div>
  );
}
