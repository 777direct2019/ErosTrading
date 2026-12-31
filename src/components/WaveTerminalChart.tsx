import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RotateCcw, Ruler, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  BotConfig,
  Candle,
  ClosedTrade,
  CloseReason,
  KlineInterval,
  OpenPosition,
  PendingBreakoutView,
  WavePreset,
} from '../types/market';
import {
  analyzeWavesAndLevels,
  clampTpBeforeLevel,
  computeDcaPlan,
  resolveTradeSide,
  WAVE_PRESETS,
  type WaveLevel,
} from '../utils/waves';

const CLOSE_REASON_SHORT: Record<CloseReason, string> = {
  take_profit: 'Тейк-профит',
  trailing_tp: 'Трейлинг TP',
  partial_tp: 'Часть TP',
  stop_loss: 'Стоп-лосс',
  manual: 'Вручную',
  timeout: 'Таймаут',
  external: 'С биржи',
};

interface WaveTerminalChartProps {
  symbol: string;
  livePrice?: number;
  config: BotConfig;
  onUpdateConfig: (patch: Partial<BotConfig>) => void;
  activePosition?: OpenPosition;
  pendingBreakout?: PendingBreakoutView;
  tradeHistory?: ClosedTrade[];
  compactPreview?: boolean;
  height?: number;
  defaultTf?: KlineInterval;
}

const TF_OPTIONS: Array<{ id: KlineInterval; label: string }> = [
  { id: '1m', label: '1м' },
  { id: '3m', label: '3м' },
  { id: '5m', label: '5м' },
  { id: '15m', label: '15м' },
  { id: '1h', label: '1ч' },
  { id: '4h', label: '4ч' },
  { id: '1d', label: '1Д' },
];

const PRESET_ORDER: WavePreset[] = ['large', 'normal', 'frequent'];

function fmtPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '0.00';
  if (p >= 1000) return p.toFixed(2);
  if (p >= 100) return p.toFixed(3);
  if (p >= 10) return p.toFixed(4);
  if (p >= 0.1) return p.toFixed(5);
  return p.toFixed(6);
}

function fmtTime(ms: number, tf: KlineInterval): string {
  const d = new Date(ms);
  if (tf === '1d') {
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getTfDurationMs(tf: KlineInterval): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '3m':
      return 180_000;
    case '5m':
      return 300_000;
    case '15m':
      return 900_000;
    case '30m':
      return 1_800_000;
    case '1h':
      return 3_600_000;
    case '4h':
      return 14_400_000;
    case '1d':
      return 86_400_000;
    default:
      return 60_000;
  }
}

function fmtCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function WaveTerminalChart({
  symbol,
  livePrice,
  config,
  onUpdateConfig,
  activePosition,
  pendingBreakout,
  tradeHistory = [],
  compactPreview = false,
  height = 460,
  defaultTf = '1m',
}: WaveTerminalChartProps) {
  const [tf, setTf] = useState<KlineInterval>(config.waveTimeframe || defaultTf);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    if (config.waveTimeframe && config.waveTimeframe !== tf) {
      setTf(config.waveTimeframe);
    }
  }, [config.waveTimeframe]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // View state (zoom + horizontal pan offset in bars)
  const [visibleBars, setVisibleBars] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 52 : 110
  );
  const [panOffset, setPanOffset] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [manualRulerActive, setManualRulerActive] = useState(false);
  const [rulerStart, setRulerStart] = useState<{ globalIdx: number; price: number } | null>(null);
  const [rulerEnd, setRulerEnd] = useState<{ globalIdx: number; price: number } | null>(null);
  const [rulerLocked, setRulerLocked] = useState(false);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);

  // Container sizing
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(() =>
    typeof window !== 'undefined' ? Math.max(280, Math.min(980, window.innerWidth - 24)) : 980
  );
  const dragRef = useRef<{ startX: number; startPan: number } | null>(null);
  const rulerDragRef = useRef<{ startX: number; startY: number } | null>(null);

  const cleanSymbol = useMemo(
    () => (symbol || 'BTCUSDT').trim().toUpperCase().replace(/\/?USDT$/, '').replace(/[^A-Z0-9]/g, ''),
    [symbol]
  );
  const pair = `${cleanSymbol}USDT`;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const nextW = Math.floor(el.getBoundingClientRect().width);
      if (nextW > 120) setWidth(nextW);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset candles and pan when symbol or timeframe changes so stale data never flashes
  useEffect(() => {
    setCandles([]);
    setLoadError(null);
    setPanOffset(0);
    setHoverIdx(null);
    setRulerStart(null);
    setRulerEnd(null);
    setRulerLocked(false);
    rulerDragRef.current = null;
    setSelectedSignalId(null);
    setSelectedTradeId(null);
  }, [pair, tf]);

  useEffect(() => {
    if (!manualRulerActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (rulerStart || rulerEnd) {
          setRulerStart(null);
          setRulerEnd(null);
          setRulerLocked(false);
          rulerDragRef.current = null;
        } else {
          setManualRulerActive(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [manualRulerActive, rulerStart, rulerEnd]);

  const fetchChartCandles = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const res = await fetch(
        `/api/klines?exchange=${config.exchange}&market=${config.market}&symbol=${encodeURIComponent(cleanSymbol)}&interval=${tf}&limit=280`,
        { cache: 'no-store' }
      );
      if (seq !== fetchSeqRef.current) return;
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
        setLoadError(errPayload?.error || `Ошибка загрузки свечей (${res.status})`);
        return;
      }
      const data = (await res.json()) as { candles?: Candle[] };
      if (seq !== fetchSeqRef.current) return;
      if (Array.isArray(data?.candles) && data.candles.length > 0) {
        setCandles(data.candles);
        setLoadError(null);
      } else {
        setLoadError(`Нет свечей по ${cleanSymbol}/USDT на Bybit`);
      }
    } catch {
      if (seq === fetchSeqRef.current) {
        setLoadError('Не удалось загрузить график Bybit');
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [config.exchange, config.market, cleanSymbol, tf]);

  useEffect(() => {
    setLoading(true);
    void fetchChartCandles();
    const id = setInterval(() => void fetchChartCandles(), 2000);
    return () => {
      fetchSeqRef.current += 1;
      clearInterval(id);
    };
  }, [fetchChartCandles]);

  // Patch live ticker price onto the active candle so price edge is real-time
  const liveCandles = useMemo(() => {
    if (!candles.length) return [];
    if (!livePrice || !Number.isFinite(livePrice) || livePrice <= 0) return candles;
    const copy = [...candles];
    const last = copy[copy.length - 1];
    copy[copy.length - 1] = {
      ...last,
      high: Math.max(last.high, livePrice),
      low: Math.min(last.low, livePrice),
      close: livePrice,
    };
    return copy;
  }, [candles, livePrice]);

  const analysis = useMemo(() => {
    return analyzeWavesAndLevels(liveCandles, {
      preset: config.wavePreset,
      customWaveMinPct: config.customWaveMinPct,
      entryOffsetPct: config.entryOffsetPct,
      takeProfitPct: config.takeProfitPct,
      stopLossPct: config.stopLossPct,
      rulerMode: config.rulerMode,
      tradeDirection: config.tradeDirection,
      includeFormingCandle: config.enterIntrabar,
    });
  }, [
    liveCandles,
    config.wavePreset,
    config.customWaveMinPct,
    config.entryOffsetPct,
    config.takeProfitPct,
    config.stopLossPct,
    config.rulerMode,
    config.tradeDirection,
    config.enterIntrabar,
  ]);

  const totalBars = liveCandles.length;
  const maxPan = Math.max(0, totalBars - 20);
  const clampedPan = Math.min(maxPan, Math.max(0, panOffset));
  const clampedVisible = Math.min(Math.max(30, visibleBars), Math.max(30, totalBars));

  const endIdx = Math.max(clampedVisible, totalBars - clampedPan);
  const startIdx = Math.max(0, endIdx - clampedVisible);
  const slice = liveCandles.slice(startIdx, endIdx);

  const displayBar =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < slice.length
      ? slice[hoverIdx]
      : liveCandles[liveCandles.length - 1] ?? null;

  const lastPrice =
    livePrice && livePrice > 0
      ? livePrice
      : liveCandles[liveCandles.length - 1]?.close ?? 0;

  // Layout metrics (compact height & crisper candles on phones)
  const isNarrow = width < 560;
  const effHeight = isNarrow ? Math.min(height, 320) : height;
  const rightAxisW = isNarrow ? 58 : 68;
  const bottomAxisH = 26;
  const topPad = 12;
  const plotW = Math.max(180, width - rightAxisW);
  const plotH = Math.max(180, effHeight - bottomAxisH - topPad);
  const futureRatio =
    clampedPan === 0
      ? isNarrow
        ? activePosition
          ? 0.22
          : 0.18
        : activePosition
          ? 0.31
          : 0.28
      : 0.08;
  const candlesW = plotW * (1 - futureRatio);
  const barStep = slice.length > 0 ? candlesW / slice.length : 8;
  const candleW = Math.max(2, Math.min(11, barStep * 0.62));
  const lastCandleX = slice.length > 0 ? (slice.length - 0.5) * barStep : candlesW;

  // Locked active trade overlay plan (replaces floating preview plans while a position is open on this coin)
  const lockedPlan = useMemo(() => {
    if (!activePosition) return null;
    const initialEntry = activePosition.entries[0]?.price ?? activePosition.entryPrice;
    const initialMargin = activePosition.entries[0]?.marginUsdt ?? activePosition.marginUsdt;
    const avgEntry = activePosition.entryPrice;
    const tpCalc = clampTpBeforeLevel({
      tradeSide: activePosition.side,
      direction: activePosition.tradeDirection ?? config.tradeDirection,
      levelPrice: activePosition.levelPrice,
      entryPrice: avgEntry,
      takeProfitPct: activePosition.takeProfitPct,
    });
    const slPrice =
      activePosition.stopLossPct > 0
        ? activePosition.side === 'LONG'
          ? avgEntry * (1 - activePosition.stopLossPct / 100)
          : avgEntry * (1 + activePosition.stopLossPct / 100)
        : undefined;
    const filledDcas = activePosition.entries.slice(1).map((e, idx) => ({
      step: idx + 1,
      time: e.time,
      price: e.price,
      marginUsdt: e.marginUsdt,
    }));
    const pendingDcas: Array<{ step: number; triggerPrice: number; marginUsdt: number }> = [];
    if (
      activePosition.dcaEnabled &&
      activePosition.dcaStepPct > 0 &&
      activePosition.dcaCount < activePosition.dcaMaxOrders
    ) {
      let prevTrigger = activePosition.lastEntryPrice;
      const schedule = activePosition.dcaSchedule ?? [];
      for (let k = activePosition.dcaCount; k < activePosition.dcaMaxOrders; k++) {
        const triggerPrice =
          k === activePosition.dcaCount &&
          activePosition.nextDcaPrice &&
          activePosition.nextDcaPrice > 0
            ? activePosition.nextDcaPrice
            : activePosition.side === 'LONG'
            ? prevTrigger * (1 - activePosition.dcaStepPct / 100)
            : prevTrigger * (1 + activePosition.dcaStepPct / 100);
        const marginUsdt = schedule[k] ?? activePosition.dcaOrderUsdt;
        pendingDcas.push({
          step: k + 1,
          triggerPrice,
          marginUsdt,
        });
        prevTrigger = triggerPrice;
      }
    }
    return {
      pos: activePosition,
      isShort: activePosition.side === 'SHORT',
      initialEntry,
      initialMargin,
      avgEntry,
      tpPrice: tpCalc.tpPrice,
      effectiveTpPct: tpCalc.effectiveTpPct,
      cappedByLevel: tpCalc.cappedByLevel,
      slPrice,
      filledDcas,
      pendingDcas,
    };
  }, [activePosition, config.tradeDirection]);

  // Future entry plans for autoruler (disabled while a position is open OR while Ultra-Scalp mode is active)
  const futurePlans = useMemo(() => {
    if (lockedPlan || config.ultraScalpEnabled || !config.showAutoRuler || lastPrice <= 0) return [];
    const candidates: WaveLevel[] = [];
    if (analysis.nearestHigh) candidates.push(analysis.nearestHigh);
    if (analysis.nearestLow) candidates.push(analysis.nearestLow);
    return candidates.map((lv) => {
      const tradeSide = resolveTradeSide(lv.side, config.tradeDirection);
      const entryPrice =
        lv.side === 'HIGH'
          ? lv.price * (1 + config.entryOffsetPct / 100)
          : lv.price * (1 - config.entryOffsetPct / 100);
      const tpCalc = clampTpBeforeLevel({
        tradeSide,
        direction: config.tradeDirection,
        levelPrice: lv.price,
        entryPrice,
        takeProfitPct: config.takeProfitPct,
      });
      const tpPrice = tpCalc.tpPrice;
      const dcaPlan = computeDcaPlan({
        side: tradeSide,
        entryPrice,
        baseMarginUsdt: config.marginUsdt,
        leverage: config.leverage,
        takeProfitPct: config.takeProfitPct,
        levelPrice: lv.price,
        direction: config.tradeDirection,
        dcaEnabled: config.dcaEnabled,
        dcaMode: config.dcaMode,
        dcaStepPct: config.dcaStepPct,
        dcaCount: config.dcaCount,
        dcaMultiplier: config.dcaMultiplier,
        dcaManualAmounts: config.dcaManualAmounts,
      });
      return {
        level: lv,
        tradeSide,
        entryPrice,
        tpPrice,
        effectiveTpPct: tpCalc.effectiveTpPct,
        cappedByLevel: tpCalc.cappedByLevel,
        dcaSteps: dcaPlan.steps,
      };
    });
  }, [
    config.showAutoRuler,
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
    analysis.nearestHigh,
    analysis.nearestLow,
    lastPrice,
    lockedPlan,
    config.ultraScalpEnabled,
  ]);

  // Compute Y scale across visible candles (+ near active levels)
  const { minP, maxP, maxVol } = useMemo(() => {
    if (!slice.length) return { minP: 0, maxP: 1, maxVol: 1 };
    let lo = Infinity;
    let hi = -Infinity;
    let mv = 0;
    for (const c of slice) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
      if (c.volume > mv) mv = c.volume;
    }
    const span = Math.max(hi - lo, hi * 0.004);
    // Gently pull nearest autoruler lines into frame without blowing up the chart scale
    for (const fp of futurePlans) {
      const cap = span * 0.45;
      if (fp.entryPrice >= lo - cap && fp.entryPrice <= hi + cap) {
        lo = Math.min(lo, fp.entryPrice);
        hi = Math.max(hi, fp.entryPrice);
      }
      if (fp.tpPrice >= lo - cap && fp.tpPrice <= hi + cap) {
        lo = Math.min(lo, fp.tpPrice);
        hi = Math.max(hi, fp.tpPrice);
      }
      const s1 = fp.dcaSteps[0];
      if (s1 && s1.triggerPrice >= lo - cap && s1.triggerPrice <= hi + cap) {
        lo = Math.min(lo, s1.triggerPrice);
        hi = Math.max(hi, s1.triggerPrice);
      }
    }
    // Keep the locked active trade levels cleanly in view with comfortable breathing room
    if (lockedPlan) {
      const cap = span * 0.95;
      const trailTargets: Array<number | undefined> = [];
      if (lockedPlan.pos.trailingTpEnabled) {
        const actPct =
          lockedPlan.pos.trailingActivationPct && lockedPlan.pos.trailingActivationPct > 0
            ? lockedPlan.pos.trailingActivationPct
            : lockedPlan.effectiveTpPct;
        if (actPct > 0) {
          trailTargets.push(
            lockedPlan.isShort
              ? lockedPlan.avgEntry * (1 - actPct / 100)
              : lockedPlan.avgEntry * (1 + actPct / 100)
          );
        }
        if (lockedPlan.pos.trailingActive && lockedPlan.pos.trailingStopPrice) {
          trailTargets.push(lockedPlan.pos.trailingStopPrice);
        }
        if (lockedPlan.pos.peakMovePct > 0) {
          trailTargets.push(
            lockedPlan.isShort
              ? lockedPlan.avgEntry * (1 - lockedPlan.pos.peakMovePct / 100)
              : lockedPlan.avgEntry * (1 + lockedPlan.pos.peakMovePct / 100)
          );
        }
      }
      const targets = [
        lockedPlan.initialEntry,
        lockedPlan.avgEntry,
        lockedPlan.tpPrice,
        lockedPlan.pos.levelPrice,
        lockedPlan.slPrice,
        lockedPlan.pendingDcas[0]?.triggerPrice,
        lockedPlan.pendingDcas[1]?.triggerPrice,
        ...trailTargets,
      ];
      for (const t of targets) {
        if (t !== undefined && t > 0 && t >= lo - cap && t <= hi + cap) {
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
      }
    }
    if (pendingBreakout && !lockedPlan) {
      const cap = span * 0.95;
      const isShortPb = pendingBreakout.tradeSide === 'SHORT';
      const entryTrig = isShortPb
        ? pendingBreakout.bestPrice * (1 - pendingBreakout.targetPullbackPct / 100)
        : pendingBreakout.bestPrice * (1 + pendingBreakout.targetPullbackPct / 100);
      const targets = [
        pendingBreakout.refPrice,
        pendingBreakout.bestPrice,
        entryTrig,
      ];
      for (const t of targets) {
        if (t !== undefined && t > 0 && t >= lo - cap && t <= hi + cap) {
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
      }
    }
    if (!lockedPlan && !pendingBreakout && config.ultraScalpEnabled && slice.length >= 2) {
      const prevCandles = slice.slice(Math.max(0, slice.length - 4), Math.max(0, slice.length - 1));
      const prevH = prevCandles.length ? Math.max(...prevCandles.map((c) => c.high)) : 0;
      const prevL = prevCandles.length ? Math.min(...prevCandles.map((c) => c.low)) : 0;
      const trig = config.ultraScalpTriggerPct;
      const upP = prevH > 0 ? prevH * (1 + trig / 100) : 0;
      const dnP = prevL > 0 ? prevL * (1 - trig / 100) : 0;
      const cap = span * 1.25;
      for (const t of [upP, dnP]) {
        if (t > 0 && t >= lo - cap && t <= hi + cap) {
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
      }
    }
    const pad = Math.max(hi - lo, hi * 0.004) * (lockedPlan || pendingBreakout ? 0.14 : 0.1);
    return { minP: lo - pad, maxP: hi + pad, maxVol: Math.max(1, mv) };
  }, [slice, futurePlans, lockedPlan, pendingBreakout, config.ultraScalpEnabled, config.ultraScalpTriggerPct]);

  const yOf = useCallback(
    (price: number) => {
      if (maxP <= minP) return topPad + plotH / 2;
      return topPad + ((maxP - price) / (maxP - minP)) * plotH;
    },
    [maxP, minP, plotH, topPad]
  );

  const priceOfY = useCallback(
    (y: number) => {
      const clampedY = Math.max(topPad, Math.min(topPad + plotH, y));
      const ratio = (clampedY - topPad) / plotH;
      return maxP - ratio * (maxP - minP);
    },
    [maxP, minP, plotH, topPad]
  );

  const xOfGlobalIdx = useCallback(
    (globalIdx: number) => (globalIdx - startIdx + 0.5) * barStep,
    [startIdx, barStep]
  );

  // Pin entry/DCA markers onto the exact candle matching their execution timestamp
  const xOfTimestamp = useCallback(
    (tsMs: number) => {
      if (!slice.length) return 4;
      if (tsMs < slice[0].time) return 4;
      let matchIdx = 0;
      for (let i = 0; i < slice.length; i++) {
        if (slice[i].time <= tsMs) matchIdx = i;
        else break;
      }
      return Math.min(lastCandleX, (matchIdx + 0.5) * barStep);
    },
    [slice, lastCandleX, barStep]
  );

  // Horizontal grid ticks (6 steps)
  const priceTicks = useMemo(() => {
    const out: number[] = [];
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      out.push(maxP - ((maxP - minP) * i) / steps);
    }
    return out;
  }, [maxP, minP]);

  // Time ticks (~7 steps)
  const timeTicks = useMemo(() => {
    if (slice.length < 4) return [];
    const count = Math.min(8, Math.max(4, Math.floor(candlesW / 110)));
    const step = Math.max(1, Math.floor(slice.length / count));
    const out: Array<{ x: number; label: string }> = [];
    for (let i = 0; i < slice.length; i += step) {
      out.push({ x: (i + 0.5) * barStep, label: fmtTime(slice[i].time, tf) });
    }
    return out;
  }, [slice, candlesW, barStep, tf]);

  // Wave polyline points in visible range (strictly monotonic, zero duplicate indices)
  const visibleWaves = useMemo(() => {
    if (!config.showWaves || analysis.waves.length < 2) return [];
    const filtered = analysis.waves.filter(
      (w) => w.index >= startIdx - 12 && w.index <= endIdx + 1
    );
    const clean: typeof filtered = [];
    for (const w of filtered) {
      const prev = clean[clean.length - 1];
      if (prev && w.index <= prev.index) continue;
      clean.push(w);
    }
    return clean;
  }, [config.showWaves, analysis.waves, startIdx, endIdx]);

  // Pre-compute non-overlapping right-side autoruler DCA/TP labels
  const autorulerLabels = useMemo(() => {
    if (!config.showAutoRuler || !futurePlans.length) return [];
    type LabelItem = {
      id: string;
      kind: 'tp' | 'dca';
      y: number;
      text: string;
      priority: number;
    };
    const items: LabelItem[] = [];
    for (const fp of futurePlans) {
      const yTp = yOf(fp.tpPrice);
      if (yTp >= topPad + 10 && yTp <= topPad + plotH - 10) {
        items.push({
          id: `tp-lbl-${fp.level.id}`,
          kind: 'tp',
          y: yTp,
          text: `TP +${fp.effectiveTpPct.toFixed(1)}%${fp.cappedByLevel ? ' (до ур.)' : ''} · ${fmtPrice(fp.tpPrice)}`,
          priority: 1,
        });
      }
      for (const step of fp.dcaSteps) {
        const ys = yOf(step.triggerPrice);
        if (ys >= topPad + 10 && ys <= topPad + plotH - 10) {
          items.push({
            id: `dca-lbl-${fp.level.id}-${step.step}`,
            kind: 'dca',
            y: ys,
            text: `Уср.${step.step} $${step.marginUsdt}`,
            priority: 2 + step.step,
          });
        }
      }
    }
    // Keep highest-priority labels first and suppress any label colliding within 15px
    items.sort((a, b) => a.priority - b.priority || a.y - b.y);
    const kept: LabelItem[] = [];
    for (const it of items) {
      if (kept.some((k) => Math.abs(k.y - it.y) < 15)) continue;
      kept.push(it);
    }
    return kept;
  }, [config.showAutoRuler, config.takeProfitPct, futurePlans, yOf, topPad, plotH]);

  // Mouse handlers (zero-jump fixed OHLC header, smooth pan & zoom)
  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    setVisibleBars((prev) => {
      const next = e.deltaY > 0 ? prev + 12 : prev - 12;
      return Math.min(180, Math.max(30, next));
    });
  };

  // Helper mapping mouse X across the entire plot (including future zone) to a stable global bar index
  const globalIdxOfX = useCallback(
    (x: number) => {
      const clampedX = Math.max(0, Math.min(plotW, x));
      const localBar = Math.round(clampedX / Math.max(1, barStep) - 0.5);
      const maxLocal = Math.max(slice.length, Math.floor(plotW / Math.max(1, barStep)));
      return startIdx + Math.max(0, Math.min(maxLocal, localBar));
    },
    [plotW, barStep, slice.length, startIdx]
  );

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (manualRulerActive) {
      if (x < 0 || x > plotW || y < topPad || y > topPad + plotH) return;
      const pt = { globalIdx: globalIdxOfX(x), price: priceOfY(y) };
      if (!rulerStart || rulerLocked) {
        setRulerStart(pt);
        setRulerEnd(null);
        setRulerLocked(false);
        rulerDragRef.current = { startX: x, startY: y };
      } else {
        setRulerEnd(pt);
        setRulerLocked(true);
        rulerDragRef.current = null;
      }
      return;
    }
    dragRef.current = { startX: e.clientX, startPan: clampedPan };
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (dragRef.current) {
      const dx = e.clientX - dragRef.current.startX;
      const barsMoved = Math.round(dx / Math.max(3, barStep));
      setPanOffset(Math.min(maxPan, Math.max(0, dragRef.current.startPan + barsMoved)));
      return;
    }

    if (x >= 0 && x <= candlesW && y >= topPad && y <= topPad + plotH && slice.length > 0) {
      const idx = Math.max(0, Math.min(slice.length - 1, Math.floor(x / barStep)));
      setHoverIdx(idx);
    } else if (x > candlesW || x < 0 || y < topPad || y > topPad + plotH) {
      setHoverIdx(null);
    }

    if (
      manualRulerActive &&
      rulerStart &&
      !rulerLocked &&
      x >= 0 &&
      x <= plotW &&
      y >= topPad &&
      y <= topPad + plotH
    ) {
      setRulerEnd({ globalIdx: globalIdxOfX(x), price: priceOfY(y) });
    }
  };

  const handleMouseUp = (e: React.MouseEvent<SVGSVGElement>) => {
    dragRef.current = null;
    if (manualRulerActive && rulerStart && !rulerLocked && rulerDragRef.current) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dist = Math.hypot(x - rulerDragRef.current.startX, y - rulerDragRef.current.startY);
      rulerDragRef.current = null;
      if (dist > 8) {
        setRulerEnd({ globalIdx: globalIdxOfX(x), price: priceOfY(y) });
        setRulerLocked(true);
      }
    }
  };

  // Range & body calculation for fixed single-line OHLC header
  const barRangePct =
    displayBar && displayBar.low > 0
      ? ((displayBar.high - displayBar.low) / displayBar.low) * 100
      : 0;
  const barBodyPct =
    displayBar && displayBar.open > 0
      ? ((displayBar.close - displayBar.open) / displayBar.open) * 100
      : 0;

  // Floating cards positioning (prevent overlap; hidden when a position is locked on chart)
  const cardPositions = useMemo(() => {
    if (lockedPlan || !config.showFutureCards || !futurePlans.length) return [];
    const cardH = 104;
    const cardW = 166;
    const x = Math.max(lastCandleX + 20, width - rightAxisW - cardW - 8);
    const items = futurePlans
      .map((fp) => ({
        fp,
        targetY: Math.max(topPad + 6, Math.min(topPad + plotH - cardH - 6, yOf(fp.entryPrice) - cardH / 2)),
      }))
      .sort((a, b) => a.targetY - b.targetY);

    for (let i = 1; i < items.length; i++) {
      const minNextY = items[i - 1].targetY + cardH + 10;
      if (items[i].targetY < minNextY) {
        items[i].targetY = Math.min(topPad + plotH - cardH - 4, minNextY);
      }
    }
    return items.map((it) => ({ ...it, x, cardW, cardH }));
  }, [lockedPlan, config.showFutureCards, futurePlans, width, rightAxisW, lastCandleX, topPad, plotH, yOf]);

  // Vertically relaxed, non-overlapping right-side labels for ALL locked trade lines
  const lockedRightLabels = useMemo(() => {
    if (!lockedPlan) return [];
    type Item = {
      id: string;
      kind: 'level' | 'entry' | 'avg' | 'tp' | 'peak' | 'sl' | 'dca';
      rawY: number;
      labelY: number;
      text: string;
      width: number;
      color: string;
      bg: string;
      border: string;
    };
    const items: Item[] = [];
    const pushItem = (
      item: Omit<Item, 'rawY' | 'labelY' | 'width'>,
      price: number
    ) => {
      const rawY = yOf(price);
      if (rawY < topPad + 2 || rawY > topPad + plotH - 2) return;
      const estimatedW = Math.min(210, Math.max(96, Math.round(item.text.length * 6.05 + 18)));
      items.push({ ...item, rawY, labelY: rawY, width: estimatedW });
    };

    if (lockedPlan.pos.levelPrice !== undefined && lockedPlan.pos.levelPrice > 0) {
      pushItem(
        {
          id: 'lk-level-lbl',
          kind: 'level',
          text: `Уровень · ${fmtPrice(lockedPlan.pos.levelPrice)}`,
          color: '#FDA4AF',
          bg: '#231016',
          border: 'rgba(244, 63, 94, 0.55)',
        },
        lockedPlan.pos.levelPrice
      );
    }

    pushItem(
      {
        id: 'lk-entry-lbl',
        kind: 'entry',
        text: `${lockedPlan.isShort ? 'Шорт' : 'Лонг'} $${lockedPlan.initialMargin.toFixed(0)} · ${fmtPrice(lockedPlan.initialEntry)}`,
        color: lockedPlan.isShort ? '#FB7185' : '#6EE7B7',
        bg: lockedPlan.isShort ? '#2A1219' : '#0D241C',
        border: lockedPlan.isShort ? 'rgba(244, 63, 94, 0.65)' : 'rgba(16, 185, 129, 0.55)',
      },
      lockedPlan.initialEntry
    );

    if (lockedPlan.filledDcas.length > 0) {
      pushItem(
        {
          id: 'lk-avg-lbl',
          kind: 'avg',
          text: `Ср. вход · ${fmtPrice(lockedPlan.avgEntry)}`,
          color: '#7DD3FC',
          bg: '#0B1D2E',
          border: 'rgba(56, 189, 248, 0.65)',
        },
        lockedPlan.avgEntry
      );
    }

    const isTrailPos = Boolean(lockedPlan.pos.trailingTpEnabled);
    const trailActPct =
      lockedPlan.pos.trailingActivationPct && lockedPlan.pos.trailingActivationPct > 0
        ? lockedPlan.pos.trailingActivationPct
        : lockedPlan.effectiveTpPct;
    const trailActPrice = lockedPlan.isShort
      ? lockedPlan.avgEntry * (1 - trailActPct / 100)
      : lockedPlan.avgEntry * (1 + trailActPct / 100);
    const trailStopPrice =
      isTrailPos && lockedPlan.pos.trailingActive && lockedPlan.pos.trailingStopPrice
        ? lockedPlan.pos.trailingStopPrice
        : null;
    const trailPeakMovePct = lockedPlan.pos.peakMovePct ?? 0;
    const trailPeakPrice =
      isTrailPos && lockedPlan.pos.trailingActive && trailPeakMovePct > 0
        ? lockedPlan.isShort
          ? lockedPlan.avgEntry * (1 - trailPeakMovePct / 100)
          : lockedPlan.avgEntry * (1 + trailPeakMovePct / 100)
        : null;
    const trailLockMovePct = trailStopPrice
      ? Math.max(0, trailPeakMovePct - lockedPlan.pos.trailingCallbackPct)
      : 0;
    if (trailPeakPrice !== null) {
      pushItem(
        {
          id: 'lk-peak-lbl',
          kind: 'peak',
          text: `Пик прибыли +${trailPeakMovePct.toFixed(2)}% · ${fmtPrice(trailPeakPrice)}`,
          color: '#FCD34D',
          bg: '#261B07',
          border: 'rgba(251, 191, 36, 0.8)',
        },
        trailPeakPrice
      );
    }
    const trailLabelPrice = trailStopPrice ?? (isTrailPos ? trailActPrice : lockedPlan.tpPrice);
    const trailLabelText = trailStopPrice
      ? `Трейл TP +${trailLockMovePct.toFixed(2)}% (откат ${lockedPlan.pos.trailingCallbackPct}%) · ${fmtPrice(trailStopPrice)}`
      : isTrailPos
      ? `Акт. трейла +${trailActPct.toFixed(1)}% (откат ${lockedPlan.pos.trailingCallbackPct}%) · ${fmtPrice(trailActPrice)}`
      : `TP +${lockedPlan.effectiveTpPct.toFixed(1)}%${lockedPlan.cappedByLevel ? ' (до ур.)' : ''} · ${fmtPrice(lockedPlan.tpPrice)}`;

    pushItem(
      {
        id: 'lk-tp-lbl',
        kind: 'tp',
        text: trailLabelText,
        color: trailStopPrice ? '#5EEAD4' : '#34D399',
        bg: trailStopPrice ? '#08201E' : '#0A1E17',
        border: trailStopPrice ? 'rgba(45, 212, 191, 0.85)' : 'rgba(16, 185, 129, 0.8)',
      },
      trailLabelPrice
    );

    if (lockedPlan.slPrice !== undefined) {
      pushItem(
        {
          id: 'lk-sl-lbl',
          kind: 'sl',
          text: `SL -${lockedPlan.pos.stopLossPct.toFixed(1)}% · ${fmtPrice(lockedPlan.slPrice)}`,
          color: '#FDA4AF',
          bg: '#231016',
          border: 'rgba(244, 63, 94, 0.7)',
        },
        lockedPlan.slPrice
      );
    }

    for (const d of lockedPlan.pendingDcas) {
      pushItem(
        {
          id: `lk-dca-lbl-${d.step}`,
          kind: 'dca',
          text: `Уср.${d.step} $${d.marginUsdt} · ${fmtPrice(d.triggerPrice)}`,
          color: '#FCD34D',
          bg: '#241B09',
          border: 'rgba(245, 158, 11, 0.6)',
        },
        d.triggerPrice
      );
    }

    // Two-pass vertical collision relaxation so no label ever overlaps or gets dropped
    const minGap = 20;
    const minY = topPad + 11;
    const maxY = topPad + plotH - 11;
    items.sort((a, b) => a.rawY - b.rawY);
    for (let i = 0; i < items.length; i++) {
      items[i].labelY = Math.max(minY, Math.min(maxY, items[i].rawY));
      if (i > 0 && items[i].labelY < items[i - 1].labelY + minGap) {
        items[i].labelY = items[i - 1].labelY + minGap;
      }
    }
    if (items.length > 0 && items[items.length - 1].labelY > maxY) {
      items[items.length - 1].labelY = maxY;
      for (let i = items.length - 2; i >= 0; i--) {
        if (items[i].labelY > items[i + 1].labelY - minGap) {
          items[i].labelY = items[i + 1].labelY - minGap;
        }
      }
      if (items[0].labelY < minY) {
        items[0].labelY = minY;
        for (let i = 1; i < items.length; i++) {
          if (items[i].labelY < items[i - 1].labelY + minGap) {
            items[i].labelY = Math.min(maxY, items[i - 1].labelY + minGap);
          }
        }
      }
    }
    return items;
  }, [lockedPlan, yOf, topPad, plotH]);

  const activeToggles = [
    { key: 'showLevels' as const, label: 'Уровни', on: config.showLevels },
    { key: 'showWaves' as const, label: 'Волны', on: config.showWaves },
    { key: 'showBrokenLevels' as const, label: 'Пробитые', on: config.showBrokenLevels },
    { key: 'memoryEnabled' as const, label: 'Память', on: config.memoryEnabled },
    { key: 'showAutoRuler' as const, label: 'Автолинейка', on: config.showAutoRuler },
  ];

  const barY = lastPrice > 0 ? Math.max(topPad, Math.min(topPad + plotH, yOf(lastPrice))) : 0;
  const tfDurationMs = getTfDurationMs(tf);
  const lastCandleStartMs =
    liveCandles.length > 0
      ? liveCandles[liveCandles.length - 1].time
      : Math.floor(nowMs / tfDurationMs) * tfDurationMs;
  const activeBucketEndMs =
    nowMs >= lastCandleStartMs + tfDurationMs
      ? (Math.floor(nowMs / tfDurationMs) + 1) * tfDurationMs
      : lastCandleStartMs + tfDurationMs;
  const countdownText = fmtCountdown(activeBucketEndMs - nowMs);
  const isBullLast =
    liveCandles.length > 0
      ? liveCandles[liveCandles.length - 1].close >= liveCandles[liveCandles.length - 1].open
      : true;

  return (
    <div className="overflow-hidden rounded-xl border border-[#1C2635] bg-[#0E141D]">
      {/* Main Chart Header (hidden inside Strategy compact preview) */}
      {!compactPreview && (
        <div className="flex flex-col gap-2 border-b border-[#1C2635] px-3 py-2 sm:px-4 sm:py-2.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            {/* Pair + Live price */}
            <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
              <span className="text-[14.5px] font-extrabold text-white sm:text-[15px]">
                {cleanSymbol}
                <span className="text-[12px] font-medium text-slate-500 sm:text-[13px]">/USDT</span>
              </span>
              <span className="font-mono text-[14.5px] font-bold tabular-nums text-white sm:text-[15px]">
                {fmtPrice(lastPrice)}
              </span>
              <span
                title={`Осталось до закрытия свечи (${TF_OPTIONS.find((x) => x.id === tf)?.label ?? tf})`}
                className="rounded border border-[#243247] bg-[#111926] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-amber-300 sm:text-[11px]"
              >
                {countdownText}
              </span>
              {lockedPlan && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-bold sm:text-[11px] ${
                    lockedPlan.isShort
                      ? 'border-[#F43F5E]/55 bg-[#2A1219] text-[#FB7185]'
                      : 'border-[#10B981]/55 bg-[#0D241C] text-[#34D399]'
                  }`}
                >
                  <Lock className="h-3 w-3" />
                  <span>
                    {lockedPlan.isShort ? 'ШОРТ' : 'ЛОНГ'} · TP +
                    {lockedPlan.effectiveTpPct.toFixed(1)}%
                  </span>
                </span>
              )}
            </div>

            {/* Scrollable Timeframes & Presets row on phone */}
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5 sm:overflow-visible sm:pb-0">
              <div className="flex shrink-0 items-center rounded-lg border border-[#1C2635] bg-[#0A1018] p-0.5">
                {TF_OPTIONS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTf(t.id);
                      onUpdateConfig({ waveTimeframe: t.id });
                    }}
                    title={`Анализ графиков и торговля бота по таймфрейму ${t.label}`}
                    className={`h-7 whitespace-nowrap rounded-md px-2 text-[11.5px] font-semibold transition-colors sm:px-2.5 sm:text-[12px] ${
                      tf === t.id
                        ? 'bg-[#1D2838] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex shrink-0 items-center rounded-lg border border-[#1C2635] bg-[#0A1018] p-0.5">
                {PRESET_ORDER.map((presetId) => {
                  const p = WAVE_PRESETS[presetId];
                  const active = config.wavePreset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => onUpdateConfig({ wavePreset: presetId })}
                      className={`h-7 whitespace-nowrap rounded-md px-2.5 text-[11.5px] font-semibold transition-colors sm:px-3 sm:text-[12px] ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right toggles */}
          {activeToggles.length > 0 && (
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
              {activeToggles.map((tg) => (
                <button
                  key={tg.key}
                  type="button"
                  onClick={() => onUpdateConfig({ [tg.key]: !tg.on })}
                  className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2.5 text-[11.5px] font-semibold transition-colors sm:text-[12px] ${
                    tg.on
                      ? 'border-[#2563EB]/60 bg-[#17253B] text-[#60A5FA]'
                      : 'border-[#1C2635] bg-[#0A1018] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tg.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fixed single-line OHLC header + chart tools (zero jump/vibration on hover) */}
      <div className="flex h-10 items-center justify-between gap-2 border-b border-[#161F2D] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap font-mono text-[11.5px] tabular-nums sm:gap-3 sm:text-[12px]">
          <span className="font-sans text-[11.5px] font-bold text-slate-200 sm:text-[12px]">{pair}</span>
          {displayBar ? (
            <>
              <span className="hidden text-slate-500 sm:inline">
                O <span className="text-slate-200">{fmtPrice(displayBar.open)}</span>
              </span>
              <span className="hidden text-slate-500 sm:inline">
                H <span className="text-[#10B981]">{fmtPrice(displayBar.high)}</span>
              </span>
              <span className="hidden text-slate-500 sm:inline">
                L <span className="text-[#F43F5E]">{fmtPrice(displayBar.low)}</span>
              </span>
              <span className="text-slate-500">
                C <span className="text-white">{fmtPrice(displayBar.close)}</span>
              </span>
              <span className="hidden text-slate-500 sm:inline">
                Размах <span className="text-slate-200">{barRangePct.toFixed(2)}%</span>
              </span>
              <span className="hidden text-slate-500 md:inline">
                Тело{' '}
                <span className={barBodyPct >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'}>
                  {barBodyPct >= 0 ? '+' : ''}
                  {barBodyPct.toFixed(2)}%
                </span>
              </span>
            </>
          ) : (
            <span className="truncate font-sans text-slate-500">
              {loading ? `Загрузка ${cleanSymbol}...` : loadError || 'Нет свечей'}
            </span>
          )}
        </div>

        {/* Zoom / Ruler / Reset controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            title="Отдалить"
            onClick={() => setVisibleBars((v) => Math.min(180, v + 18))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#1C2635] bg-[#0A1018] text-slate-300 transition-colors hover:bg-[#162030] hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Приблизить"
            onClick={() => setVisibleBars((v) => Math.max(24, v - 18))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#1C2635] bg-[#0A1018] text-slate-300 transition-colors hover:bg-[#162030] hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Линейка"
            onClick={() => {
              setManualRulerActive((v) => !v);
              setRulerStart(null);
              setRulerEnd(null);
              setRulerLocked(false);
              rulerDragRef.current = null;
            }}
            className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[12px] font-semibold transition-colors sm:px-2.5 ${
              manualRulerActive
                ? 'border-[#F59E0B]/70 bg-[#F59E0B]/15 text-[#FBBF24]'
                : 'border-[#1C2635] bg-[#0A1018] text-slate-300 hover:bg-[#162030] hover:text-white'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Линейка</span>
          </button>
          <button
            type="button"
            title="Сброс"
            onClick={() => {
              setVisibleBars(isNarrow ? 52 : 110);
              setPanOffset(0);
              setRulerStart(null);
              setRulerEnd(null);
              setRulerLocked(false);
              rulerDragRef.current = null;
              setManualRulerActive(false);
            }}
            className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#1C2635] bg-[#0A1018] px-2 text-[12px] font-semibold text-slate-300 transition-colors hover:bg-[#162030] hover:text-white sm:px-2.5"
          >
            <RotateCcw className="h-3 w-3" />
            <span className="hidden sm:inline">Сброс</span>
          </button>
        </div>
      </div>

      {/* Dedicated single-row status strip for locked active trade (keeps chart plot completely uncluttered) */}
      {lockedPlan && (() => {
        const {
          pos,
          isShort,
          initialEntry,
          initialMargin,
          avgEntry,
          tpPrice,
          effectiveTpPct,
          cappedByLevel,
          pendingDcas,
          filledDcas,
        } = lockedPlan;
        const pnlPos = pos.unrealizedPnlUsd >= 0;
        const nextDca = pendingDcas[0];
        return (
          <div
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b px-4 py-2 text-[11.5px]"
            style={{
              backgroundColor: isShort ? 'rgba(42, 18, 25, 0.55)' : 'rgba(13, 36, 28, 0.55)',
              borderBottomColor: isShort ? 'rgba(244, 63, 94, 0.35)' : 'rgba(16, 185, 129, 0.35)',
            }}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
              <span
                className={`inline-flex items-center gap-1.5 font-sans font-bold ${
                  isShort ? 'text-[#FB7185]' : 'text-[#34D399]'
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                <span>{isShort ? 'Открыт шорт' : 'Открыт лонг'}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                    pnlPos
                      ? 'bg-[#10B981]/20 text-[#34D399]'
                      : 'bg-[#F43F5E]/20 text-[#FB7185]'
                  }`}
                >
                  {pnlPos ? '+' : ''}${pos.unrealizedPnlUsd.toFixed(2)}
                </span>
              </span>

              {pos.levelPrice !== undefined && pos.levelPrice > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="font-sans text-slate-400">Уровень</span>
                  <span className="text-[#FDA4AF]">{fmtPrice(pos.levelPrice)}</span>
                </span>
              )}

              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">Вход (${initialMargin.toFixed(0)})</span>
                <span className={isShort ? 'text-[#FB7185]' : 'text-[#6EE7B7]'}>
                  {fmtPrice(initialEntry)}
                </span>
              </span>

              {filledDcas.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="font-sans text-slate-400">Ср. вход</span>
                  <span className="text-[#7DD3FC]">{fmtPrice(avgEntry)}</span>
                </span>
              )}

              {pos.trailingTpEnabled ? (() => {
                const actPct =
                  pos.trailingActivationPct && pos.trailingActivationPct > 0
                    ? pos.trailingActivationPct
                    : effectiveTpPct;
                const actPrice = isShort
                  ? avgEntry * (1 - actPct / 100)
                  : avgEntry * (1 + actPct / 100);
                const peakMove = pos.peakMovePct ?? 0;
                const peakP =
                  peakMove > 0
                    ? isShort
                      ? avgEntry * (1 - peakMove / 100)
                      : avgEntry * (1 + peakMove / 100)
                    : null;
                const lockMove = pos.trailingActive
                  ? Math.max(0, peakMove - pos.trailingCallbackPct)
                  : 0;
                const curPb = pos.trailingActive
                  ? Math.max(0, peakMove - pos.unrealizedMovePct)
                  : 0;
                return pos.trailingActive && pos.trailingStopPrice ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-teal-400" />
                      <span className="font-sans font-semibold text-teal-300">Трейл TP</span>
                      <span className="text-[#FCD34D]">
                        пик +{peakMove.toFixed(2)}%{peakP ? ` (${fmtPrice(peakP)})` : ''}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-sans text-slate-400">Откат</span>
                      <span className="text-amber-200">
                        {curPb.toFixed(2)}% / {pos.trailingCallbackPct.toFixed(2)}%
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-sans text-slate-400">Закроет +{lockMove.toFixed(2)}%</span>
                      <span className="font-bold text-[#5EEAD4]">
                        {fmtPrice(pos.trailingStopPrice)}
                      </span>
                    </span>
                  </>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <span className="font-sans text-slate-400">
                      Трейл TP от +{actPct.toFixed(1)}% (откат {pos.trailingCallbackPct}%)
                    </span>
                    <span className="font-bold text-[#34D399]">{fmtPrice(actPrice)}</span>
                    {peakMove > 0 && (
                      <span className="text-[#FCD34D]">(пик +{peakMove.toFixed(2)}%)</span>
                    )}
                  </span>
                );
              })() : (
                <span className="flex items-center gap-1.5">
                  <span className="font-sans text-slate-400">
                    Тейк +{effectiveTpPct.toFixed(1)}%{cappedByLevel ? ' (до ур.)' : ''}
                  </span>
                  <span className="font-bold text-[#34D399]">{fmtPrice(tpPrice)}</span>
                </span>
              )}

              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">
                  Уср. {pos.dcaCount}/{pos.dcaMaxOrders}
                </span>
                <span className="text-[#FBBF24]">
                  {nextDca
                    ? `${fmtPrice(nextDca.triggerPrice)} ($${nextDca.marginUsdt})`
                    : pos.dcaEnabled
                    ? 'Все исполн.'
                    : 'Выкл.'}
                </span>
              </span>
            </div>

            <span className="font-sans text-[11px] text-slate-400">
              Сигналы по монете на паузе до закрытия
            </span>
          </div>
        );
      })()}

      {/* Dedicated live status strip while armed in entry-trailing mode (waiting for pullback) */}
      {!lockedPlan && pendingBreakout && (() => {
        const isShortPb = pendingBreakout.tradeSide === 'SHORT';
        const entryTrig = isShortPb
          ? pendingBreakout.bestPrice * (1 - pendingBreakout.targetPullbackPct / 100)
          : pendingBreakout.bestPrice * (1 + pendingBreakout.targetPullbackPct / 100);
        return (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-amber-500/40 bg-[#1B1408]/90 px-4 py-2 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-sans font-bold text-[#FBBF24]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#F59E0B]" />
                <span>
                  Трейлинг входа · ждём откат для{' '}
                  <span className={isShortPb ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                    {isShortPb ? 'ШОРТ' : 'ЛОНГ'}
                  </span>
                </span>
              </span>
              {pendingBreakout.refPrice > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="font-sans text-slate-400">Пробой</span>
                  <span className="text-slate-200">{fmtPrice(pendingBreakout.refPrice)}</span>
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">
                  Пик ({isShortPb ? '+' : '−'}
                  {pendingBreakout.bestMovePct.toFixed(2)}%)
                </span>
                <span className="font-bold text-[#FCD34D]">
                  {fmtPrice(pendingBreakout.bestPrice)}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">Откат</span>
                <span className="font-bold text-amber-300">
                  {pendingBreakout.pullbackPct.toFixed(2)}% /{' '}
                  {pendingBreakout.targetPullbackPct.toFixed(2)}%
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">Вход сработает на</span>
                <span className={`font-bold ${isShortPb ? 'text-[#FB7185]' : 'text-[#34D399]'}`}>
                  {fmtPrice(entryTrig)}
                </span>
              </span>
            </div>
            <span className="font-sans text-[11px] text-amber-200/80">
              Если цена провалится за уровень — отмена плохого входа
            </span>
          </div>
        );
      })()}

      {/* Dedicated live status strip when Ultra-Scalp mode is active (no open trade / no armed pullback) */}
      {!lockedPlan && !pendingBreakout && config.ultraScalpEnabled && (() => {
        const trig = config.ultraScalpTriggerPct;
        const isRebound = config.ultraScalpDirection === 'rebound';
        const hasEntryTrail = isRebound && Boolean(config.ultraScalpEntryTrailingEnabled);
        const entryPb = config.ultraScalpPullbackPct > 0 ? config.ultraScalpPullbackPct : 0.5;
        const prevCandles = slice.slice(Math.max(0, slice.length - 4), Math.max(0, slice.length - 1));
        const prevH = prevCandles.length ? Math.max(...prevCandles.map((c) => c.high)) : lastPrice;
        const prevL = prevCandles.length ? Math.min(...prevCandles.map((c) => c.low)) : lastPrice;
        const upP = prevH > 0 ? prevH * (1 + trig / 100) : 0;
        const dnP = prevL > 0 ? prevL * (1 - trig / 100) : 0;
        return (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-amber-500/35 bg-[#171209]/90 px-4 py-2 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-sans font-bold text-amber-400">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span>Ультра-скальпинг</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">
                  От хая/лоя пред. 3 свечей ≥{trig.toFixed(1)}% (по тику)
                </span>
                {upP > 0 && dnP > 0 && (
                  <span className="text-slate-200">
                    ({fmtPrice(dnP)} — {fmtPrice(upP)})
                  </span>
                )}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">Вход</span>
                <span className="text-amber-300">
                  {hasEntryTrail
                    ? `трейлинг движения (откат ${entryPb}%)`
                    : `${isRebound ? 'откат' : 'по ходу'} сразу`}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-sans text-slate-400">Выход</span>
                <span className="text-[#34D399]">
                  {config.ultraScalpTrailingTpEnabled
                    ? `трейл (SL +${config.ultraScalpTpPct}% · откат ${config.ultraScalpTrailingCallbackPct}%)`
                    : `фикс. TP +${config.ultraScalpTpPct}%`}
                </span>
              </span>
            </div>
            <span className="font-sans text-[11px] text-slate-400">
              Волны и уровни скрыты (активен скальпинг)
            </span>
          </div>
        );
      })()}

      {/* Main SVG Plot Area */}
      <div
        ref={containerRef}
        className="relative w-full overflow-hidden select-none bg-[#0A0F17]"
        style={{ height: effHeight, touchAction: 'pan-y' }}
      >
        {liveCandles.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#0A0F17]/90 px-4 text-center">
            <span className="text-[13px] font-medium text-slate-300">
              {loading
                ? `Загружаем график ${cleanSymbol}/USDT с Bybit...`
                : loadError || `Нет данных свечей для ${cleanSymbol}/USDT`}
            </span>
            {!loading && loadError && (
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  setLoadError(null);
                  void fetchChartCandles();
                }}
                className="pointer-events-auto rounded-lg border border-[#243247] bg-[#131B26] px-3 py-1.5 text-[12px] font-semibold text-slate-200 transition-colors hover:bg-[#1B2635]"
              >
                Повторить загрузку
              </button>
            )}
          </div>
        )}
        <svg
          width={width}
          height={effHeight}
          className={`block max-w-full ${manualRulerActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onContextMenu={(e) => {
            if (manualRulerActive) {
              e.preventDefault();
              setRulerStart(null);
              setRulerEnd(null);
              setRulerLocked(false);
              rulerDragRef.current = null;
            }
          }}
          onMouseLeave={() => {
            dragRef.current = null;
            rulerDragRef.current = null;
            setHoverIdx(null);
          }}
        >
          <defs>
            <clipPath id={`plot-clip-${pair}-${tf}`}>
              <rect x={0} y={topPad - 4} width={plotW} height={plotH + 8} />
            </clipPath>
          </defs>
          {/* Horizontal grid lines & right price labels */}
          {priceTicks.map((p, idx) => {
            const y = yOf(p);
            return (
              <g key={idx}>
                <line
                  x1={0}
                  x2={plotW}
                  y1={y}
                  y2={y}
                  stroke="#151F2E"
                  strokeWidth={1}
                />
                <text
                  x={plotW + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmtPrice(p)}
                </text>
              </g>
            );
          })}

          {/* Vertical time separator between live edge and future zone */}
          <line
            x1={lastCandleX + barStep * 0.5}
            x2={lastCandleX + barStep * 0.5}
            y1={topPad}
            y2={topPad + plotH}
            stroke="#1C293B"
            strokeWidth={1}
            strokeDasharray="3 4"
          />

          {/* Time axis labels */}
          {timeTicks.map((t, i) => (
            <text
              key={i}
              x={t.x}
              y={effHeight - 8}
              textAnchor="middle"
              fill="#64748B"
              fontSize="10.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {t.label}
            </text>
          ))}

          {/* Volume histogram */}
          {slice.map((c, i) => {
            const x = i * barStep + (barStep - candleW) / 2;
            const vh = (c.volume / maxVol) * (plotH * 0.16);
            const bull = c.close >= c.open;
            return (
              <rect
                key={`v-${c.time}`}
                x={x}
                y={topPad + plotH - vh}
                width={candleW}
                height={Math.max(1, vh)}
                fill={bull ? 'rgba(16, 185, 129, 0.22)' : 'rgba(244, 63, 94, 0.22)'}
              />
            );
          })}

          {/* Autoruler TP zones & DCA dashed lines in future space */}
          {config.showAutoRuler &&
            futurePlans.map((fp) => {
              const xStart = lastCandleX + barStep * 0.5;
              const xEnd = plotW - 4;
              const yLevel = yOf(fp.level.price);
              const yEntry = yOf(fp.entryPrice);
              const yTp = yOf(fp.tpPrice);
              const topZone = Math.min(yEntry, yTp);
              const zoneH = Math.max(4, Math.abs(yTp - yEntry));
              const showZone = topZone + zoneH >= topPad && topZone <= topPad + plotH;
              const calTop = Math.min(yLevel, yEntry);
              const calH = Math.max(2, Math.abs(yEntry - yLevel));
              const showCal = calTop + calH >= topPad && calTop <= topPad + plotH;

              return (
                <g key={`fp-${fp.level.id}`}>
                  {showZone && (
                    <rect
                      x={xStart}
                      y={Math.max(topPad, topZone)}
                      width={Math.max(10, xEnd - xStart)}
                      height={Math.min(plotH, zoneH)}
                      fill="rgba(16, 185, 129, 0.11)"
                    />
                  )}
                  {/* Vertical orange ruler caliper ±entryOffsetPct% */}
                  {showCal && (
                    <g pointerEvents="none">
                      <rect
                        x={xStart + 2}
                        y={Math.max(topPad, calTop)}
                        width={6}
                        height={Math.min(plotH, calH)}
                        fill="rgba(245, 158, 11, 0.28)"
                        stroke="#F59E0B"
                        strokeWidth={1}
                      />
                    </g>
                  )}
                  {/* TP dashed line */}
                  {yTp >= topPad && yTp <= topPad + plotH && (
                    <line
                      x1={xStart}
                      x2={xEnd}
                      y1={yTp}
                      y2={yTp}
                      stroke="#10B981"
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                  )}

                  {/* DCA dashed lines */}
                  {fp.dcaSteps.map((step) => {
                    const ys = yOf(step.triggerPrice);
                    if (ys < topPad + 6 || ys > topPad + plotH - 6) return null;
                    return (
                      <line
                        key={`dca-${fp.level.id}-${step.step}`}
                        x1={xStart}
                        x2={xEnd}
                        y1={ys}
                        y2={ys}
                        stroke="#F59E0B"
                        strokeWidth={1}
                        strokeDasharray="3 3"
                        opacity={0.72}
                      />
                    );
                  })}

                  {/* Entry dot marker */}
                  {yEntry >= topPad && yEntry <= topPad + plotH && (
                    <circle
                      cx={xStart + 5}
                      cy={yEntry}
                      r={4}
                      fill={fp.tradeSide === 'SHORT' ? '#F43F5E' : '#10B981'}
                      stroke="#E2E8F0"
                      strokeWidth={1.5}
                    />
                  )}
                </g>
              );
            })}

          {/* Non-overlapping right-side autoruler TP/DCA labels */}
          {config.showAutoRuler &&
            autorulerLabels.map((lbl) => {
              const xEnd = plotW - 4;
              if (lbl.kind === 'tp') {
                return (
                  <g key={lbl.id} pointerEvents="none">
                    <rect
                      x={Math.max(lastCandleX + 8, xEnd - 130)}
                      y={lbl.y - 8.5}
                      width={126}
                      height={16}
                      rx={8}
                      fill="#0A1B16"
                      stroke="rgba(16, 185, 129, 0.55)"
                    />
                    <text
                      x={Math.max(lastCandleX + 71, xEnd - 67)}
                      y={lbl.y + 2.5}
                      textAnchor="middle"
                      fill="#34D399"
                      fontSize="9.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {lbl.text}
                    </text>
                  </g>
                );
              }
              return (
                <text
                  key={lbl.id}
                  x={xEnd - 4}
                  y={lbl.y - 3.5}
                  textAnchor="end"
                  fill="#FBBF24"
                  fontSize="9.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                  pointerEvents="none"
                >
                  {lbl.text}
                </text>
              );
            })}

          {/* Broken levels (dashed) — hidden in Ultra-Scalp mode */}
          {!config.ultraScalpEnabled &&
            config.showBrokenLevels &&
            analysis.brokenLevels.map((lv) => {
              const y = yOf(lv.price);
              if (y < topPad || y > topPad + plotH) return null;
              const x1 = Math.max(0, xOfGlobalIdx(lv.startIndex));
              const x2 = Math.min(candlesW, xOfGlobalIdx(lv.brokenAtIndex ?? endIdx));
              if (x2 <= 0) return null;
              return (
                <line
                  key={`bl-${lv.id}`}
                  x1={x1}
                  x2={x2}
                  y1={y}
                  y2={y}
                  stroke="#F43F5E"
                  strokeOpacity={0.42}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
              );
            })}

          {/* Background Memory levels (distant secondary levels) — hidden in Ultra-Scalp mode */}
          {!config.ultraScalpEnabled &&
            config.showLevels &&
            config.memoryEnabled &&
            analysis.memoryLevels.map((lv) => {
              const y = yOf(lv.price);
              if (y < topPad || y > topPad + plotH) return null;
              const x1 = Math.max(0, xOfGlobalIdx(lv.startIndex));
              return (
                <line
                  key={`mem-${lv.id}`}
                  x1={x1}
                  x2={lastCandleX + barStep * 0.5}
                  y1={y}
                  y2={y}
                  stroke="#F43F5E"
                  strokeWidth={1}
                  strokeOpacity={0.34}
                  strokeDasharray="6 4"
                />
              );
            })}

          {/* Unbroken solid red wave levels — hidden in Ultra-Scalp mode */}
          {!config.ultraScalpEnabled &&
            config.showLevels &&
            analysis.activeLevels.map((lv) => {
              const y = yOf(lv.price);
              if (y < topPad || y > topPad + plotH) return null;
              const x1 = Math.max(0, xOfGlobalIdx(lv.startIndex));
              return (
                <g key={`lv-${lv.id}`}>
                  <line
                    x1={x1}
                    x2={lastCandleX + barStep * 0.5}
                    y1={y}
                    y2={y}
                    stroke="#F43F5E"
                    strokeWidth={1.35}
                    strokeOpacity={0.92}
                  />
                  {lv.touches >= 2 && (
                    <text
                      x={lastCandleX + barStep * 0.5 - 4}
                      y={y - 4}
                      textAnchor="end"
                      fill="#FB7185"
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      ×{lv.touches}
                    </text>
                  )}
                </g>
              );
            })}

          {/* Candlesticks */}
          {slice.map((c, i) => {
            const cx = (i + 0.5) * barStep;
            const yHigh = yOf(c.high);
            const yLow = yOf(c.low);
            const yOpen = yOf(c.open);
            const yClose = yOf(c.close);
            const bull = c.close >= c.open;
            const color = bull ? '#10B981' : '#F43F5E';
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
            return (
              <g key={`c-${c.time}`}>
                <line x1={cx} x2={cx} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1.1} />
                <rect
                  x={cx - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx={0.5}
                />
              </g>
            );
          })}

          {/* Cyan/Blue ZigZag wave line — hidden in Ultra-Scalp mode */}
          {!config.ultraScalpEnabled && config.showWaves && visibleWaves.length >= 2 && (
            <g
              key={`wave-layer-${pair}-${tf}-${config.wavePreset}`}
              clipPath={`url(#plot-clip-${pair}-${tf})`}
            >
              <polyline
                fill="none"
                stroke="#0EA5E9"
                strokeWidth={1.45}
                strokeOpacity={0.88}
                points={visibleWaves
                  .map((w) => `${xOfGlobalIdx(w.index).toFixed(1)},${yOf(w.price).toFixed(1)}`)
                  .join(' ')}
              />
              {(() => {
                const dots: Array<{ w: (typeof visibleWaves)[number]; x: number; y: number; key: string }> = [];
                let lastDotX = -999;
                for (let i = 0; i < visibleWaves.length; i++) {
                  const w = visibleWaves[i];
                  const x = xOfGlobalIdx(w.index);
                  const y = yOf(w.price);
                  if (x < 0 || x > lastCandleX + 2 || y < topPad - 4 || y > topPad + plotH + 4) {
                    continue;
                  }
                  if (x - lastDotX < 10) continue;
                  lastDotX = x;
                  dots.push({ w, x, y, key: `wp-${i}-${w.time}-${w.side}` });
                }
                return dots.map((d) => (
                  <circle
                    key={d.key}
                    cx={d.x}
                    cy={d.y}
                    r={2.2}
                    fill={d.w.side === 'HIGH' ? '#FB7185' : '#34D399'}
                  />
                ));
              })()}
            </g>
          )}

          {/* Past breakout signals — hidden in Ultra-Scalp mode */}
          {!config.ultraScalpEnabled &&
            analysis.signals
              .filter((s) => s.candleIndex >= startIdx && s.candleIndex < endIdx)
              .map((sig) => {
              const cx = xOfGlobalIdx(sig.candleIndex);
              const cy = yOf(sig.entryPrice);
              if (cy < topPad + 4 || cy > topPad + plotH - 4) return null;
              const isSelected = selectedSignalId === sig.id;
              const dotColor = sig.tradeSide === 'LONG' ? '#10B981' : '#F43F5E';
              return (
                <circle
                  key={`sigdot-${sig.id}`}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 6 : lockedPlan ? 3 : 4}
                  fill={dotColor}
                  fillOpacity={lockedPlan && !isSelected ? 0.38 : 1}
                  stroke={isSelected ? '#FFFFFF' : '#0A0F17'}
                  strokeWidth={isSelected ? 2 : 1.5}
                  className="cursor-pointer transition-all"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSelectedTradeId(null);
                    setSelectedSignalId((prev) => (prev === sig.id ? null : sig.id));
                  }}
                />
              );
            })}

          {/* Closed Trade History Markers (entry -> exit lines, dots, PnL badges) */}
          {tradeHistory.length > 0 && slice.length > 0 && (() => {
            const firstTs = slice[0].time - 60_000;
            const lastTs = slice[slice.length - 1].time + 120_000;
            return tradeHistory
              .filter((tr) => tr.closedAt >= firstTs && tr.openedAt <= lastTs)
              .slice(0, 25)
              .map((tr) => {
                const x1 = xOfTimestamp(tr.openedAt);
                const x2 = xOfTimestamp(tr.closedAt);
                const y1 = yOf(tr.entryPrice);
                const y2 = yOf(tr.exitPrice);
                if (
                  (y1 < topPad - 10 || y1 > topPad + plotH + 10) &&
                  (y2 < topPad - 10 || y2 > topPad + plotH + 10)
                ) {
                  return null;
                }
                const isProfit = tr.netPnlUsd >= 0;
                const lineColor = isProfit ? '#10B981' : '#F43F5E';
                const isSelected = selectedTradeId === tr.id;
                const labelText = `${isProfit ? '+' : '-'}$${Math.abs(tr.netPnlUsd).toFixed(2)}`;
                return (
                  <g
                    key={`hist-tr-${tr.id}`}
                    className="cursor-pointer"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setSelectedSignalId(null);
                      setSelectedTradeId((prev) => (prev === tr.id ? null : tr.id));
                    }}
                  >
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={lineColor}
                      strokeWidth={isSelected ? 2.2 : 1.5}
                      strokeDasharray="3 3"
                      strokeOpacity={isSelected ? 1 : 0.85}
                    />
                    {/* Entry marker */}
                    <circle
                      cx={x1}
                      cy={y1}
                      r={isSelected ? 5 : 3.8}
                      fill={tr.side === 'LONG' ? '#10B981' : '#F43F5E'}
                      stroke="#FFFFFF"
                      strokeWidth={1.3}
                    />
                    {/* Exit marker */}
                    <rect
                      x={x2 - 4}
                      y={y2 - 4}
                      width={8}
                      height={8}
                      rx={2}
                      fill={lineColor}
                      stroke="#FFFFFF"
                      strokeWidth={1.2}
                    />
                    {/* Compact PnL badge */}
                    <rect
                      x={Math.max(4, Math.min(plotW - 58, x2 - 24))}
                      y={Math.max(topPad + 2, isProfit ? y2 - 21 : y2 + 7)}
                      width={52}
                      height={14}
                      rx={4}
                      fill={isProfit ? '#092118' : '#261017'}
                      stroke={lineColor}
                      strokeOpacity={0.85}
                    />
                    <text
                      x={Math.max(30, Math.min(plotW - 32, x2 + 2))}
                      y={Math.max(topPad + 12, isProfit ? y2 - 11 : y2 + 17)}
                      textAnchor="middle"
                      fill={isProfit ? '#34D399' : '#FDA4AF'}
                      fontSize="8.8"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {labelText}
                    </text>
                  </g>
                );
              });
          })()}

          {/* Live Ultra-Scalp jump reference lines anchored strictly to previous 3 completed candles' High/Low */}
          {!lockedPlan && !pendingBreakout && config.ultraScalpEnabled && slice.length >= 2 && (() => {
            const prevCandles = slice.slice(Math.max(0, slice.length - 4), Math.max(0, slice.length - 1));
            const prevH = prevCandles.length ? Math.max(...prevCandles.map((c) => c.high)) : 0;
            const prevL = prevCandles.length ? Math.min(...prevCandles.map((c) => c.low)) : 0;
            if (prevH <= 0 || prevL <= 0) return null;
            const trig = config.ultraScalpTriggerPct;
            const isRebound = config.ultraScalpDirection === 'rebound';
            const upPrice = prevH * (1 + trig / 100);
            const dnPrice = prevL * (1 - trig / 100);
            const yPrevH = yOf(prevH);
            const yPrevL = yOf(prevL);
            const yUp = yOf(upPrice);
            const yDn = yOf(dnPrice);
            const anchorX1 = Math.max(0, lastCandleX - barStep * (prevCandles.length + 0.4));
            const xEnd = plotW - 6;
            const labelX = Math.max(lastCandleX + 12, xEnd - 172);
            const lineRight = Math.max(lastCandleX + 6, labelX - 6);
            return (
              <g pointerEvents="none">
                {/* Exact previous-3-candles High/Low reference anchor lines (matching server entry formula) */}
                {yPrevH >= topPad + 2 && yPrevH <= topPad + plotH - 2 && (
                  <line
                    x1={anchorX1}
                    x2={lastCandleX + barStep * 0.4}
                    y1={yPrevH}
                    y2={yPrevH}
                    stroke="#FB7185"
                    strokeWidth={1.6}
                    strokeOpacity={0.75}
                  />
                )}
                {yPrevL >= topPad + 2 && yPrevL <= topPad + plotH - 2 && (
                  <line
                    x1={anchorX1}
                    x2={lastCandleX + barStep * 0.4}
                    y1={yPrevL}
                    y2={yPrevL}
                    stroke="#34D399"
                    strokeWidth={1.6}
                    strokeOpacity={0.75}
                  />
                )}
                {yUp >= topPad + 2 && yUp <= topPad + plotH - 2 && (
                  <>
                    <line
                      x1={anchorX1}
                      x2={lineRight}
                      y1={yUp}
                      y2={yUp}
                      stroke={isRebound ? '#F43F5E' : '#10B981'}
                      strokeWidth={1.3}
                      strokeDasharray="5 4"
                      strokeOpacity={0.85}
                    />
                    <g transform={`translate(${labelX}, ${yUp})`}>
                      <rect
                        x={0}
                        y={-9}
                        width={166}
                        height={18}
                        rx={4}
                        fill={isRebound ? '#2A1219' : '#0D241C'}
                        stroke={isRebound ? 'rgba(244,63,94,0.65)' : 'rgba(16,185,129,0.65)'}
                        strokeWidth={1}
                      />
                      <text
                        x={7}
                        y={3.5}
                        fill={isRebound ? '#FDA4AF' : '#6EE7B7'}
                        fontSize="10"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {isRebound ? 'ШОРТ' : 'ЛОНГ'} +{trig.toFixed(1)}% · {fmtPrice(upPrice)}
                      </text>
                    </g>
                  </>
                )}
                {yDn >= topPad + 2 && yDn <= topPad + plotH - 2 && (
                  <>
                    <line
                      x1={anchorX1}
                      x2={lineRight}
                      y1={yDn}
                      y2={yDn}
                      stroke={isRebound ? '#10B981' : '#F43F5E'}
                      strokeWidth={1.3}
                      strokeDasharray="5 4"
                      strokeOpacity={0.85}
                    />
                    <g transform={`translate(${labelX}, ${yDn})`}>
                      <rect
                        x={0}
                        y={-9}
                        width={166}
                        height={18}
                        rx={4}
                        fill={isRebound ? '#0D241C' : '#2A1219'}
                        stroke={isRebound ? 'rgba(16,185,129,0.65)' : 'rgba(244,63,94,0.65)'}
                        strokeWidth={1}
                      />
                      <text
                        x={7}
                        y={3.5}
                        fill={isRebound ? '#6EE7B7' : '#FDA4AF'}
                        fontSize="10"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {isRebound ? 'ЛОНГ' : 'ШОРТ'} −{trig.toFixed(1)}% · {fmtPrice(dnPrice)}
                      </text>
                    </g>
                  </>
                )}
              </g>
            );
          })()}

          {/* Live Entry Trailing Overlay — breakout level, live peak wick, shaded pullback band, and trigger line */}
          {!lockedPlan && pendingBreakout && (() => {
            const xEnd = plotW - 6;
            const armX = xOfTimestamp(pendingBreakout.armedAt);
            const peakX = xOfTimestamp(pendingBreakout.lastPeakAt);
            const isShortPb = pendingBreakout.tradeSide === 'SHORT';
            const entryTrig = isShortPb
              ? pendingBreakout.bestPrice * (1 - pendingBreakout.targetPullbackPct / 100)
              : pendingBreakout.bestPrice * (1 + pendingBreakout.targetPullbackPct / 100);
            const yRef = pendingBreakout.refPrice > 0 ? yOf(pendingBreakout.refPrice) : null;
            const yPeak = yOf(pendingBreakout.bestPrice);
            const yTrig = yOf(entryTrig);
            const trigColor = isShortPb ? '#FB7185' : '#34D399';
            const zoneTop = Math.min(yPeak, yTrig);
            const zoneH = Math.max(3, Math.abs(yTrig - yPeak));
            const labelX = Math.max(lastCandleX + 12, xEnd - 178);
            const lineRight = Math.max(lastCandleX + 6, labelX - 6);
            return (
              <g key={`pending-trail-${pendingBreakout.key}`} pointerEvents="none">
                {/* Shaded pullback zone between live peak and entry trigger */}
                <rect
                  x={Math.max(0, armX - barStep * 0.5)}
                  y={Math.max(topPad, zoneTop)}
                  width={Math.max(18, lineRight - Math.max(0, armX - barStep * 0.5))}
                  height={Math.min(plotH, zoneH)}
                  fill="rgba(245, 158, 11, 0.14)"
                />
                {/* Breakout reference level */}
                {yRef !== null && yRef >= topPad + 2 && yRef <= topPad + plotH - 2 && (
                  <>
                    <line
                      x1={Math.max(0, armX - barStep * 6)}
                      x2={lineRight}
                      y1={yRef}
                      y2={yRef}
                      stroke="#94A3B8"
                      strokeWidth={1.2}
                      strokeDasharray="4 4"
                      strokeOpacity={0.85}
                    />
                    <g transform={`translate(${labelX}, ${Math.max(topPad + 10, Math.min(topPad + plotH - 10, yRef))})`}>
                      <rect x={0} y={-9} width={172} height={18} rx={4} fill="#141C28" stroke="rgba(148,163,184,0.45)" strokeWidth={1} />
                      <text x={7} y={3.5} fill="#CBD5E1" fontSize="10" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                        Пробой · {fmtPrice(pendingBreakout.refPrice)}
                      </text>
                    </g>
                  </>
                )}
                {/* Live peak extreme line + pulsing dot */}
                {yPeak >= topPad + 2 && yPeak <= topPad + plotH - 2 && (
                  <>
                    <line
                      x1={Math.max(0, armX - barStep * 0.5)}
                      x2={lineRight}
                      y1={yPeak}
                      y2={yPeak}
                      stroke="#FBBF24"
                      strokeWidth={1.6}
                    />
                    <circle cx={peakX} cy={yPeak} r={4} fill="#FBBF24" stroke="#0A0F17" strokeWidth={1.5} />
                    <g transform={`translate(${labelX}, ${Math.max(topPad + 10, Math.min(topPad + plotH - 10, yPeak - (isShortPb ? 11 : -11)))})`}>
                      <rect x={0} y={-9} width={172} height={18} rx={4} fill="#261B07" stroke="rgba(251,191,36,0.75)" strokeWidth={1} />
                      <text x={7} y={3.5} fill="#FCD34D" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                        Пик {isShortPb ? '+' : '−'}{pendingBreakout.bestMovePct.toFixed(2)}% · {fmtPrice(pendingBreakout.bestPrice)}
                      </text>
                    </g>
                  </>
                )}
                {/* Entry pullback trigger line */}
                {yTrig >= topPad + 2 && yTrig <= topPad + plotH - 2 && (
                  <>
                    <line
                      x1={Math.max(0, armX - barStep * 0.5)}
                      x2={lineRight}
                      y1={yTrig}
                      y2={yTrig}
                      stroke={trigColor}
                      strokeWidth={1.8}
                      strokeDasharray="6 3"
                    />
                    <g transform={`translate(${labelX}, ${Math.max(topPad + 10, Math.min(topPad + plotH - 10, yTrig + (isShortPb ? 11 : -11)))})`}>
                      <rect x={0} y={-9} width={172} height={18} rx={4} fill={isShortPb ? '#2A1219' : '#0D241C'} stroke={trigColor} strokeWidth={1} />
                      <text x={7} y={3.5} fill={trigColor} fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                        Вход {isShortPb ? 'ШОРТ' : 'ЛОНГ'} {isShortPb ? '−' : '+'}{pendingBreakout.targetPullbackPct}% · {fmtPrice(entryTrig)}
                      </text>
                    </g>
                  </>
                )}
              </g>
            );
          })()}

          {/* Locked Active Position Overlay — crisp lines, minimal candle dots, spaced right-side badges with leader lines */}
          {lockedPlan && (() => {
            const xEnd = plotW - 6;
            const entryX = xOfTimestamp(lockedPlan.pos.openedAt);
            const yInitEntry = yOf(lockedPlan.initialEntry);
            const yAvgEntry = yOf(lockedPlan.avgEntry);
            const isTrailPos = Boolean(lockedPlan.pos.trailingTpEnabled);
            const trailActPct =
              lockedPlan.pos.trailingActivationPct && lockedPlan.pos.trailingActivationPct > 0
                ? lockedPlan.pos.trailingActivationPct
                : lockedPlan.effectiveTpPct;
            const trailActPrice = lockedPlan.isShort
              ? lockedPlan.avgEntry * (1 - trailActPct / 100)
              : lockedPlan.avgEntry * (1 + trailActPct / 100);
            const hasTrailStop =
              isTrailPos &&
              Boolean(lockedPlan.pos.trailingActive) &&
              lockedPlan.pos.trailingStopPrice !== undefined;
            const peakMovePct = lockedPlan.pos.peakMovePct ?? 0;
            const trailPeakPrice =
              hasTrailStop && peakMovePct > 0
                ? lockedPlan.isShort
                  ? lockedPlan.avgEntry * (1 - peakMovePct / 100)
                  : lockedPlan.avgEntry * (1 + peakMovePct / 100)
                : null;
            const targetPrice = hasTrailStop
              ? lockedPlan.pos.trailingStopPrice!
              : isTrailPos
              ? trailActPrice
              : lockedPlan.tpPrice;
            const yTp = yOf(targetPrice);
            const yPeak = trailPeakPrice !== null ? yOf(trailPeakPrice) : null;
            const zoneEndY = yPeak ?? yTp;
            const topZone = Math.min(yAvgEntry, zoneEndY);
            const zoneH = Math.max(4, Math.abs(zoneEndY - yAvgEntry));
            const showZone = topZone + zoneH >= topPad && topZone <= topPad + plotH;
            const entryColor = lockedPlan.isShort ? '#F43F5E' : '#10B981';
            const levelPrice = lockedPlan.pos.levelPrice;
            const yLevel = levelPrice !== undefined && levelPrice > 0 ? yOf(levelPrice) : null;
            const ySl = lockedPlan.slPrice !== undefined ? yOf(lockedPlan.slPrice) : null;
            const xFutureStart = Math.min(xEnd - 12, lastCandleX + barStep * 0.5);
            const labelMap = new Map(lockedRightLabels.map((l) => [l.id, l]));
            const lineRight = (id: string) => {
              const lbl = labelMap.get(id);
              return lbl ? Math.max(xFutureStart + 6, xEnd - lbl.width - 18) : xEnd;
            };

            return (
              <g key={`locked-pos-${lockedPlan.pos.id}`} pointerEvents="none">
                {/* Green TP zone stretching cleanly across the trade duration into the right space */}
                {showZone && (
                  <rect
                    x={entryX}
                    y={Math.max(topPad, topZone)}
                    width={Math.max(12, lineRight(hasTrailStop ? 'lk-peak-lbl' : 'lk-tp-lbl') - entryX)}
                    height={Math.min(plotH, zoneH)}
                    fill="rgba(16, 185, 129, 0.11)"
                  />
                )}

                {/* Active Trailing TP pullback zone between live profit peak and close trigger */}
                {hasTrailStop && yPeak !== null && yPeak >= topPad - 10 && yPeak <= topPad + plotH + 10 && (
                  <rect
                    x={entryX}
                    y={Math.max(topPad, Math.min(yPeak, yTp))}
                    width={Math.max(12, lineRight('lk-tp-lbl') - entryX)}
                    height={Math.max(2, Math.min(plotH, Math.abs(yTp - yPeak)))}
                    fill="rgba(45, 212, 191, 0.17)"
                  />
                )}

                {/* Locked broken wave level line */}
                {yLevel !== null && yLevel >= topPad + 2 && yLevel <= topPad + plotH - 2 && (
                  <line
                    x1={Math.max(0, entryX - barStep * 8)}
                    x2={lineRight('lk-level-lbl')}
                    y1={yLevel}
                    y2={yLevel}
                    stroke="#F43F5E"
                    strokeWidth={1.45}
                    strokeOpacity={0.9}
                  />
                )}

                {/* Initial entry line */}
                {yInitEntry >= topPad + 2 && yInitEntry <= topPad + plotH - 2 && (
                  <line
                    x1={entryX}
                    x2={lineRight('lk-entry-lbl')}
                    y1={yInitEntry}
                    y2={yInitEntry}
                    stroke={entryColor}
                    strokeWidth={1.3}
                    strokeDasharray={lockedPlan.filledDcas.length > 0 ? '4 3' : undefined}
                    strokeOpacity={0.9}
                  />
                )}

                {/* Average entry line (shown once DCA has filled) */}
                {lockedPlan.filledDcas.length > 0 &&
                  yAvgEntry >= topPad + 2 &&
                  yAvgEntry <= topPad + plotH - 2 && (
                    <line
                      x1={entryX}
                      x2={lineRight('lk-avg-lbl')}
                      y1={yAvgEntry}
                      y2={yAvgEntry}
                      stroke="#38BDF8"
                      strokeWidth={1.45}
                    />
                  )}

                {/* Live Peak Profit line when Trailing TP is active */}
                {hasTrailStop && yPeak !== null && yPeak >= topPad + 2 && yPeak <= topPad + plotH - 2 && (
                  <line
                    x1={entryX}
                    x2={lineRight('lk-peak-lbl')}
                    y1={yPeak}
                    y2={yPeak}
                    stroke="#FBBF24"
                    strokeWidth={1.55}
                    strokeOpacity={0.95}
                  />
                )}

                {/* Take-Profit / Trailing TP activation or live Trailing Profit Stop line */}
                {yTp >= topPad + 2 && yTp <= topPad + plotH - 2 && (
                  <line
                    x1={entryX}
                    x2={lineRight('lk-tp-lbl')}
                    y1={yTp}
                    y2={yTp}
                    stroke={hasTrailStop ? '#2DD4BF' : '#10B981'}
                    strokeWidth={hasTrailStop ? 1.85 : 1.45}
                    strokeDasharray={hasTrailStop ? '6 2' : '5 3'}
                  />
                )}

                {/* Optional Stop-Loss line */}
                {ySl !== null && ySl >= topPad + 2 && ySl <= topPad + plotH - 2 && (
                  <line
                    x1={entryX}
                    x2={lineRight('lk-sl-lbl')}
                    y1={ySl}
                    y2={ySl}
                    stroke="#F43F5E"
                    strokeWidth={1.2}
                    strokeDasharray="4 3"
                    strokeOpacity={0.85}
                  />
                )}

                {/* Pending DCA amber dashed lines in the future space */}
                {lockedPlan.pendingDcas.map((d) => {
                  const yd = yOf(d.triggerPrice);
                  if (yd < topPad + 2 || yd > topPad + plotH - 2) return null;
                  return (
                    <line
                      key={`lk-dca-line-${d.step}`}
                      x1={xFutureStart}
                      x2={lineRight(`lk-dca-lbl-${d.step}`)}
                      y1={yd}
                      y2={yd}
                      stroke="#F59E0B"
                      strokeWidth={1.15}
                      strokeDasharray="3 3"
                      opacity={0.85}
                    />
                  );
                })}

                {/* Minimal crisp Initial Entry Dot on execution candle */}
                {yInitEntry >= topPad - 2 && yInitEntry <= topPad + plotH + 2 && (
                  <circle
                    cx={entryX}
                    cy={yInitEntry}
                    r={5}
                    fill={entryColor}
                    stroke="#FFFFFF"
                    strokeWidth={1.7}
                  />
                )}

                {/* Minimal crisp Filled DCA execution dots */}
                {lockedPlan.filledDcas.map((d) => {
                  const dx = xOfTimestamp(d.time);
                  const dy = yOf(d.price);
                  if (dy < topPad - 2 || dy > topPad + plotH + 2) return null;
                  const labelBelow = !lockedPlan.isShort;
                  return (
                    <g key={`lk-dca-dot-${d.step}`}>
                      <circle
                        cx={dx}
                        cy={dy}
                        r={4.2}
                        fill="#F59E0B"
                        stroke="#FFFFFF"
                        strokeWidth={1.4}
                      />
                      <text
                        x={dx}
                        y={labelBelow ? Math.min(topPad + plotH - 4, dy + 14) : Math.max(topPad + 10, dy - 8)}
                        textAnchor="middle"
                        fill="#FCD34D"
                        fontSize="8.8"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        У{d.step}
                      </text>
                    </g>
                  );
                })}

                {/* Vertically relaxed right-side badges with subtle dotted leader connectors */}
                {lockedRightLabels.map((lbl) => {
                  const labelX = Math.max(xFutureStart + 10, xEnd - lbl.width);
                  const leaderStartX = Math.max(xFutureStart + 6, labelX - 18);
                  const moved = Math.abs(lbl.labelY - lbl.rawY) > 1.5;
                  return (
                    <g key={lbl.id}>
                      {moved ? (
                        <polyline
                          points={`${leaderStartX},${lbl.rawY} ${leaderStartX + 8},${lbl.labelY} ${labelX - 1},${lbl.labelY}`}
                          fill="none"
                          stroke={lbl.border}
                          strokeWidth={1}
                          strokeDasharray="2 2"
                        />
                      ) : (
                        <line
                          x1={leaderStartX}
                          x2={labelX - 1}
                          y1={lbl.rawY}
                          y2={lbl.rawY}
                          stroke={lbl.border}
                          strokeWidth={1}
                          strokeOpacity={0.7}
                        />
                      )}
                      <circle cx={leaderStartX} cy={lbl.rawY} r={1.8} fill={lbl.color} opacity={0.85} />
                      <rect
                        x={labelX}
                        y={lbl.labelY - 8.5}
                        width={lbl.width}
                        height={17}
                        rx={6}
                        fill={lbl.bg}
                        stroke={lbl.border}
                        strokeWidth={1}
                      />
                      <text
                        x={labelX + lbl.width / 2}
                        y={lbl.labelY + 3}
                        textAnchor="middle"
                        fill={lbl.color}
                        fontSize="9.1"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {lbl.text}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()}

          {/* Crosshair (subtle vertical line only — no jumpy DOM overlays) */}
          {hoverIdx !== null && hoverIdx < slice.length && (
            <line
              x1={(hoverIdx + 0.5) * barStep}
              x2={(hoverIdx + 0.5) * barStep}
              y1={topPad}
              y2={topPad + plotH}
              stroke="#334155"
              strokeWidth={1}
              strokeDasharray="3 3"
              pointerEvents="none"
            />
          )}

          {/* Manual ruler measurement tool (works across entire plot including future space) */}
          {manualRulerActive && rulerStart && !rulerEnd && (() => {
            const x1 = xOfGlobalIdx(rulerStart.globalIdx);
            const y1 = yOf(rulerStart.price);
            const inX = x1 >= -2 && x1 <= plotW + 2;
            const inY = y1 >= topPad - 2 && y1 <= topPad + plotH + 2;
            return (
              <g pointerEvents="none">
                {inY && (
                  <line
                    x1={0}
                    x2={plotW}
                    y1={y1}
                    y2={y1}
                    stroke="#F59E0B"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                    strokeOpacity={0.55}
                  />
                )}
                {inX && (
                  <line
                    x1={x1}
                    x2={x1}
                    y1={topPad}
                    y2={topPad + plotH}
                    stroke="#F59E0B"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                    strokeOpacity={0.55}
                  />
                )}
                {inX && inY && (
                  <circle
                    cx={x1}
                    cy={y1}
                    r={4.5}
                    fill="#F59E0B"
                    stroke="#FFFFFF"
                    strokeWidth={1.6}
                  />
                )}
                <rect
                  x={Math.max(8, plotW / 2 - 122)}
                  y={topPad + 6}
                  width={244}
                  height={20}
                  rx={6}
                  fill="rgba(14, 20, 29, 0.92)"
                  stroke="rgba(245, 158, 11, 0.55)"
                />
                <text
                  x={plotW / 2}
                  y={topPad + 19.5}
                  textAnchor="middle"
                  fill="#FCD34D"
                  fontSize="10"
                  fontWeight="600"
                >
                  Выберите вторую точку · ПКМ / Esc — сброс
                </text>
              </g>
            );
          })()}

          {manualRulerActive && rulerStart && rulerEnd && (() => {
            const rawX1 = xOfGlobalIdx(rulerStart.globalIdx);
            const rawX2 = xOfGlobalIdx(rulerEnd.globalIdx);
            const x1 = Math.max(0, Math.min(plotW, rawX1));
            const x2 = Math.max(0, Math.min(plotW, rawX2));
            const y1 = Math.max(topPad, Math.min(topPad + plotH, yOf(rulerStart.price)));
            const y2 = Math.max(topPad, Math.min(topPad + plotH, yOf(rulerEnd.price)));
            const pct =
              rulerStart.price > 0
                ? ((rulerEnd.price - rulerStart.price) / rulerStart.price) * 100
                : 0;
            const bars = Math.abs(rulerEnd.globalIdx - rulerStart.globalIdx);
            const pos = pct >= 0;
            const accent = pos ? '#10B981' : '#F43F5E';
            const labelText = `${pos ? '+' : ''}${pct.toFixed(2)}% · ${fmtPrice(rulerStart.price)} → ${fmtPrice(rulerEnd.price)} · ${bars}б`;
            const badgeW = Math.min(plotW - 12, Math.max(176, Math.round(labelText.length * 6.55 + 20)));
            const badgeH = 22;
            const badgeX = Math.max(
              6,
              Math.min(plotW - badgeW - 6, (x1 + x2) / 2 - badgeW / 2)
            );
            const preferAboveY = Math.min(y1, y2) - badgeH - 8;
            const badgeY =
              preferAboveY >= topPad + 4
                ? preferAboveY
                : Math.min(topPad + plotH - badgeH - 4, Math.max(y1, y2) + 8);
            return (
              <g pointerEvents="none">
                <rect
                  x={Math.min(x1, x2)}
                  y={Math.min(y1, y2)}
                  width={Math.max(2, Math.abs(x2 - x1))}
                  height={Math.max(2, Math.abs(y2 - y1))}
                  fill={pos ? 'rgba(16, 185, 129, 0.13)' : 'rgba(244, 63, 94, 0.13)'}
                  stroke={accent}
                  strokeWidth={1.1}
                  strokeDasharray="4 2"
                />
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={accent}
                  strokeWidth={1.5}
                />
                <circle cx={x1} cy={y1} r={4} fill={accent} stroke="#FFFFFF" strokeWidth={1.4} />
                <circle cx={x2} cy={y2} r={4} fill={accent} stroke="#FFFFFF" strokeWidth={1.4} />
                <rect
                  x={badgeX}
                  y={badgeY}
                  width={badgeW}
                  height={badgeH}
                  rx={6}
                  fill="#0E141D"
                  stroke={accent}
                  strokeWidth={1.1}
                />
                <text
                  x={badgeX + badgeW / 2}
                  y={badgeY + 14.5}
                  textAnchor="middle"
                  fill={pos ? '#34D399' : '#FB7185'}
                  fontSize="10.3"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {labelText}
                </text>
              </g>
            );
          })()}

          {/* Live price dashed line + right Y-axis badge with candle countdown */}
          {lastPrice > 0 && (() => {
            const badgeH = 31;
            const badgeY = Math.max(topPad, Math.min(topPad + plotH - badgeH, barY - 12));
            return (
              <g>
                <line
                  x1={0}
                  x2={plotW}
                  y1={barY}
                  y2={barY}
                  stroke={isBullLast ? '#10B981' : '#F43F5E'}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  strokeOpacity={0.65}
                />
                <rect
                  x={plotW}
                  y={badgeY}
                  width={rightAxisW - 2}
                  height={badgeH}
                  rx={4}
                  fill={isBullLast ? '#059669' : '#E11D48'}
                />
                <text
                  x={plotW + (rightAxisW - 2) / 2}
                  y={badgeY + 12.5}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="10.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmtPrice(lastPrice)}
                </text>
                <text
                  x={plotW + (rightAxisW - 2) / 2}
                  y={badgeY + 25}
                  textAnchor="middle"
                  fill="#FEF3C7"
                  fontSize="9.2"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {countdownText}
                </text>
              </g>
            );
          })()}

          {/* Right border separator */}
          <line
            x1={plotW}
            x2={plotW}
            y1={0}
            y2={topPad + plotH}
            stroke="#1C2635"
            strokeWidth={1}
          />
        </svg>

        {/* Floating Future Entry Preview Cards (HTML overlays for crisp typography) */}
        {cardPositions.map(({ fp, x, targetY, cardW }) => {
          const isShort = fp.tradeSide === 'SHORT';
          const firstDca = fp.dcaSteps[0];
          return (
            <div
              key={`card-${fp.level.id}`}
              className="pointer-events-none absolute rounded-lg border bg-[#0E141D]/95 p-2.5 shadow-lg backdrop-blur-sm"
              style={{
                left: x,
                top: targetY,
                width: cardW,
                borderColor: isShort ? 'rgba(244, 63, 94, 0.55)' : 'rgba(16, 185, 129, 0.55)',
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-bold">
                <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                  {isShort ? 'Вход шорт' : 'Вход лонг'}
                </span>
                <span className="font-mono tabular-nums text-slate-200">
                  {isShort ? `+${config.entryOffsetPct}%` : `-${config.entryOffsetPct}%`}
                </span>
              </div>
              <div className="space-y-0.5 font-mono text-[10.5px] tabular-nums">
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Уровень</span>
                  <span className="text-slate-100">{fmtPrice(fp.level.price)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Вход (${config.marginUsdt})</span>
                  <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                    {fmtPrice(fp.entryPrice)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">
                    Тейк +{fp.effectiveTpPct.toFixed(1)}%{fp.cappedByLevel ? ' (до ур.)' : ''}
                  </span>
                  <span className="text-[#34D399]">{fmtPrice(fp.tpPrice)}</span>
                </div>
                {firstDca && (
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">
                      Уср.1 (${firstDca.marginUsdt})
                    </span>
                    <span className="text-[#FBBF24]">{fmtPrice(firstDca.triggerPrice)}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {/* Clicked Closed Trade History Popover */}
        {selectedTradeId &&
          (() => {
            const tr = tradeHistory.find((t) => t.id === selectedTradeId);
            if (!tr) return null;
            const isProfit = tr.netPnlUsd >= 0;
            const tx = Math.max(10, Math.min(plotW - 210, xOfTimestamp(tr.closedAt) - 98));
            const ty = Math.max(topPad + 8, Math.min(topPad + plotH - 148, yOf(tr.exitPrice) - 130));
            return (
              <div
                className="absolute z-20 w-[200px] rounded-lg border bg-[#0E141D]/95 p-2.5 shadow-xl backdrop-blur-sm"
                style={{
                  left: tx,
                  top: ty,
                  borderColor: isProfit ? 'rgba(16, 185, 129, 0.7)' : 'rgba(244, 63, 94, 0.7)',
                }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className={isProfit ? 'text-[#34D399]' : 'text-[#FDA4AF]'}>
                    {isProfit ? 'Закрыта в плюс' : 'Закрыта в минус'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedTradeId(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    ×
                  </button>
                </div>
                <div className="space-y-0.5 font-mono text-[10.5px] tabular-nums">
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Сторона</span>
                    <span className={tr.side === 'LONG' ? 'text-[#34D399]' : 'text-[#FB7185]'}>
                      {tr.side === 'LONG' ? 'ЛОНГ' : 'ШОРТ'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Вход</span>
                    <span className="text-slate-100">{fmtPrice(tr.entryPrice)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Выход</span>
                    <span className="text-slate-100">{fmtPrice(tr.exitPrice)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Итог</span>
                    <span className={isProfit ? 'text-[#34D399]' : 'text-[#FDA4AF]'}>
                      {isProfit ? '+' : '-'}${Math.abs(tr.netPnlUsd).toFixed(2)} ({tr.priceMovePct >= 0 ? '+' : ''}
                      {tr.priceMovePct.toFixed(2)}%)
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Причина</span>
                    <span className="font-sans text-slate-200">{CLOSE_REASON_SHORT[tr.closeReason]}</span>
                  </div>
                  <div className="flex justify-between gap-2 text-[9.5px] text-slate-500">
                    <span>{fmtTime(tr.openedAt, tf)}</span>
                    <span>→ {fmtTime(tr.closedAt, tf)}</span>
                  </div>
                </div>
              </div>
            );
          })()}

        {/* Clicked Past Signal Detail Popover */}
        {selectedSignalId &&
          (() => {
            const sig = analysis.signals.find((s) => s.id === selectedSignalId);
            if (!sig) return null;
            const isShort = sig.tradeSide === 'SHORT';
            const sx = Math.max(
              10,
              Math.min(plotW - 196, xOfGlobalIdx(sig.candleIndex) - 90)
            );
            const sy = Math.max(
              topPad + 8,
              Math.min(topPad + plotH - 130, yOf(sig.entryPrice) - 118)
            );
            return (
              <div
                className="absolute z-20 w-[184px] rounded-lg border bg-[#0E141D]/95 p-2.5 shadow-xl backdrop-blur-sm"
                style={{
                  left: sx,
                  top: sy,
                  borderColor: isShort ? 'rgba(244, 63, 94, 0.6)' : 'rgba(16, 185, 129, 0.6)',
                }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                    {isShort ? 'Шорт' : 'Лонг'} · {sig.measuredPct.toFixed(2)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSignalId(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    ×
                  </button>
                </div>
                <div className="space-y-0.5 font-mono text-[10.5px] tabular-nums">
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Уровень</span>
                    <span className="text-slate-100">{fmtPrice(sig.levelPrice)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Вход</span>
                    <span className={isShort ? 'text-[#FB7185]' : 'text-[#34D399]'}>
                      {fmtPrice(sig.entryPrice)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Тейк</span>
                    <span className="text-[#34D399]">{fmtPrice(sig.tpPrice)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Статус</span>
                    <span
                      className={
                        sig.outcome === 'TP'
                          ? 'text-[#34D399]'
                          : sig.outcome === 'SL'
                          ? 'text-[#FB7185]'
                          : 'text-[#60A5FA]'
                      }
                    >
                      {sig.outcome}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
      </div>

      {/* Footer stats + signal pills */}
      {!compactPreview && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1C2635] px-4 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-2.5 text-slate-400 tabular-nums">
            {lockedPlan ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <Lock className="h-3.5 w-3.5 text-[#FBBF24]" />
                <span>
                  Сделка {lockedPlan.isShort ? 'ШОРТ' : 'ЛОНГ'} зафиксирована · новые сигналы по монете игнорируются до закрытия
                </span>
              </span>
            ) : config.ultraScalpEnabled ? (
              <span className="font-mono text-[11.5px] text-amber-300">
                Ультра-скальпинг: от хая/лоя пред. 3 свечей ≥{config.ultraScalpTriggerPct.toFixed(1)}% (реакция мгновенно по тику) ·{' '}
                {config.ultraScalpTrailingTpEnabled
                  ? `трейл TP (SL +${config.ultraScalpTpPct}% · откат ${config.ultraScalpTrailingCallbackPct}%)`
                  : `TP +${config.ultraScalpTpPct}%`}{' '}
                · без уровней и волн
              </span>
            ) : (
              <>
                <span>
                  Уровней:{' '}
                  <span className="font-semibold text-slate-100">{analysis.levels.length}</span>
                </span>
                <span className="text-slate-600">·</span>
                <span>
                  Сигналов пробоя:{' '}
                  <span className="font-semibold text-slate-100">{analysis.signals.length}</span>
                </span>
                <span className="text-slate-600">·</span>
                <span>
                  По графику:{' '}
                  <span className="font-semibold text-[#10B981]">{analysis.tpCount} TP</span>
                  {' / '}
                  <span className="font-semibold text-[#F43F5E]">{analysis.slCount} SL</span>
                  {analysis.tpCount + analysis.slCount > 0 && (
                    <span className="ml-1 text-slate-300">({analysis.winRatePct}%)</span>
                  )}
                </span>
              </>
            )}
          </div>

          {!config.ultraScalpEnabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            {analysis.signals.slice(0, 4).map((sig) => {
              const isShort = sig.tradeSide === 'SHORT';
              return (
                <span
                  key={sig.id}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    sig.outcome === 'TP'
                      ? 'border-[#10B981]/35 bg-[#0D211A] text-[#34D399]'
                      : sig.outcome === 'SL'
                      ? 'border-[#F43F5E]/35 bg-[#231016] text-[#FB7185]'
                      : 'border-[#2563EB]/45 bg-[#121F35] text-[#93C5FD]'
                  }`}
                >
                  <span>{isShort ? '↘' : '↗'}</span>
                  <span>{sig.measuredPct.toFixed(2)}%</span>
                  {sig.outcome !== 'OPEN' && <span className="opacity-85">{sig.outcome}</span>}
                </span>
              );
            })}
          </div>
          )}
        </div>
      )}
    </div>
  );
}
