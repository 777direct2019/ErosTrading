import { useState } from 'react';
import { HelpCircle, LineChart, RotateCcw } from 'lucide-react';
import type { BotStatusPayload, CloseReason } from '../types/market';
import { clampTpBeforeLevel } from '../utils/waves';

interface PositionsViewProps {
  status: BotStatusPayload;
  onClosePosition: (id: string, forceLocal?: boolean) => void;
  onCloseAll: (forceLocal?: boolean) => void;
  onResetDemo: (startBalance?: number) => void;
  onOpenChart?: (symbol: string) => void;
}

function fmtPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '0.00';
  if (p >= 1000) return p.toFixed(2);
  if (p >= 100) return p.toFixed(3);
  if (p >= 10) return p.toFixed(4);
  if (p >= 0.1) return p.toFixed(5);
  return p.toFixed(6);
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const CLOSE_REASON_RU: Record<CloseReason, string> = {
  take_profit: 'Тейк-профит',
  trailing_tp: 'Трейлинг TP',
  partial_tp: 'Часть TP',
  stop_loss: 'Стоп-лосс',
  manual: 'Вручную',
  timeout: 'Таймаут',
  external: 'Закрыта на бирже',
};

const EVENT_TYPE_RU: Record<string, string> = {
  info: 'Система',
  trade: 'Сделка',
  warn: 'Внимание',
  error: 'Ошибка',
};

