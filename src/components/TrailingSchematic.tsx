import React, { useMemo, useState } from 'react';
import { BotConfig } from '../types/market';

interface TrailingSchematicProps {
  config: BotConfig;
  mode: 'ultra' | 'main';
  layout?: 'stacked' | 'side-by-side';
  onUpdateConfig?: (patch: Partial<BotConfig>) => void;
}

export const TrailingSchematic: React.FC<TrailingSchematicProps> = ({
  config,
  mode,
  layout = 'stacked',
  onUpdateConfig,
}) => {
  const [previewSide, setPreviewSide] = useState<'SHORT' | 'LONG'>('SHORT');

  const isUltra = mode === 'ultra';
  const basePrice = 100;

  // Real order size, leverage, and round-trip fee directly from the active strategy only
  const orderMarginUsd = isUltra
    ? config.ultraScalpMarginUsdt > 0
      ? config.ultraScalpMarginUsdt
      : 10
    : config.marginUsdt;
  const effLeverage = isUltra ? 1 : Math.max(1, config.leverage || 1);
  const notionalUsd = orderMarginUsd * effLeverage;
  const roundTripFeePct = Math.max(0, (config.feePct || 0.055) * 2);
  const roundTripFeeUsd = notionalUsd * (roundTripFeePct / 100);
  const fmtMoney = (v: number) =>
    Math.abs(v) >= 100
      ? v.toFixed(0)
      : Math.abs(v) >= 10
        ? v.toFixed(2).replace(/\.00$/, '')
        : v.toFixed(2);

  // Entry trailing settings ("Трейлинг движения")
  const direction = isUltra ? config.ultraScalpDirection : config.tradeDirection;
  const triggerPct = Math.max(0.2, isUltra ? config.ultraScalpTriggerPct : config.entryOffsetPct);
  const entryTrailingOn = isUltra
    ? Boolean(config.ultraScalpEntryTrailingEnabled) && direction === 'rebound'
    : config.entryPullbackPct > 0 && direction === 'rebound';
  const entryPullbackPct = Math.max(
    0.05,
    isUltra
      ? config.ultraScalpPullbackPct > 0
        ? config.ultraScalpPullbackPct
        : 0.5
      : config.entryPullbackPct > 0
        ? config.entryPullbackPct
        : 0.5
  );

  // Profit trailing settings ("Трейлинг прибыли")
  const fixedTpPct = Math.max(0.1, isUltra ? config.ultraScalpTpPct : config.takeProfitPct);
  const tpTrailingOn = isUltra
    ? Boolean(config.ultraScalpTrailingTpEnabled)
    : Boolean(config.trailingTpEnabled);
  const tpCallbackPct = Math.max(
    0.05,
    isUltra
      ? config.ultraScalpTrailingCallbackPct > 0
        ? config.ultraScalpTrailingCallbackPct
        : 0.5
      : config.trailingCallbackPct > 0
        ? config.trailingCallbackPct
        : 0.5
  );

  // Interactive simulator sliders
  const defaultSpikeSim = useMemo(
    () => Math.round((triggerPct + 3) * 10) / 10,
    [triggerPct]
  );
  const defaultProfitSim = useMemo(
    () => Math.round((fixedTpPct + 0.7) * 10) / 10,
    [fixedTpPct]
  );

  const [spikeSimOverride, setSpikeSimOverride] = useState<number | null>(null);
  const [profitSimOverride, setProfitSimOverride] = useState<number | null>(null);

  const spikeMaxSlider = Math.max(12, Math.ceil(triggerPct + 6));
  const spikeSimPct = Math.min(spikeMaxSlider, Math.max(0.5, spikeSimOverride ?? defaultSpikeSim));

  const profitMaxSlider = Math.max(8, Math.ceil(fixedTpPct + 5));
  const profitSimPct = Math.min(
    profitMaxSlider,
    Math.max(0.2, profitSimOverride ?? defaultProfitSim)
  );

  const isShort = previewSide === 'SHORT';
  const spikeSign = isShort ? 1 : -1;
  const profitSign = isShort ? -1 : 1;

  // Panel 1: Entry math (anchored strictly at previous 3 candles' high/low)
  const triggerPrice = basePrice * (1 + (spikeSign * triggerPct) / 100);
  const spikePeakPrice = basePrice * (1 + (spikeSign * spikeSimPct) / 100);
  const entryArmed = entryTrailingOn && spikeSimPct >= triggerPct;
  const rawEntryFillPrice = entryArmed
    ? spikePeakPrice * (1 - (spikeSign * entryPullbackPct) / 100)
    : triggerPrice;
  const rawEntryMovePct = ((rawEntryFillPrice - basePrice) / basePrice) * 100;
  const entryBlockedByFloor = entryArmed && Math.abs(rawEntryMovePct) < triggerPct;
  const entryFillPrice = entryBlockedByFloor ? triggerPrice : rawEntryFillPrice;
  const entryWillOpen =
    !entryBlockedByFloor && (entryArmed || (!entryTrailingOn && spikeSimPct >= triggerPct));
  const entryMovePctFromBase = ((entryFillPrice - basePrice) / basePrice) * 100;

  // Panel 2: Profit trailing math with ironclad SL profit floor at fixedTpPct (+TP%)
  const tpRefEntry = entryWillOpen ? entryFillPrice : triggerPrice;
  const tpFloorPrice = tpRefEntry * (1 + (profitSign * fixedTpPct) / 100);
  const profitPeakPrice = tpRefEntry * (1 + (profitSign * profitSimPct) / 100);
  const tpActivated = tpTrailingOn && profitSimPct >= fixedTpPct;
  const tpTrailLockPct = tpActivated ? Math.max(fixedTpPct, profitSimPct - tpCallbackPct) : fixedTpPct;
  const tpClosedByFloor = tpActivated && profitSimPct - tpCallbackPct < fixedTpPct;
  const tpClosePrice = tpRefEntry * (1 + (profitSign * tpTrailLockPct) / 100);
  const tpGrossUsd = notionalUsd * (tpTrailLockPct / 100);
  const tpNetUsd = tpGrossUsd - roundTripFeeUsd;
  const tpClosePnlLabel = `${tpNetUsd >= 0 ? '+' : '−'}$${Math.abs(tpNetUsd).toFixed(2)}`;

  // SVG constants
  const W = 424;
  const H = 180;
  const plotL = 42;
  const plotR = 252;
  const topY = 18;
  const botY = H - 18;

  const prevCandlesExtreme = basePrice * (1 - spikeSign * 0.011);
  const p1Prices = [prevCandlesExtreme, basePrice, triggerPrice, spikePeakPrice, entryFillPrice];
  const p1LoRaw = Math.min(...p1Prices);
  const p1HiRaw = Math.max(...p1Prices);
  const p1Span = Math.max(p1HiRaw - p1LoRaw, basePrice * 0.02);
  const p1Lo = p1LoRaw - p1Span * 0.16;
  const p1Hi = p1HiRaw + p1Span * 0.16;
  const y1 = (p: number) => topY + ((p1Hi - p) / (p1Hi - p1Lo)) * (botY - topY);

  const p2Prices = [tpRefEntry, tpFloorPrice, profitPeakPrice, tpClosePrice];
  const p2LoRaw = Math.min(...p2Prices);
  const p2HiRaw = Math.max(...p2Prices);
  const p2Span = Math.max(p2HiRaw - p2LoRaw, tpRefEntry * 0.015);
  const p2Lo = p2LoRaw - p2Span * 0.22;
  const p2Hi = p2HiRaw + p2Span * 0.22;
  const y2 = (p: number) => topY + ((p2Hi - p) / (p2Hi - p2Lo)) * (botY - topY);

  type LabelRow = { id: string; y: number; text: string; color: string; bg: string; border: string };
  const relaxLabels = (rows: LabelRow[]) => {
    const sorted = [...rows].sort((a, b) => a.y - b.y);
    const minGap = 20;
    const minY = topY + 2;
    const maxY = botY - 2;
    for (let i = 0; i < sorted.length; i++) {
      sorted[i].y = Math.max(minY, Math.min(maxY, sorted[i].y));
      if (i > 0 && sorted[i].y < sorted[i - 1].y + minGap) {
        sorted[i].y = sorted[i - 1].y + minGap;
      }
    }
    if (sorted.length && sorted[sorted.length - 1].y > maxY) {
      sorted[sorted.length - 1].y = maxY;
      for (let i = sorted.length - 2; i >= 0; i--) {
        if (sorted[i].y > sorted[i + 1].y - minGap) {
          sorted[i].y = sorted[i + 1].y - minGap;
        }
      }
    }
    return sorted;
  };

  const p1Labels = relaxLabels([
    {
      id: 'base',
      y: y1(basePrice),
      text: isShort ? 'Хай пред. свечей (0%)' : 'Лой пред. свечей (0%)',
      color: '#FCA5A5',
      bg: '#231015',
      border: 'rgba(244,63,94,0.55)',
    },
    {
      id: 'trig',
      y: y1(triggerPrice),
      text: `Порог ${isShort ? '+' : '−'}${triggerPct.toFixed(1)}% (не ниже)`,
      color: '#FBBF24',
      bg: '#231908',
      border: 'rgba(245,158,11,0.55)',
    },
    ...(entryArmed
      ? [
          {
            id: 'peak',
            y: y1(spikePeakPrice),
            text: `Пик ${isShort ? '+' : '−'}${spikeSimPct.toFixed(1)}%`,
            color: '#FDE68A',
            bg: '#2A1F06',
            border: 'rgba(251,191,36,0.85)',
          },
          {
            id: 'entry',
            y: y1(entryFillPrice),
            text: entryBlockedByFloor
              ? `Пропуск (< ${triggerPct.toFixed(1)}%)`
              : `Вход $${fmtMoney(orderMarginUsd)} (${entryMovePctFromBase >= 0 ? '+' : ''}${entryMovePctFromBase.toFixed(2)}%)`,
            color: entryBlockedByFloor ? '#CBD5E1' : isShort ? '#FDA4AF' : '#6EE7B7',
            bg: entryBlockedByFloor ? '#1E293B' : isShort ? '#2A1219' : '#0D241C',
            border: entryBlockedByFloor
              ? 'rgba(148,163,184,0.6)'
              : isShort
                ? 'rgba(244,63,94,0.85)'
                : 'rgba(16,185,129,0.85)',
          },
        ]
      : entryWillOpen
        ? [
            {
              id: 'entry',
              y: y1(entryFillPrice),
              text: `Вход $${fmtMoney(orderMarginUsd)} (${isShort ? '+' : '−'}${triggerPct.toFixed(1)}%)`,
              color: isShort ? '#FDA4AF' : '#6EE7B7',
              bg: isShort ? '#2A1219' : '#0D241C',
              border: isShort ? 'rgba(244,63,94,0.85)' : 'rgba(16,185,129,0.85)',
            },
          ]
        : []),
  ]);

  const p2Labels = relaxLabels([
    {
      id: 'entry',
      y: y2(tpRefEntry),
      text: `Вход ${isShort ? 'ШОРТ' : 'ЛОНГ'} $${fmtMoney(orderMarginUsd)}`,
      color: isShort ? '#FDA4AF' : '#6EE7B7',
      bg: isShort ? '#2A1219' : '#0D241C',
      border: isShort ? 'rgba(244,63,94,0.65)' : 'rgba(16,185,129,0.65)',
    },
    ...(tpTrailingOn
      ? [
          {
            id: 'floor',
            y: y2(tpFloorPrice),
            text: `SL-страховка +${fixedTpPct.toFixed(1)}%`,
            color: '#FCD34D',
            bg: '#231A08',
            border: 'rgba(245,158,11,0.75)',
          },
          ...(tpActivated
            ? [
                {
                  id: 'peak',
                  y: y2(profitPeakPrice),
                  text: `Пик +${profitSimPct.toFixed(1)}%`,
                  color: '#FDE68A',
                  bg: '#2A1F06',
                  border: 'rgba(251,191,36,0.85)',
                },
                {
                  id: 'close',
                  y: y2(tpClosePrice),
                  text: tpClosedByFloor
                    ? `SL +${tpTrailLockPct.toFixed(2)}% (${tpClosePnlLabel})`
                    : `Трейл +${tpTrailLockPct.toFixed(2)}% (${tpClosePnlLabel})`,
                  color: tpClosedByFloor ? '#FDE68A' : '#5EEAD4',
                  bg: tpClosedByFloor ? '#291D07' : '#08201E',
                  border: tpClosedByFloor ? 'rgba(251,191,36,0.85)' : 'rgba(45,212,191,0.9)',
                },
              ]
            : []),
        ]
      : [
          {
            id: 'close',
            y: y2(tpFloorPrice),
            text: `Фикс. TP +${fixedTpPct.toFixed(1)}% (${tpClosePnlLabel})`,
            color: '#34D399',
            bg: '#091E16',
            border: 'rgba(16,185,129,0.8)',
          },
        ]),
  ]);

  const candleBodyColor = isShort ? '#10B981' : '#F43F5E';
  const profitBodyColor = isShort ? '#F43F5E' : '#10B981';

  return (
    <div className="rounded-xl border border-[#243247] bg-[#080D14] p-3 space-y-3 sm:p-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-bold text-white">Трейлинг входа и прибыли</div>
          <div className="text-[10.5px] text-slate-400">
            Для ордера{' '}
            <span className="font-mono font-bold text-amber-300">
              ${fmtMoney(orderMarginUsd)} ({effLeverage}×)
            </span>{' '}
            · всё считается сначала на сервере
          </div>
        </div>
        <div className="flex rounded-lg border border-[#1C2635] bg-[#0D131C] p-0.5 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setPreviewSide('SHORT')}
            className={`rounded-md px-2.5 py-1 transition-colors ${
              isShort ? 'bg-[#F43F5E]/20 text-[#FB7185]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            ШОРТ
          </button>
          <button
            type="button"
            onClick={() => setPreviewSide('LONG')}
            className={`rounded-md px-2.5 py-1 transition-colors ${
              !isShort ? 'bg-[#10B981]/20 text-[#34D399]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            ЛОНГ
          </button>
        </div>
      </div>

      <div className={layout === 'side-by-side' ? 'grid grid-cols-1 gap-3 lg:grid-cols-2' : 'space-y-3'}>
        {/* 1. ENTRY TRAILING ("Трейлинг движения") */}
        <div className="rounded-lg border border-amber-500/25 bg-[#0C1016] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] font-bold text-amber-300">
              {onUpdateConfig && isUltra && (
                <input
                  type="checkbox"
                  checked={Boolean(config.ultraScalpEntryTrailingEnabled)}
                  disabled={direction !== 'rebound'}
                  onChange={(e) =>
                    onUpdateConfig({
                      ultraScalpEntryTrailingEnabled: e.target.checked,
                      ...(e.target.checked && config.ultraScalpPullbackPct <= 0
                        ? { ultraScalpPullbackPct: 0.5 }
                        : {}),
                    })
                  }
                  className="h-4 w-4 accent-amber-400"
                />
              )}
              <span>1. Трейлинг движения (вход)</span>
            </label>
            <span className="font-mono text-[10.5px] font-semibold text-amber-200/80">
              {entryTrailingOn ? `откат ${entryPullbackPct.toFixed(2)}%` : 'сразу на пороге'}
            </span>
          </div>

          <div className="text-[10.5px] leading-snug text-slate-400">
            {entryTrailingOn
              ? `Когда 1м свеча пробивает ${triggerPct.toFixed(1)}% от ${isShort ? 'хая' : 'лоя'} 3 пред. свечей — не входит сразу, тянет пик и открывает на откате ${entryPullbackPct.toFixed(2)}% (но не ниже ${triggerPct.toFixed(1)}%).`
              : `Входит сразу при пробое ${triggerPct.toFixed(1)}% от ${isShort ? 'хая' : 'лоя'} 3 пред. свечей (IOC-защита: не ниже порога).`}
          </div>

          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-full">
            {[p1Lo + (p1Hi - p1Lo) * 0.25, (p1Lo + p1Hi) / 2, p1Hi - (p1Hi - p1Lo) * 0.25].map(
              (p, i) => (
                <g key={i}>
                  <line x1={plotL} x2={plotR} y1={y1(p)} y2={y1(p)} stroke="#151E2B" strokeWidth={1} />
                  <text
                    x={plotL - 4}
                    y={y1(p) + 3}
                    textAnchor="end"
                    fill="#475569"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {p.toFixed(1)}
                  </text>
                </g>
              )
            )}
            <line x1={plotL} x2={plotR} y1={y1(basePrice)} y2={y1(basePrice)} stroke="#F43F5E" strokeWidth={1.3} strokeDasharray="3 3" strokeOpacity={0.85} />
            <line x1={54} x2={132} y1={y1(basePrice)} y2={y1(basePrice)} stroke="#FB7185" strokeWidth={2.2} />
            <line
              x1={plotL}
              x2={plotR}
              y1={y1(triggerPrice)}
              y2={y1(triggerPrice)}
              stroke="#F59E0B"
              strokeWidth={1.35}
              strokeDasharray="4 3"
            />
            {entryArmed && !entryBlockedByFloor && (
              <rect
                x={136}
                y={Math.min(y1(spikePeakPrice), y1(entryFillPrice))}
                width={plotR - 136}
                height={Math.max(3, Math.abs(y1(entryFillPrice) - y1(spikePeakPrice)))}
                fill="rgba(245, 158, 11, 0.16)"
              />
            )}
            {[0, 1, 2].map((i) => {
              const x = 66 + i * 22;
              const yRef = y1(basePrice);
              const wickDrop = i === 1 ? 0 : 0.0012;
              const wickEdge = basePrice * (1 - spikeSign * wickDrop);
              const bodyStart = basePrice * (1 - spikeSign * (0.0028 + (i === 1 ? 0.0004 : 0)));
              const bodyEnd = basePrice * (1 - spikeSign * (0.0072 + (i === 2 ? 0.0012 : 0)));
              const wickFar = basePrice * (1 - spikeSign * (0.0098 + (i % 2 === 0 ? 0.0008 : 0)));
              const yWickEdge = y1(wickEdge);
              const yWickFar = y1(wickFar);
              return (
                <g key={i}>
                  <line
                    x1={x}
                    x2={x}
                    y1={Math.min(yWickEdge, yWickFar)}
                    y2={Math.max(yWickEdge, yWickFar)}
                    stroke="#64748B"
                    strokeWidth={1.3}
                  />
                  {i === 1 && <circle cx={x} cy={yRef} r={2} fill="#FB7185" />}
                  <rect
                    x={x - 5}
                    y={Math.min(y1(bodyStart), y1(bodyEnd))}
                    width={10}
                    height={Math.max(4, Math.abs(y1(bodyEnd) - y1(bodyStart)))}
                    rx={1.5}
                    fill={i % 2 === 0 ? '#334155' : '#475569'}
                  />
                </g>
              );
            })}
            {(() => {
              const cx = 148;
              const candleOpen = basePrice * (1 - spikeSign * 0.0055);
              const yOpen = y1(candleOpen);
              const yPeak = y1(spikePeakPrice);
              const bodyTargetY = entryArmed && !entryBlockedByFloor ? y1(entryFillPrice) : yPeak;
              return (
                <g>
                  <line x1={cx} x2={cx} y1={Math.min(yOpen, yPeak)} y2={Math.max(yOpen, yPeak)} stroke={candleBodyColor} strokeWidth={2} />
                  <rect
                    x={cx - 8}
                    y={Math.min(yOpen, bodyTargetY)}
                    width={16}
                    height={Math.max(4, Math.abs(bodyTargetY - yOpen))}
                    rx={2}
                    fill={candleBodyColor}
                    fillOpacity={0.9}
                  />
                  <circle cx={cx} cy={yPeak} r={4} fill="#FBBF24" stroke="#080D14" strokeWidth={1.5} />
                </g>
              );
            })()}
            {entryArmed && !entryBlockedByFloor && (
              <g>
                <line x1={148} x2={plotR} y1={y1(spikePeakPrice)} y2={y1(spikePeakPrice)} stroke="#FBBF24" strokeWidth={1.5} />
                <line x1={148} x2={plotR} y1={y1(entryFillPrice)} y2={y1(entryFillPrice)} stroke={isShort ? '#F43F5E' : '#10B981'} strokeWidth={1.7} strokeDasharray="5 3" />
                <line x1={184} x2={184} y1={y1(spikePeakPrice)} y2={y1(entryFillPrice)} stroke="#FBBF24" strokeWidth={1.5} />
                <circle cx={184} cy={y1(entryFillPrice)} r={4} fill={isShort ? '#F43F5E' : '#10B981'} stroke="#080D14" strokeWidth={1.5} />
                <text
                  x={192}
                  y={(y1(spikePeakPrice) + y1(entryFillPrice)) / 2 + 3}
                  fill="#FCD34D"
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {isShort ? '↓' : '↑'} {entryPullbackPct.toFixed(2)}%
                </text>
              </g>
            )}
            {!entryArmed && entryWillOpen && (
              <circle cx={148} cy={y1(triggerPrice)} r={4.5} fill={isShort ? '#F43F5E' : '#10B981'} stroke="#080D14" strokeWidth={1.5} />
            )}
            {p1Labels.map((lbl) => (
              <g key={lbl.id} transform={`translate(${plotR + 6}, ${lbl.y})`}>
                <rect x={0} y={-8.5} width={160} height={17} rx={4} fill={lbl.bg} stroke={lbl.border} strokeWidth={1} />
                <text x={6} y={3.2} fill={lbl.color} fontSize="8.6" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  {lbl.text}
                </text>
              </g>
            ))}
          </svg>

          {onUpdateConfig && isUltra && entryTrailingOn && (
            <div className="flex flex-col gap-1.5 border-t border-amber-500/15 pt-2 sm:flex-row sm:items-center sm:gap-2">
              <div className="flex items-center justify-between sm:w-[116px] sm:shrink-0">
                <span className="text-[11px] text-slate-300 sm:text-[10.5px]">Откат от пика %</span>
                <input
                  type="number"
                  min={0.05}
                  max={5}
                  step={0.05}
                  value={entryPullbackPct}
                  onChange={(e) => onUpdateConfig({ ultraScalpPullbackPct: Number(e.target.value) })}
                  className="h-7 w-16 rounded border border-amber-500/40 bg-[#0E141D] px-1.5 text-right font-mono text-[11.5px] font-bold text-amber-300 outline-none focus:border-amber-400 sm:hidden"
                />
              </div>
              <input
                type="range"
                min={0.05}
                max={3}
                step={0.05}
                value={Math.min(3, entryPullbackPct)}
                onChange={(e) => onUpdateConfig({ ultraScalpPullbackPct: Number(e.target.value) })}
                className="eros-slider w-full"
              />
              <input
                type="number"
                min={0.05}
                max={5}
                step={0.05}
                value={entryPullbackPct}
                onChange={(e) => onUpdateConfig({ ultraScalpPullbackPct: Number(e.target.value) })}
                className="hidden h-6 w-14 shrink-0 rounded border border-amber-500/40 bg-[#0E141D] px-1 text-right font-mono text-[11px] font-bold text-amber-300 outline-none focus:border-amber-400 sm:block"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5 border-t border-[#1C2635] pt-2 sm:flex-row sm:items-center sm:gap-2">
            <div className="flex items-center justify-between sm:w-[116px] sm:shrink-0">
              <span className="text-[10.5px] text-slate-500 sm:text-[10px]">Пример импульса:</span>
              <span className="font-mono text-[11px] font-bold text-amber-300 sm:hidden">
                {isShort ? '+' : '−'}{spikeSimPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={spikeMaxSlider}
              step={0.1}
              value={spikeSimPct}
              onChange={(e) => setSpikeSimOverride(Number(e.target.value))}
              className="eros-slider w-full"
            />
            <span className="hidden w-14 shrink-0 text-right font-mono text-[10.5px] font-bold text-amber-300 sm:block">
              {isShort ? '+' : '−'}{spikeSimPct.toFixed(1)}%
            </span>
          </div>
        </div>

        {/* 2. PROFIT TRAILING ("Трейлинг прибыли") with ironclad SL floor at TP% */}
        <div className="rounded-lg border border-emerald-500/25 bg-[#091210] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] font-bold text-emerald-300">
              {onUpdateConfig && isUltra && (
                <input
                  type="checkbox"
                  checked={Boolean(config.ultraScalpTrailingTpEnabled)}
                  onChange={(e) =>
                    onUpdateConfig({
                      ultraScalpTrailingTpEnabled: e.target.checked,
                      ...(e.target.checked && config.ultraScalpTrailingCallbackPct <= 0
                        ? { ultraScalpTrailingCallbackPct: 0.5 }
                        : {}),
                    })
                  }
                  className="h-4 w-4 accent-teal-400"
                />
              )}
              <span>2. Трейлинг прибыли (выход)</span>
            </label>
            <span className="font-mono text-[10.5px] font-semibold text-teal-300">
              {tpTrailingOn ? `SL +${fixedTpPct.toFixed(1)}% · откат ${tpCallbackPct.toFixed(2)}%` : `фикс. +${fixedTpPct.toFixed(1)}%`}
            </span>
          </div>

          <div className="text-[10.5px] leading-snug text-slate-400">
            {tpTrailingOn
              ? `При пробое +${fixedTpPct.toFixed(1)}% ставит биржевой стоп-лосс на +${fixedTpPct.toFixed(1)}% (страховка прибыли), тянет пик и закрывает на откате ${tpCallbackPct.toFixed(2)}%.`
              : `Закрывает сделку сразу на +${fixedTpPct.toFixed(1)}% (${tpClosePnlLabel} чистыми).`}
          </div>

          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-full">
            {[p2Lo + (p2Hi - p2Lo) * 0.25, (p2Lo + p2Hi) / 2, p2Hi - (p2Hi - p2Lo) * 0.25].map(
              (p, i) => (
                <g key={i}>
                  <line x1={plotL} x2={plotR} y1={y2(p)} y2={y2(p)} stroke="#12211D" strokeWidth={1} />
                  <text
                    x={plotL - 4}
                    y={y2(p) + 3}
                    textAnchor="end"
                    fill="#475569"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {p.toFixed(1)}
                  </text>
                </g>
              )
            )}
            <rect
              x={92}
              y={Math.min(y2(tpRefEntry), y2(tpActivated ? profitPeakPrice : tpFloorPrice))}
              width={plotR - 92}
              height={Math.max(3, Math.abs(y2(tpActivated ? profitPeakPrice : tpFloorPrice) - y2(tpRefEntry)))}
              fill="rgba(16, 185, 129, 0.11)"
            />
            {tpActivated && (
              <rect
                x={140}
                y={Math.min(y2(profitPeakPrice), y2(tpClosePrice))}
                width={plotR - 140}
                height={Math.max(3, Math.abs(y2(tpClosePrice) - y2(profitPeakPrice)))}
                fill={tpClosedByFloor ? 'rgba(245, 158, 11, 0.18)' : 'rgba(45, 212, 191, 0.2)'}
              />
            )}
            <line x1={plotL} x2={plotR} y1={y2(tpRefEntry)} y2={y2(tpRefEntry)} stroke={isShort ? '#F43F5E' : '#10B981'} strokeWidth={1.4} />
            <line
              x1={plotL}
              x2={plotR}
              y1={y2(tpFloorPrice)}
              y2={y2(tpFloorPrice)}
              stroke={tpTrailingOn ? '#F59E0B' : '#10B981'}
              strokeWidth={1.6}
              strokeDasharray="4 3"
            />
            <circle cx={92} cy={y2(tpRefEntry)} r={4} fill={isShort ? '#F43F5E' : '#10B981'} stroke="#080D14" strokeWidth={1.5} />
            {(() => {
              const cx = 148;
              const yE = y2(tpRefEntry);
              const yP = y2(profitPeakPrice);
              const yBodyEnd = tpActivated ? y2(tpClosePrice) : yP;
              return (
                <g>
                  <line x1={cx} x2={cx} y1={Math.min(yE, yP)} y2={Math.max(yE, yP)} stroke={profitBodyColor} strokeWidth={2} />
                  <rect
                    x={cx - 8}
                    y={Math.min(yE, yBodyEnd)}
                    width={16}
                    height={Math.max(4, Math.abs(yBodyEnd - yE))}
                    rx={2}
                    fill={profitBodyColor}
                    fillOpacity={0.9}
                  />
                  <text
                    x={cx - 18}
                    y={(yE + yP) / 2 + 3}
                    textAnchor="end"
                    fill="#6EE7B7"
                    fontSize="8.8"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    +{profitSimPct.toFixed(1)}% {isShort ? '↓' : '↑'}
                  </text>
                </g>
              );
            })()}
            {tpActivated && (
              <g>
                <line x1={148} x2={plotR} y1={y2(profitPeakPrice)} y2={y2(profitPeakPrice)} stroke="#FBBF24" strokeWidth={1.5} />
                <circle cx={148} cy={y2(profitPeakPrice)} r={4} fill="#FBBF24" stroke="#080D14" strokeWidth={1.5} />
                <line
                  x1={148}
                  x2={plotR}
                  y1={y2(tpClosePrice)}
                  y2={y2(tpClosePrice)}
                  stroke={tpClosedByFloor ? '#F59E0B' : '#2DD4BF'}
                  strokeWidth={1.8}
                  strokeDasharray="6 2"
                />
                <line
                  x1={184}
                  x2={184}
                  y1={y2(profitPeakPrice)}
                  y2={y2(tpClosePrice)}
                  stroke={tpClosedByFloor ? '#F59E0B' : '#2DD4BF'}
                  strokeWidth={1.5}
                />
                <circle
                  cx={184}
                  cy={y2(tpClosePrice)}
                  r={4}
                  fill={tpClosedByFloor ? '#F59E0B' : '#2DD4BF'}
                  stroke="#080D14"
                  strokeWidth={1.5}
                />
                <text
                  x={192}
                  y={(y2(profitPeakPrice) + y2(tpClosePrice)) / 2 + 3}
                  fill={tpClosedByFloor ? '#FCD34D' : '#5EEAD4'}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {isShort ? '↑' : '↓'} {tpClosedByFloor ? 'до SL' : `${tpCallbackPct.toFixed(2)}%`}
                </text>
              </g>
            )}
            {p2Labels.map((lbl) => (
              <g key={lbl.id} transform={`translate(${plotR + 6}, ${lbl.y})`}>
                <rect x={0} y={-8.5} width={160} height={17} rx={4} fill={lbl.bg} stroke={lbl.border} strokeWidth={1} />
                <text x={6} y={3.2} fill={lbl.color} fontSize="8.6" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  {lbl.text}
                </text>
              </g>
            ))}
          </svg>

          {onUpdateConfig && isUltra && tpTrailingOn && (
            <div className="flex flex-col gap-1.5 border-t border-emerald-500/15 pt-2 sm:flex-row sm:items-center sm:gap-2">
              <div className="flex items-center justify-between sm:w-[116px] sm:shrink-0">
                <span className="text-[11px] text-slate-300 sm:text-[10.5px]">Откат закрытия %</span>
                <input
                  type="number"
                  min={0.05}
                  max={20}
                  step={0.05}
                  value={tpCallbackPct}
                  onChange={(e) => onUpdateConfig({ ultraScalpTrailingCallbackPct: Number(e.target.value) })}
                  className="h-7 w-16 rounded border border-emerald-500/40 bg-[#0E141D] px-1.5 text-right font-mono text-[11.5px] font-bold text-[#34D399] outline-none focus:border-emerald-400 sm:hidden"
                />
              </div>
              <input
                type="range"
                min={0.05}
                max={3}
                step={0.05}
                value={Math.min(3, tpCallbackPct)}
                onChange={(e) => onUpdateConfig({ ultraScalpTrailingCallbackPct: Number(e.target.value) })}
                className="eros-slider w-full"
              />
              <input
                type="number"
                min={0.05}
                max={20}
                step={0.05}
                value={tpCallbackPct}
                onChange={(e) => onUpdateConfig({ ultraScalpTrailingCallbackPct: Number(e.target.value) })}
                className="hidden h-6 w-14 shrink-0 rounded border border-emerald-500/40 bg-[#0E141D] px-1 text-right font-mono text-[11px] font-bold text-[#34D399] outline-none focus:border-emerald-400 sm:block"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5 border-t border-emerald-500/15 pt-2 sm:flex-row sm:items-center sm:gap-2">
            <div className="flex items-center justify-between sm:w-[116px] sm:shrink-0">
              <span className="text-[10.5px] text-slate-500 sm:text-[10px]">Пример пика:</span>
              <span className="font-mono text-[11px] font-bold text-[#34D399] sm:hidden">
                +{profitSimPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={profitMaxSlider}
              step={0.1}
              value={profitSimPct}
              onChange={(e) => setProfitSimOverride(Number(e.target.value))}
              className="eros-slider w-full"
            />
            <span className="hidden w-14 shrink-0 text-right font-mono text-[10.5px] font-bold text-[#34D399] sm:block">
              +{profitSimPct.toFixed(1)}%
            </span>
          </div>
        </div>
      </div>

      {/* Plain 1-line summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1C2635] bg-[#0C121B] px-3 py-2 text-[11px]">
        <div className="text-slate-300">
          <span className="text-slate-500">Вход: </span>
          <strong className="font-mono text-white">${fmtMoney(orderMarginUsd)}</strong>{' '}
          {entryBlockedByFloor ? (
            <span className="text-slate-300">
              пропуск (откат ниже порога {triggerPct.toFixed(1)}% от {isShort ? 'хая' : 'лоя'} пред. свечей)
            </span>
          ) : entryArmed ? (
            <span className="text-amber-300">
              по откату ({entryMovePctFromBase >= 0 ? '+' : ''}{entryMovePctFromBase.toFixed(2)}% от {isShort ? 'хая' : 'лоя'})
            </span>
          ) : entryWillOpen ? (
            <span className="text-emerald-300">
              сразу на {isShort ? '+' : '−'}{triggerPct.toFixed(1)}% от {isShort ? 'хая' : 'лоя'}
            </span>
          ) : (
            <span className="text-slate-400">
              ждёт {triggerPct.toFixed(1)}% от {isShort ? 'хая' : 'лоя'} пред. свечей
            </span>
          )}
        </div>
        <div className="text-slate-300">
          <span className="text-slate-500">Выход: </span>
          {tpTrailingOn ? (
            tpActivated ? (
              <span className={tpClosedByFloor ? 'text-amber-300' : 'text-teal-300'}>
                {tpClosedByFloor ? 'страховка SL ' : 'трейлинг '}
                <strong className="font-mono">
                  +{tpTrailLockPct.toFixed(2)}% ({tpClosePnlLabel} чистыми)
                </strong>
              </span>
            ) : (
              <span className="text-slate-400">ждёт прибыль +{fixedTpPct.toFixed(1)}%</span>
            )
          ) : (
            <strong className="font-mono text-[#34D399]">
              фикс. +{fixedTpPct.toFixed(1)}% ({tpClosePnlLabel} чистыми)
            </strong>
          )}
        </div>
      </div>
    </div>
  );
};
