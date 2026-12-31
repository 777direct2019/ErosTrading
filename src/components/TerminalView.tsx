import { RefreshCw } from 'lucide-react';
import type { BotAccountPayload, BotConfig, BotStatusPayload, VolatileCoinRow } from '../types/market';
import { getEffectiveWaveMinPct, WAVE_PRESETS } from '../utils/waves';
import { WaveTerminalChart } from './WaveTerminalChart';

interface TerminalViewProps {
  status: BotStatusPayload;
  accountCheck: BotAccountPayload | null;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onUpdateConfig: (patch: Partial<BotConfig>) => void;
  onRefreshTop10: () => void;
  top10Refreshing: boolean;
}

function fmtUsd(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '0.00';
  if (p >= 1000) return p.toFixed(2);
  if (p >= 100) return p.toFixed(3);
  if (p >= 10) return p.toFixed(4);
  if (p >= 0.1) return p.toFixed(5);
  return p.toFixed(6);
}

function fmtVol(v: number): string {
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}

function Sparkline({ data, positive }: { data: number[]; positive: boolean }) {
  if (!data.length) return <span className="text-slate-600">—</span>;
  const w = 78;
  const h = 22;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = Math.max(max - min, min * 0.0001 || 1);
  const pts = data
    .map((v, i) => {
      const x = data.length === 1 ? w / 2 : (i / (data.length - 1)) * w;
      const y = h - 2 - ((v - min) / range) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="inline-block overflow-visible">
      <polyline
        fill="none"
        stroke={positive ? '#10B981' : '#F43F5E'}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

export function TerminalView({
  status,
  accountCheck,
  selectedSymbol,
  onSelectSymbol,
  onUpdateConfig,
  onRefreshTop10,
  top10Refreshing,
}: TerminalViewProps) {
  const { config } = status;
  const isLive = config.mode === 'live';
  const liveBalance =
    status.liveEquity ??
    accountCheck?.bybit.equityUsdt ??
    accountCheck?.bybit.walletUsdt ??
    accountCheck?.bybit.availableUsdt;
  const liveFree = status.liveAvailableUsdt ?? accountCheck?.bybit.availableUsdt;
  const displayBalance = isLive && liveBalance !== undefined ? liveBalance : status.demoEquity;
  const totalPnl = status.stats.totalRealizedPnl + status.stats.totalUnrealizedPnl;
  const presetLabel = WAVE_PRESETS[config.wavePreset].label;
  const effWavePct = getEffectiveWaveMinPct(config.wavePreset, config.customWaveMinPct);

  const rows: VolatileCoinRow[] = status.volatileTop10 ?? [];
  const activeRow = rows.find((r) => r.symbol === selectedSymbol) ?? rows[0];
  const chartSymbol = selectedSymbol || activeRow?.symbol || 'BTCUSDT';
  const activePosition = status.openPositions.find(
    (p) => p.exchange === config.exchange && p.symbol === chartSymbol
  );
  const activePendingBreakout = (status.pendingBreakouts ?? []).find(
    (pb) => pb.symbol === chartSymbol
  );
  const symbolTrades = (status.tradeHistory ?? []).filter(
    (t) => t.exchange === config.exchange && t.symbol === chartSymbol
  );
  const chartLivePrice =
    rows.find((r) => r.symbol === chartSymbol)?.price ??
    activePosition?.currentPrice ??
    undefined;

  const updatedTimeStr = status.top10UpdatedAt
    ? new Date(status.top10UpdatedAt).toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

  return (
    <div className="space-y-4">
      {/* 4 KPI Cards (2-col compact on phone, 4-col on desktop) */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {/* Card 1: Balance */}
        <div className="rounded-xl border border-[#1C2635] bg-[#0E141D] px-3 py-2.5 sm:px-4 sm:py-3.5">
          <div className="text-[11px] font-medium text-slate-400 sm:text-[12px]">
            {isLive ? 'Баланс Bybit Live' : 'Демо-баланс'}
          </div>
          <div className="mt-1 font-mono text-[17px] font-extrabold leading-tight tabular-nums text-white sm:mt-1.5 sm:text-[22px] sm:leading-none">
            {isLive && liveBalance === undefined ? 'Нет ключа' : fmtUsd(displayBalance)}
          </div>
          {isLive && liveBalance !== undefined && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-slate-400 tabular-nums sm:text-[10.5px]">
              {liveFree !== undefined && <span>Своб. {fmtUsd(liveFree)}</span>}
              {status.detectedFeePct && status.detectedFeePct > (config.feePct || 0.055) + 0.005 ? (
                <span className="text-amber-300/90">ком. {status.detectedFeePct.toFixed(3)}%</span>
              ) : null}
            </div>
          )}
        </div>

        {/* Card 4 on mobile row 1 (Balance + State & PnL side by side!) */}
        <div className="rounded-xl border border-[#1C2635] bg-[#0E141D] px-3 py-2.5 sm:px-4 sm:py-3.5 lg:order-4">
          <div className="text-[11px] font-medium text-slate-400 sm:text-[12px]">Статус и PnL</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 sm:mt-1.5">
            <span className="text-[13.5px] font-extrabold text-white sm:text-[16px]">
              {config.running ? 'Работает' : 'На паузе'}
            </span>
            <span
              className={`font-mono text-[13.5px] font-bold tabular-nums sm:text-[16px] ${
                totalPnl >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'
              }`}
            >
              {totalPnl >= 0 ? '+' : ''}
              {fmtUsd(totalPnl)}
            </span>
          </div>
          <div className="mt-1 font-mono text-[10.5px] tabular-nums text-slate-400 sm:text-[11.5px]">
            Сделок: {status.stats.totalTrades} · Откр.: {status.openPositions.length}
          </div>
        </div>

        {/* Card 2: Execution mode */}
        <div className="col-span-2 rounded-xl border border-[#1C2635] bg-[#0E141D] px-3 py-2.5 sm:col-span-1 sm:px-4 sm:py-3.5 lg:order-2">
          <div className="text-[11px] font-medium text-slate-400 sm:text-[12px]">Режим исполнения</div>
          <div className="mt-1.5 grid grid-cols-2 rounded-lg border border-[#1C2635] bg-[#090E15] p-0.5 sm:mt-2">
            <button
              type="button"
              onClick={() => onUpdateConfig({ mode: 'demo' })}
              className={`h-8 whitespace-nowrap rounded-md text-[12px] font-bold transition-colors sm:text-[12.5px] ${
                !isLive ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Демо-счёт
            </button>
            <button
              type="button"
              onClick={() => onUpdateConfig({ mode: 'live' })}
              className={`h-8 whitespace-nowrap rounded-md text-[12px] font-bold transition-colors sm:text-[12.5px] ${
                isLive ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Bybit Live
            </button>
          </div>
        </div>

        {/* Card 3: Active strategy */}
        <div className="col-span-2 rounded-xl border border-[#1C2635] bg-[#0E141D] px-3 py-2.5 sm:col-span-1 sm:px-4 sm:py-3.5 lg:order-3">
          <div className="text-[11px] font-medium text-slate-400 sm:text-[12px]">Активная стратегия</div>
          {config.ultraScalpEnabled ? (
            <>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:mt-1.5">
                <span className="text-[14.5px] font-extrabold text-amber-400 sm:text-[16px]">Ультра-скальпинг</span>
                <span className="font-mono text-[13.5px] font-bold tabular-nums text-amber-300 sm:text-[15px]">
                  ≥{config.ultraScalpTriggerPct}%
                </span>
              </div>
              <div className="mt-1 font-mono text-[10.5px] leading-snug tabular-nums text-slate-400 sm:text-[11.5px]">
                От 3 пред. 1м-свечей · {config.ultraScalpDirection === 'rebound' ? 'откат' : 'по ходу'} ·{' '}
                {config.ultraScalpTrailingTpEnabled
                  ? `Трейлинг TP (откат ${config.ultraScalpTrailingCallbackPct}%)`
                  : `TP +${config.ultraScalpTpPct}%`}{' '}
                ·{' '}
                {config.ultraScalpUseDca
                  ? `уср. ${config.ultraScalpDcaCount}× (${config.ultraScalpDcaStepPct}%)`
                  : 'без уср.'}{' '}
                · без плеча (1×)
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 sm:mt-1.5">
                <span className="text-[14.5px] font-extrabold text-white sm:text-[16px]">{presetLabel}</span>
                <span className="text-slate-600">·</span>
                <span className="font-mono text-[12.5px] font-bold text-sky-400 sm:text-[13.5px]">
                  {({ '1m': '1м', '3m': '3м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ч', '4h': '4ч', '1d': '1Д' } as Record<string, string>)[config.waveTimeframe || '1m'] ?? '1м'}
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono text-[13.5px] font-bold tabular-nums text-[#F59E0B] sm:text-[15px]">
                  ≥{config.entryOffsetPct}%
                </span>
              </div>
              <div className="mt-1 font-mono text-[10.5px] leading-snug tabular-nums text-slate-400 sm:text-[11.5px]">
                {config.trailingTpEnabled
                  ? `Трейлинг TP (откат ${config.trailingCallbackPct}%)`
                  : `TP +${config.takeProfitPct}%`}{' '}
                ·{' '}
                {config.entryPullbackPct > 0 ? `Трейлинг входа ${config.entryPullbackPct}% · ` : ''}
                {config.dcaEnabled && config.dcaCount > 0
                  ? `Уср. ${config.dcaCount}× (${config.dcaStepPct}%)`
                  : 'Без уср.'}{' '}
                · {config.leverage === 1 ? 'без плеча (1×)' : `${config.leverage}x`} · волна ≥{effWavePct}%
              </div>
            </>
          )}
        </div>
      </div>

      {/* Quick-jump strip for currently open positions */}
      {status.openPositions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1C2635] bg-[#0E141D] px-4 py-2.5">
          <span className="text-[12px] font-semibold text-slate-400">
            Открытые сделки ({status.openPositions.length}):
          </span>
          {status.openPositions.map((p) => {
            const isActive = p.symbol === chartSymbol;
            const isShort = p.side === 'SHORT';
            const pnlPos = p.unrealizedPnlUsd >= 0;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectSymbol(p.symbol)}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                  isActive
                    ? isShort
                      ? 'border-[#F43F5E]/70 bg-[#2A1219] text-white'
                      : 'border-[#10B981]/70 bg-[#0D241C] text-white'
                    : 'border-[#1C2635] bg-[#131B26] text-slate-200 hover:bg-[#1B2635]'
                }`}
              >
                <span>{p.baseAsset}</span>
                <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                  {isShort ? 'ШОРТ' : 'ЛОНГ'}
                </span>
                <span
                  className={`font-mono text-[11.5px] tabular-nums ${
                    pnlPos ? 'text-[#34D399]' : 'text-[#FB7185]'
                  }`}
                >
                  {pnlPos ? '+' : ''}${p.unrealizedPnlUsd.toFixed(2)}
                </span>
                {p.trailingTpEnabled && (
                  <span className="font-mono text-[10.5px] tabular-nums text-emerald-300">
                    {p.trailingActive
                      ? `трейл пик +${p.peakMovePct.toFixed(2)}%`
                      : `трейл`}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Live armed trailing-entry pullback trackers */}
      {status.pendingBreakouts && status.pendingBreakouts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#1B150A] px-4 py-2.5">
          <span className="text-[12px] font-bold text-[#FBBF24]">
            Трейлинг входа (ждём откат):
          </span>
          {status.pendingBreakouts.map((pb) => {
            const isShort = pb.tradeSide === 'SHORT';
            return (
              <button
                key={pb.key}
                type="button"
                onClick={() => onSelectSymbol(pb.symbol)}
                className="inline-flex items-center gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#0E141D] px-2.5 py-1 text-[12px] font-semibold text-white transition-colors hover:border-[#F59E0B]"
              >
                <span>{pb.baseAsset}</span>
                <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                  {isShort ? 'ШОРТ' : 'ЛОНГ'}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-300">
                  пик {pb.bestMovePct.toFixed(2)}%
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#FCD34D]">
                  откат {pb.pullbackPct.toFixed(2)}%/{pb.targetPullbackPct}%
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Chart Card */}
      <WaveTerminalChart
        symbol={chartSymbol}
        livePrice={chartLivePrice}
        config={config}
        onUpdateConfig={onUpdateConfig}
        activePosition={activePosition}
        pendingBreakout={activePendingBreakout}
        tradeHistory={symbolTrades}
        height={470}
      />

      {/* Top-25 Volatile Coins */}
      <section className="overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1C2635] px-3.5 py-3 sm:px-5 sm:py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-extrabold text-white sm:text-[15px]">
              Топ-25 волатильных монет Bybit
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums sm:text-[12px]">
              {status.scannedPairsCount || 0} пар · обн. {updatedTimeStr}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshTop10}
            disabled={top10Refreshing}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1C2635] bg-[#131B26] px-2.5 text-[12px] font-semibold text-slate-200 transition-colors hover:bg-[#1B2635] disabled:opacity-60 sm:px-3 sm:text-[12.5px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${top10Refreshing ? 'animate-spin' : ''}`} />
            <span>Обновить</span>
          </button>
        </div>

        {/* Mobile app-style coin cards (no sideways scroll) */}
        <div className="divide-y divide-[#151D2B] md:hidden">
          {rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-slate-400">
              Сканируем свечи, объём и активность сделок Bybit для Топ-25 монет...
            </div>
          ) : (
            rows.map((row) => {
              const selected = row.symbol === chartSymbol;
              const chgPos = row.priceChange24hPct >= 0;
              const rowPos = status.openPositions.find(
                (p) => p.exchange === config.exchange && p.symbol === row.symbol
              );
              const minUsd = row.minOrderUsd ?? 0;
              const activeEntryUsd =
                config.ultraScalpEnabled && config.ultraScalpMarginUsdt > 0
                  ? config.ultraScalpMarginUsdt
                  : config.marginUsdt;
              const canOpen = minUsd > 0 && activeEntryUsd * (config.leverage || 1) >= minUsd * 0.999;
              return (
                <button
                  key={`m-${row.symbol}`}
                  type="button"
                  onClick={() => onSelectSymbol(row.symbol)}
                  className={`block w-full px-3.5 py-2.5 text-left transition-colors active:bg-[#1A283D] ${
                    selected ? 'bg-[#142033]' : rowPos ? 'bg-[#101C28]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="w-5 shrink-0 font-mono text-[11px] text-slate-500">
                        {row.rank}
                      </span>
                      <span className="truncate text-[14px] font-extrabold text-white">
                        {row.baseAsset}
                      </span>
                      {rowPos && (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                            rowPos.side === 'SHORT'
                              ? 'bg-[#2A1219] text-[#FB7185]'
                              : 'bg-[#0D241C] text-[#34D399]'
                          }`}
                        >
                          {rowPos.side === 'SHORT' ? 'ШОРТ' : 'ЛОНГ'}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <Sparkline data={row.sparkline} positive={chgPos} />
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-[13px] font-bold text-white">{fmtPrice(row.price)}</div>
                        <div
                          className={`text-[11px] font-semibold ${
                            chgPos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                          }`}
                        >
                          {chgPos ? '+' : ''}
                          {row.priceChange24hPct.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-6 font-mono text-[10.5px] tabular-nums text-slate-400">
                    <div className="flex flex-wrap items-center gap-x-2.5">
                      <span>
                        1м <strong className="text-slate-200">{row.avg1mPct.toFixed(2)}%</strong>
                      </span>
                      <span>
                        макс{' '}
                        <strong className={row.max1mPct >= 2 ? 'text-[#FBBF24]' : 'text-slate-200'}>
                          {row.max1mPct.toFixed(2)}%
                        </strong>
                      </span>
                      <span>{fmtVol(row.volume24hUsd)}</span>
                      {minUsd > 0 && (
                        <span className={canOpen ? 'text-emerald-400/90' : 'text-amber-400'}>
                          мин ${minUsd.toFixed(2)}
                        </span>
                      )}
                    </div>
                    {rowPos ? (
                      <span
                        className={`font-bold ${
                          rowPos.unrealizedPnlUsd >= 0 ? 'text-[#34D399]' : 'text-[#FB7185]'
                        }`}
                      >
                        {rowPos.unrealizedPnlUsd >= 0 ? '+' : ''}${rowPos.unrealizedPnlUsd.toFixed(2)}
                      </span>
                    ) : row.lastSignal ? (
                      <span
                        className={
                          row.lastSignal.tradeSide === 'SHORT' ? 'text-[#FB7185]' : 'text-[#34D399]'
                        }
                      >
                        {row.lastSignal.tradeSide === 'SHORT' ? '↘' : '↗'}{' '}
                        {row.lastSignal.measuredPct.toFixed(2)}%
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[980px] text-left">
            <thead>
              <tr className="border-b border-[#161F2D] text-[11.5px] font-semibold text-slate-400">
                <th className="py-2.5 pl-5 pr-2">#</th>
                <th className="px-3 py-2.5">Монета</th>
                <th className="px-3 py-2.5 text-right">Цена</th>
                <th className="px-3 py-2.5 text-right">24ч %</th>
                <th className="px-3 py-2.5 text-right">Свечи ≥1.5%</th>
                <th className="px-3 py-2.5 text-right">Свечи ≥2%</th>
                <th className="px-3 py-2.5 text-right">Ср. 1м %</th>
                <th className="px-3 py-2.5 text-right">Макс. 1м</th>
                <th className="px-3 py-2.5 text-right">Объём 24ч</th>
                <th className="px-3 py-2.5 text-right">Сд./мин</th>
                <th className="px-3 py-2.5 text-right">Мин. вход</th>
                <th className="px-3 py-2.5 text-center">Тренд</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Последний сигнал</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151D2B] font-mono text-[12.5px] tabular-nums">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-5 py-10 text-center font-sans text-[13px] text-slate-400">
                    Сканируем свечи, объём и активность сделок Bybit для Топ-25 монет...
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const selected = row.symbol === chartSymbol;
                  const chgPos = row.priceChange24hPct >= 0;
                  const rowPos = status.openPositions.find(
                    (p) => p.exchange === config.exchange && p.symbol === row.symbol
                  );
                  return (
                    <tr
                      key={row.symbol}
                      onClick={() => onSelectSymbol(row.symbol)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-[#142033]' : rowPos ? 'bg-[#101C28] hover:bg-[#152434]' : 'hover:bg-[#121A26]'
                      }`}
                    >
                      <td className="py-3 pl-5 pr-2 text-slate-500">{row.rank}</td>
                      <td className="px-3 py-3 font-sans">
                        <span className="font-bold text-white">{row.baseAsset}</span>
                        <span className="ml-0.5 text-[11.5px] text-slate-500">/USDT</span>
                        {rowPos && (
                          <span
                            className={`ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-[10px] font-bold ${
                              rowPos.side === 'SHORT'
                                ? 'bg-[#2A1219] text-[#FB7185]'
                                : 'bg-[#0D241C] text-[#34D399]'
                            }`}
                          >
                            {rowPos.side === 'SHORT' ? 'ШОРТ' : 'ЛОНГ'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-white">
                        {fmtPrice(row.price)}
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-semibold ${
                          chgPos ? 'text-[#10B981]' : 'text-[#F43F5E]'
                        }`}
                      >
                        {chgPos ? '+' : ''}
                        {row.priceChange24hPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span
                          className={`font-bold ${
                            row.candles15Count >= 10
                              ? 'text-[#F59E0B]'
                              : row.candles15Count >= 3
                              ? 'text-[#FBBF24]'
                              : 'text-slate-300'
                          }`}
                        >
                          {row.candles15Count}
                        </span>
                        <span className="ml-1 text-[11px] text-slate-500">/60м</span>
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-bold ${
                          row.candles20Count > 0 ? 'text-[#F43F5E]' : 'text-slate-500'
                        }`}
                      >
                        {row.candles20Count}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-200">
                        {row.avg1mPct.toFixed(2)}%
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-semibold ${
                          row.max1mPct >= 2.0 ? 'text-[#FBBF24]' : 'text-slate-300'
                        }`}
                      >
                        {row.max1mPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-3 text-right text-slate-200">
                        {fmtVol(row.volume24hUsd)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        {(() => {
                          const tpm = row.tradesPerMin ?? 0;
                          const spreadStr =
                            row.spreadPct !== undefined && row.spreadPct > 0
                              ? ` · спред ${row.spreadPct.toFixed(3)}%`
                              : '';
                          const scoreStr =
                            row.activityScore !== undefined && row.activityScore > 0
                              ? ` · рейтинг ${row.activityScore}`
                              : '';
                          if (tpm <= 0) {
                            return (
                              <span
                                title={`Обновляем поток сделок${spreadStr}${scoreStr}`}
                                className="text-slate-500"
                              >
                                —
                              </span>
                            );
                          }
                          const cls =
                            tpm >= 150
                              ? 'text-[#34D399]'
                              : tpm >= 50
                              ? 'text-sky-400'
                              : 'text-slate-300';
                          return (
                            <span
                              title={`Живая активность: ${tpm} сделок в минуту${spreadStr}${scoreStr}`}
                              className={`font-semibold ${cls}`}
                            >
                              {tpm.toLocaleString('ru-RU')}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-3 text-right">
                        {(() => {
                          const minUsd = row.minOrderUsd ?? 0;
                          if (!minUsd || minUsd <= 0) {
                            return <span className="text-slate-500">—</span>;
                          }
                          const activeEntryUsd =
                            config.ultraScalpEnabled && config.ultraScalpMarginUsdt > 0
                              ? config.ultraScalpMarginUsdt
                              : config.marginUsdt;
                          const canOpen = activeEntryUsd * (config.leverage || 1) >= minUsd * 0.999;
                          return (
                            <span
                              title={
                                canOpen
                                  ? `Реальный минимум с учётом шага лота Bybit: $${minUsd.toFixed(2)} (ваш вход $${activeEntryUsd.toFixed(2)} подходит)`
                                  : `Не хватает для входа: нужен минимум $${minUsd.toFixed(2)} (у вас $${activeEntryUsd.toFixed(2)})`
                              }
                              className={`font-semibold ${
                                canOpen ? 'text-emerald-400/90' : 'text-amber-400'
                              }`}
                            >
                              ${minUsd.toFixed(2)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <Sparkline data={row.sparkline} positive={chgPos} />
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-sans text-[12px]">
                        {rowPos ? (
                          <span
                            className={`font-semibold ${
                              rowPos.unrealizedPnlUsd >= 0 ? 'text-[#34D399]' : 'text-[#FB7185]'
                            }`}
                          >
                            В сделке ·{' '}
                            <span className="font-mono tabular-nums">
                              {rowPos.unrealizedPnlUsd >= 0 ? '+' : ''}${rowPos.unrealizedPnlUsd.toFixed(2)}
                            </span>
                          </span>
                        ) : row.lastSignal ? (
                          <span
                            className={`font-semibold ${
                              row.lastSignal.tradeSide === 'SHORT'
                                ? 'text-[#FB7185]'
                                : 'text-[#34D399]'
                            }`}
                          >
                            {row.lastSignal.tradeSide === 'SHORT' ? '↘ Шорт' : '↗ Лонг'} ·{' '}
                            <span className="font-mono tabular-nums">
                              {row.lastSignal.measuredPct.toFixed(2)}%
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-500">Нет пробоя</span>
                        )}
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