export function PositionsView({
  status,
  onClosePosition,
  onCloseAll,
  onResetDemo,
  onOpenChart,
}: PositionsViewProps) {
  const [openHintId, setOpenHintId] = useState<string | null>(null);
  const { openPositions, tradeHistory, events } = status;

  return (
    <div className="space-y-4">
      {/* Open Positions Card */}
      <section className="overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1C2635] px-3.5 py-3 sm:px-5 sm:py-3.5">
          <div>
            <h1 className="text-[14.5px] font-extrabold text-white sm:text-[15px]">
              Открытые позиции ({openPositions.length})
            </h1>
            <p className="mt-0.5 text-[11.5px] text-slate-400 sm:text-[12px]">
              Автоматический контроль ТР и усреднений
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {openPositions.length > 0 && (
              <button
                type="button"
                onClick={() => onCloseAll(false)}
                className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-[#F43F5E]/50 bg-[#2A1219] px-3 text-[12px] font-semibold text-[#FB7185] transition-colors hover:bg-[#3A1721] sm:text-[12.5px]"
              >
                Закрыть все
              </button>
            )}
            <button
              type="button"
              onClick={() => onResetDemo(10000)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1C2635] bg-[#131B26] px-2.5 text-[12px] font-semibold text-slate-200 transition-colors hover:bg-[#1B2635] sm:px-3 sm:text-[12.5px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="sm:hidden">Сброс демо</span>
              <span className="hidden sm:inline">Сбросить демо-баланс</span>
            </button>
          </div>
        </div>

        {/* Mobile open position cards */}
        <div className="divide-y divide-[#151D2B] md:hidden">
          {openPositions.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-slate-400">
              Нет открытых позиций. Запустите бота, чтобы он автоматически входил по сигналам.
            </div>
          ) : (
            openPositions.map((pos) => {
              const tpCalc = clampTpBeforeLevel({
                tradeSide: pos.side,
                direction: pos.tradeDirection ?? status.config.tradeDirection,
                levelPrice: pos.levelPrice,
                entryPrice: pos.entryPrice,
                takeProfitPct: pos.takeProfitPct,
              });
              const pnlPos = pos.unrealizedPnlUsd >= 0;
              return (
                <div key={`mp-${pos.id}`} className="space-y-2.5 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[15px] font-extrabold text-white">{pos.baseAsset}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10.5px] font-bold ${
                          pos.side === 'LONG'
                            ? 'bg-[#0D211A] text-[#34D399]'
                            : 'bg-[#231016] text-[#FB7185]'
                        }`}
                      >
                        {pos.side === 'LONG' ? 'Лонг' : 'Шорт'}
                      </span>
                      <span className="rounded bg-[#141D2A] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                        {pos.mode === 'live' ? 'Live' : 'Демо'}
                      </span>
                    </div>
                    <div
                      className={`text-right font-mono tabular-nums ${
                        pnlPos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                      }`}
                    >
                      <div className="text-[15px] font-extrabold">
                        {pnlPos ? '+' : ''}${pos.unrealizedPnlUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] font-semibold">
                        {pos.unrealizedMovePct >= 0 ? '+' : ''}
                        {pos.unrealizedMovePct.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-[#17202E] bg-[#0A1018] px-3 py-2 font-mono text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Вход</span>
                      <span className="text-slate-200">{fmtPrice(pos.entryPrice)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Цена</span>
                      <span className="font-semibold text-white">{fmtPrice(pos.currentPrice)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Маржа</span>
                      <span className="text-slate-200">
                        ${pos.marginUsdt.toFixed(0)} ({pos.dcaCount}/{pos.dcaMaxOrders})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Уср.</span>
                      <span className="text-[#FBBF24]">
                        {pos.nextDcaPrice ? fmtPrice(pos.nextDcaPrice) : '—'}
                      </span>
                    </div>
                    <div className="col-span-2 flex justify-between border-t border-[#161F2D] pt-1">
                      <span className="text-slate-500">Цель TP</span>
                      <span className="text-[#34D399]">
                        {pos.trailingTpEnabled
                          ? pos.trailingActive && pos.trailingStopPrice
                            ? `Трейл ${fmtPrice(pos.trailingStopPrice)} (пик +${pos.peakMovePct.toFixed(2)}%)`
                            : `Трейл от +${(pos.trailingActivationPct && pos.trailingActivationPct > 0
                                ? pos.trailingActivationPct
                                : tpCalc.effectiveTpPct > 0
                                  ? tpCalc.effectiveTpPct
                                  : pos.takeProfitPct
                              ).toFixed(2)}%`
                          : fmtPrice(tpCalc.tpPrice)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {onOpenChart && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(pos.symbol)}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#2563EB]/45 bg-[#121F35] text-[12px] font-semibold text-[#93C5FD]"
                      >
                        <LineChart className="h-3.5 w-3.5" />
                        <span>График</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onClosePosition(pos.id, false)}
                      className="h-9 flex-1 rounded-lg border border-[#1C2635] bg-[#131B26] text-[12px] font-semibold text-slate-200"
                    >
                      Закрыть
                    </button>
                    {pos.mode === 'live' && (
                      <button
                        type="button"
                        onClick={() => onClosePosition(pos.id, true)}
                        className="h-9 rounded-lg border border-[#1C2635] bg-[#0A1018] px-3 text-[11.5px] text-slate-400"
                      >
                        Снять
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[820px] text-left">
            <thead>
              <tr className="border-b border-[#161F2D] text-[11.5px] font-semibold text-slate-400">
                <th className="py-2.5 pl-5 pr-2">Монета</th>
                <th className="px-3 py-2.5">Сторона</th>
                <th className="px-3 py-2.5">Режим</th>
                <th className="px-3 py-2.5 text-right">Вход</th>
                <th className="px-3 py-2.5 text-right">Текущая</th>
                <th className="px-3 py-2.5 text-right">TP / Усреднение</th>
                <th className="px-3 py-2.5 text-right">Маржа / Уср.</th>
                <th className="px-3 py-2.5 text-right">PnL</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151D2B] font-mono text-[12.5px] tabular-nums">
              {openPositions.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-5 py-12 text-center font-sans text-[13px] text-slate-400"
                  >
                    Нет открытых позиций. Запустите бота, чтобы он автоматически входил по пробоям с линейкой.
                  </td>
                </tr>
              ) : (
                openPositions.map((pos) => {
                  const tpCalc = clampTpBeforeLevel({
                    tradeSide: pos.side,
                    direction: pos.tradeDirection ?? status.config.tradeDirection,
                    levelPrice: pos.levelPrice,
                    entryPrice: pos.entryPrice,
                    takeProfitPct: pos.takeProfitPct,
                  });
                  const tpPrice = tpCalc.tpPrice;
                  const pnlPos = pos.unrealizedPnlUsd >= 0;
                  return (
                    <tr
                      key={pos.id}
                      onClick={() => onOpenChart?.(pos.symbol)}
                      className={`transition-colors hover:bg-[#121A26] ${
                        onOpenChart ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="py-3 pl-5 pr-2 font-sans font-bold text-white">
                        <span className={onOpenChart ? 'underline-offset-2 hover:text-[#60A5FA] hover:underline' : ''}>
                          {pos.baseAsset}
                        </span>
                        <span className="ml-0.5 text-[11px] font-normal text-slate-500">
                          /USDT
                        </span>
                      </td>
                      <td className="px-3 py-3 font-sans">
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                            pos.side === 'LONG'
                              ? 'bg-[#0D211A] text-[#34D399]'
                              : 'bg-[#231016] text-[#FB7185]'
                          }`}
                        >
                          {pos.side === 'LONG' ? 'Лонг' : 'Шорт'}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-sans text-[12px] text-slate-300">
                        {pos.mode === 'live' ? 'Bybit Live' : 'Демо'}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-200">
                        {fmtPrice(pos.entryPrice)}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-white">
                        {fmtPrice(pos.currentPrice)}
                      </td>
                      <td className="px-3 py-3 text-right text-[11.5px]">
                        {pos.trailingTpEnabled ? (
                          pos.trailingActive && pos.trailingStopPrice ? (
                            <div className="text-[#34D399]">
                              Трейл стоп {fmtPrice(pos.trailingStopPrice)}
                              <span className="ml-1 text-[10.5px] text-emerald-200">
                                (пик +{pos.peakMovePct.toFixed(2)}%)
                              </span>
                            </div>
                          ) : (
                            <div className="text-[#34D399]">
                              Трейл от +
                              {(pos.trailingActivationPct && pos.trailingActivationPct > 0
                                ? pos.trailingActivationPct
                                : tpCalc.effectiveTpPct > 0
                                ? tpCalc.effectiveTpPct
                                : pos.takeProfitPct
                              ).toFixed(2)}
                              %
                              <span className="ml-1 text-[10.5px] text-slate-400">
                                (откат {pos.trailingCallbackPct}%)
                              </span>
                            </div>
                          )
                        ) : (
                          <div className="text-[#34D399]">
                            TP {fmtPrice(tpPrice)}
                            {tpCalc.cappedByLevel ? ' (до ур.)' : ''}
                          </div>
                        )}
                        <div className="text-[#FBBF24]">
                          {pos.nextDcaPrice ? `Уср. ${fmtPrice(pos.nextDcaPrice)}` : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right text-[12px] text-slate-200">
                        <div>${pos.marginUsdt.toFixed(0)}</div>
                        <div className="text-[11px] text-slate-400">
                          {pos.dcaCount}/{pos.dcaMaxOrders}
                        </div>
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-bold ${
                          pnlPos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                        }`}
                      >
                        <div>
                          {pnlPos ? '+' : ''}${pos.unrealizedPnlUsd.toFixed(2)}
                        </div>
                        <div className="text-[11px] font-medium">
                          {pos.unrealizedMovePct >= 0 ? '+' : ''}
                          {pos.unrealizedMovePct.toFixed(2)}%
                        </div>
                      </td>
                      <td
                        className="py-3 pl-3 pr-5 text-right font-sans"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={() => onOpenChart(pos.symbol)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#2563EB]/45 bg-[#121F35] px-2.5 py-1 text-[11.5px] font-semibold text-[#93C5FD] transition-colors hover:bg-[#1A2D4D]"
                            >
                              <LineChart className="h-3.5 w-3.5" />
                              <span>График</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onClosePosition(pos.id, false)}
                            className="rounded-md border border-[#1C2635] bg-[#131B26] px-2.5 py-1 text-[11.5px] font-semibold text-slate-200 hover:bg-[#1E2A3B]"
                          >
                            Закрыть
                          </button>
                          {pos.mode === 'live' && (
                            <button
                              type="button"
                              onClick={() => onClosePosition(pos.id, true)}
                              title="Убрать из списка без отправки ордера"
                              className="rounded-md border border-[#1C2635] bg-[#0A1018] px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                            >
                              Снять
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

      {/* Bottom 2-column split: History (~66%) & Event Log (~33%) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Trade History */}
        <section className="overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D] lg:col-span-8">
          <div className="border-b border-[#1C2635] px-5 py-3.5">
            <h2 className="text-[15px] font-extrabold text-white">
              История сделок ({tradeHistory.length})
            </h2>
          </div>

          {/* Mobile trade history list */}
          <div className="divide-y divide-[#151D2B] md:hidden">
            {tradeHistory.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12.5px] text-slate-400">
                Завершённых сделок пока нет
              </div>
            ) : (
              tradeHistory.slice(0, 60).map((t) => {
                const pos = t.netPnlUsd >= 0;
                return (
                  <button
                    key={`mh-${t.id}`}
                    type="button"
                    onClick={() => onOpenChart?.(t.symbol)}
                    className="block w-full px-3.5 py-2.5 text-left active:bg-[#121A26]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold text-white">{t.baseAsset}</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            t.side === 'LONG' ? 'text-[#34D399]' : 'text-[#FB7185]'
                          }`}
                        >
                          {t.side === 'LONG' ? 'Лонг' : 'Шорт'}
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-500">
                          {fmtTime(t.closedAt)}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-[13px] font-bold tabular-nums ${
                          pos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                        }`}
                      >
                        {pos ? '+' : ''}${t.netPnlUsd.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono tabular-nums">
                        {fmtPrice(t.entryPrice)} → {fmtPrice(t.exitPrice)}
                      </span>
                      <span>{CLOSE_REASON_RU[t.closeReason]}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[600px] text-left">
              <thead>
                <tr className="border-b border-[#161F2D] text-[11.5px] font-semibold text-slate-400">
                  <th className="py-2.5 pl-5 pr-2">Время</th>
                  <th className="px-3 py-2.5">Монета</th>
                  <th className="px-3 py-2.5">Сторона</th>
                  <th className="px-3 py-2.5 text-right">Вход → Выход</th>
                  <th className="px-3 py-2.5 text-right">Причина</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151D2B] font-mono text-[12px] tabular-nums">
                {tradeHistory.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center font-sans text-[13px] text-slate-400"
                    >
                      Завершённых сделок пока нет
                    </td>
                  </tr>
                ) : (
                  tradeHistory.slice(0, 60).map((t) => {
                    const pos = t.netPnlUsd >= 0;
                    return (
                      <tr
                        key={t.id}
                        onClick={() => onOpenChart?.(t.symbol)}
                        className={`transition-colors hover:bg-[#121A26] ${
                          onOpenChart ? 'cursor-pointer' : ''
                        }`}
                      >
                        <td className="py-2.5 pl-5 pr-2 text-slate-400">{fmtTime(t.closedAt)}</td>
                        <td className="px-3 py-2.5 font-sans font-bold text-white">
                          <span className={onOpenChart ? 'underline-offset-2 hover:text-[#60A5FA] hover:underline' : ''}>
                            {t.baseAsset}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-sans">
                          <span
                            className={`text-[11.5px] font-semibold ${
                              t.side === 'LONG' ? 'text-[#34D399]' : 'text-[#FB7185]'
                            }`}
                          >
                            {t.side === 'LONG' ? 'Лонг' : 'Шорт'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-200">
                          {fmtPrice(t.entryPrice)} → {fmtPrice(t.exitPrice)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans text-[11.5px] text-slate-400">
                          {CLOSE_REASON_RU[t.closeReason]}
                        </td>
                        <td
                          className={`py-2.5 pl-3 pr-5 text-right font-bold ${
                            pos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                          }`}
                        >
                          {pos ? '+' : ''}${t.netPnlUsd.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bot Event Log */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D] lg:col-span-4">
          <div className="border-b border-[#1C2635] px-5 py-3.5">
            <h2 className="text-[15px] font-extrabold text-white">Журнал событий бота</h2>
          </div>

          <div className="max-h-[420px] flex-1 divide-y divide-[#151D2B] overflow-y-auto px-4 py-1">
            {events.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-slate-500">
                Событий пока нет
              </div>
            ) : (
              events.map((ev) => {
                const isOpen = openHintId === ev.id;
                const levelColor =
                  ev.level === 'error'
                    ? 'text-[#FB7185]'
                    : ev.level === 'warn'
                    ? 'text-[#FBBF24]'
                    : ev.level === 'trade'
                    ? 'text-[#34D399]'
                    : 'text-slate-400';
                return (
                  <div key={ev.id} className="py-3 text-[12px]">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {fmtTime(ev.time)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {ev.hint && (
                          <button
                            type="button"
                            onClick={() => setOpenHintId(isOpen ? null : ev.id)}
                            title="Показать подсказку"
                            className="inline-flex h-4.5 w-4.5 items-center justify-center rounded-full text-slate-400 transition-colors hover:text-white"
                          >
                            <HelpCircle className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <span className={`text-[11px] font-semibold ${levelColor}`}>
                          {EVENT_TYPE_RU[ev.level] ?? 'Система'}
                        </span>
                      </div>
                    </div>
                    <p className="leading-snug text-slate-200">{ev.message}</p>
                    {ev.hint && isOpen && (
                      <div className="mt-2 rounded-lg border border-[#2A3A50] bg-[#0A1018] px-3 py-2 text-[11.5px] leading-relaxed text-slate-300">
                        {ev.hint}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
