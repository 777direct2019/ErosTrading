import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  SlidersHorizontal,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Candle,
  ClosedTrade,
  EntryMode,
  ExchangeId,
  KlineInterval,
  ManualCascade,
  ManualCascadeStatus,
  MarketType,
  OpenPosition,
  PositionSide,
} from '../types/market';
import {
  DEFAULT_CASCADE_SETTINGS,
  clampTfConfig,
  detectCascadeStructure,
  loadCascadeSettings,
  saveCascadeSettings,
  type CascadeLevel,
  type CascadeSensitivity,
  type CascadeSettingsMap,
  type CascadeTfConfig,
} from '../utils/cascades';
import {
  detectHistoricalSingleCandleSetups,
  detectSingleCandleLevels,
  evaluateSingleCandleBreakout,
  SINGLE_STYLE_PRESETS,
  type SingleCandleStyle,
} from '../utils/singleCandleLevels';
import { formatPct, formatPrice, formatUsd } from '../utils/spreadMath';
import { InlineNumInput } from './InlineNumInput';

interface LivePriceChartProps {
  exchange: ExchangeId;
  market: MarketType;
  symbol: string;
  openPositions: OpenPosition[];
  tradeHistory: ClosedTrade[];
  availableSymbols?: string[];
  defaultCollapsed?: boolean;
  botRunning?: boolean;
  manualCascades?: ManualCascade[];
  defaultTakeProfitPct?: number;
  botEntryMode?: EntryMode;
  singleCandleStyle?: SingleCandleStyle;
  singleCandleMinBreakPct?: number;
  singleCandleTpBufferPct?: number;
  singleCandleMinQuality?: number;
  onSelectSymbol?: (symbol: string) => void;
  onQuickTrade?: (symbol: string, side: PositionSide) => void;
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

const INTERVALS: Array<{ value: KlineInterval; label: string; minutes: number }> = [
  { value: '1m', label: '1м', minutes: 1 },
  { value: '3m', label: '3м', minutes: 3 },
  { value: '5m', label: '5м', minutes: 5 },
  { value: '15m', label: '15м', minutes: 15 },
  { value: '30m', label: '30м', minutes: 30 },
  { value: '1h', label: '1ч', minutes: 60 },
];

const CHART_W = 960;
const CHART_H = 330;
const PAD_LEFT = 12;
const PAD_RIGHT = 88;
const PAD_TOP = 20;
const PAD_BOTTOM = 28;
const VOL_HEIGHT = 40;
const MIN_VISIBLE_CANDLES = 15;

const LONG_CASCADE_COLOR = '#06b6d4'; // Cyan — distinct from green candles & blue entry line
const SHORT_CASCADE_COLOR = '#f97316'; // Orange — distinct from red candles & rose SL line

interface RulerPoint {
  idx: number;
  price: number;
  time: number;
}

interface RulerState {
  start: RulerPoint;
  end: RulerPoint;
  locked: boolean;
}

function formatDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m < 60) return `${m}м`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h < 24) return rem > 0 ? `${h}ч ${rem}м` : `${h}ч`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}д ${rh}ч` : `${d}д`;
}

function formatSignedPriceDiff(diff: number, refPrice: number): string {
  const sign = diff >= 0 ? '+' : '−';
  return `${sign}${formatPrice(Math.abs(diff), Math.max(refPrice, Math.abs(diff)))}`;
}

export function LivePriceChart({
  exchange,
  market,
  symbol,
  openPositions,
  tradeHistory,
  availableSymbols,
  defaultCollapsed = false,
  botRunning = false,
  manualCascades = [],
  defaultTakeProfitPct = 1.0,
  botEntryMode = 'cascade_only',
  singleCandleStyle = 'quality',
  singleCandleMinBreakPct = 1.0,
  singleCandleTpBufferPct = 0.2,
  singleCandleMinQuality = 52,
  onSelectSymbol,
  onQuickTrade,
  onAddManualCascade,
  onUpdateManualCascade,
  onDeleteManualCascade,
}: LivePriceChartProps) {
  const [interval, setIntervalVal] = useState<KlineInterval>('1m');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [strategyView, setStrategyView] = useState<EntryMode>(botEntryMode);
  const [chartSingleStyle, setChartSingleStyle] = useState<SingleCandleStyle>(singleCandleStyle);

  useEffect(() => {
    setStrategyView(botEntryMode);
  }, [botEntryMode]);

  useEffect(() => {
    setChartSingleStyle(singleCandleStyle);
  }, [singleCandleStyle]);

  // Per-timeframe cascade settings (persisted in localStorage)
  const [cascadeSettings, setCascadeSettings] = useState<CascadeSettingsMap>(() =>
    loadCascadeSettings()
  );
  const [cascadePanelOpen, setCascadePanelOpen] = useState(false);
  const [editTf, setEditTf] = useState<KlineInterval>('1m');
  const [highlightedCascadeId, setHighlightedCascadeId] = useState<string | null>(null);

  // Manual tradable cascade placement & direct drag editing
  const [manualMode, setManualMode] = useState<PositionSide | null>(null);
  const [manualTriggerPct, setManualTriggerPct] = useState(2.0);
  const [manualTpPct, setManualTpPct] = useState(defaultTakeProfitPct || 1.0);
  const [manualSlPct, setManualSlPct] = useState(0);
  const [manualPriceInput, setManualPriceInput] = useState('');
  const [cascadeListTab, setCascadeListTab] = useState<'coin' | 'all'>('coin');
  const [dragCascade, setDragCascade] = useState<{
    id: string;
    price: number;
    anchorTime: number;
    mode: 'line' | 'anchor';
  } | null>(null);
  const [hoverTarget, setHoverTarget] = useState<'none' | 'line' | 'anchor' | 'auto'>('none');
  const dragCascadeRef = useRef<{
    id: string;
    price: number;
    anchorTime: number;
    origPrice: number;
    origAnchorTime: number;
    mode: 'line' | 'anchor';
  } | null>(null);
  const onUpdateManualCascadeRef = useRef(onUpdateManualCascade);
  onUpdateManualCascadeRef.current = onUpdateManualCascade;

  // Interactive ruler (% measure tool)
  const [rulerMode, setRulerMode] = useState(false);
  const [ruler, setRuler] = useState<RulerState | null>(null);
  const draggingRulerRef = useRef(false);

  // Mouse-wheel zoom & horizontal pan state
  const clipId = `eros-plot-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoomCount, setZoomCount] = useState<number | null>(null);
  const [panOffset, setPanOffset] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{
    startClientX: number;
    startPan: number;
    rectWidth: number;
    visibleLen: number;
    total: number;
  } | null>(null);
  const viewStateRef = useRef({ total: 0, visibleLen: 0, panOffset: 0, viewStart: 0 });

  const cleanBase = symbol.toUpperCase().replace(/USDT$/, '');
  const pairSymbol = `${cleanBase}USDT`;
  const activeTfCfg = cascadeSettings[interval];
  const editTfCfg = cascadeSettings[editTf];

  const coinManualCascades = useMemo(
    () =>
      manualCascades.filter(
        (c) =>
          c.exchange === exchange &&
          c.market === market &&
          (c.symbol === pairSymbol || c.baseAsset === cleanBase)
      ),
    [manualCascades, exchange, market, pairSymbol, cleanBase]
  );

  useEffect(() => {
    saveCascadeSettings(cascadeSettings);
  }, [cascadeSettings]);

  // Keep editTf synced when user opens settings panel
  useEffect(() => {
    if (cascadePanelOpen) setEditTf(interval);
  }, [cascadePanelOpen, interval]);

  // Escape clears active ruler/drag; mouseup outside SVG cleanly locks ruler or saves dragged cascade
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dragCascadeRef.current) {
          dragCascadeRef.current = null;
          setDragCascade(null);
          return;
        }
        if (manualMode) {
          setManualMode(null);
          return;
        }
        if (ruler) setRuler(null);
        else if (rulerMode) setRulerMode(false);
        draggingRulerRef.current = false;
      }
    };
    const onMouseUp = () => {
      if (dragCascadeRef.current) {
        const d = dragCascadeRef.current;
        dragCascadeRef.current = null;
        setDragCascade(null);
        const priceChanged = Math.abs(d.price - d.origPrice) > Math.max(d.origPrice * 1e-7, 1e-10);
        const anchorChanged = d.mode === 'anchor' && d.anchorTime !== d.origAnchorTime;
        if ((priceChanged || anchorChanged) && onUpdateManualCascadeRef.current) {
          const patch: { price?: number; anchorTime?: number } = { price: d.price };
          if (d.mode === 'anchor') patch.anchorTime = d.anchorTime;
          void onUpdateManualCascadeRef.current(d.id, patch);
        }
      }
      if (panDragRef.current) {
        panDragRef.current = null;
        setIsPanning(false);
      }
      if (draggingRulerRef.current) {
        draggingRulerRef.current = false;
        setRuler((prev) => (prev && !prev.locked ? { ...prev, locked: true } : prev));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [ruler, rulerMode, manualMode]);

  // Reset ruler, drag & zoom state when switching coin or timeframe to avoid misleading coordinates
  useEffect(() => {
    setRuler(null);
    setHighlightedCascadeId(null);
    setHoverTarget('none');
    draggingRulerRef.current = false;
    dragCascadeRef.current = null;
    setDragCascade(null);
    panDragRef.current = null;
    setIsPanning(false);
    setZoomCount(null);
    setPanOffset(0);
  }, [exchange, market, cleanBase, interval]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (collapsed) return;
    let alive = true;
    let inFlight = false;
    const load = async (initial = false) => {
      if (inFlight) return;
      inFlight = true;
      if (initial) setLoading(true);
      try {
        const res = await fetch(
          `/api/klines?exchange=${exchange}&market=${market}&symbol=${encodeURIComponent(cleanBase)}&interval=${interval}&limit=180`,
          { cache: 'no-store' }
        );
        if (res.ok && alive) {
          const data = (await res.json()) as { candles?: Candle[] };
          if (Array.isArray(data.candles)) {
            setCandles(data.candles);
          }
        }
      } catch {
        // Keep last candles on transient error
      } finally {
        inFlight = false;
        if (alive && initial) setLoading(false);
      }
    };
    void load(true);
    const id = window.setInterval(() => void load(false), 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [exchange, market, cleanBase, interval, collapsed]);

  const updateTfCascade = (tf: KlineInterval, patch: Partial<CascadeTfConfig>) => {
    setCascadeSettings((prev) => ({
      ...prev,
      [tf]: clampTfConfig({ ...prev[tf], ...patch }, DEFAULT_CASCADE_SETTINGS[tf]),
    }));
  };

  const resetTfCascade = (tf: KlineInterval) => {
    setCascadeSettings((prev) => ({
      ...prev,
      [tf]: { ...DEFAULT_CASCADE_SETTINGS[tf] },
    }));
  };

  const activePos = useMemo(
    () =>
      openPositions.find(
        (p) => p.exchange === exchange && (p.symbol === pairSymbol || p.baseAsset === cleanBase)
      ) ?? null,
    [openPositions, exchange, pairSymbol, cleanBase]
  );

  const coinHistory = useMemo(
    () =>
      tradeHistory.filter(
        (t) => t.exchange === exchange && (t.symbol === pairSymbol || t.baseAsset === cleanBase)
      ),
    [tradeHistory, exchange, pairSymbol, cleanBase]
  );

  const structure = useMemo(
    () => detectCascadeStructure(candles, activeTfCfg),
    [candles, activeTfCfg]
  );
  const cascades = structure.levels;

  const effectiveSingleQuality =
    chartSingleStyle === singleCandleStyle
      ? singleCandleMinQuality
      : SINGLE_STYLE_PRESETS[chartSingleStyle].defaultMinQuality;

  const singleCandleLevels = useMemo(
    () =>
      detectSingleCandleLevels(candles, {
        style: chartSingleStyle,
        minQuality: effectiveSingleQuality,
        maxLevelsPerSide: SINGLE_STYLE_PRESETS[chartSingleStyle].maxLevelsPerSide,
      }),
    [candles, chartSingleStyle, effectiveSingleQuality]
  );

  const liveSingleBreakouts = useMemo(() => {
    const liveP = candles[candles.length - 1]?.close ?? 0;
    return evaluateSingleCandleBreakout({
      candles,
      levels: singleCandleLevels,
      livePrice: liveP,
      minBreakPct: singleCandleMinBreakPct,
      tpBufferPct: singleCandleTpBufferPct,
      directionMode: 'contrarian',
    });
  }, [candles, singleCandleLevels, singleCandleMinBreakPct, singleCandleTpBufferPct]);

  const historicalSingleSetups = useMemo(
    () =>
      detectHistoricalSingleCandleSetups(candles, {
        style: chartSingleStyle,
        minBreakPct: singleCandleMinBreakPct,
        tpBufferPct: singleCandleTpBufferPct,
        minQuality: effectiveSingleQuality,
        maxSignals: SINGLE_STYLE_PRESETS[chartSingleStyle].maxSignals,
      }),
    [candles, chartSingleStyle, singleCandleMinBreakPct, singleCandleTpBufferPct, effectiveSingleQuality]
  );

  // Check if a detected auto-level already has a matching manual/tradable cascade on the same side
  const findArmedForLevel = (lv: CascadeLevel): ManualCascade | undefined =>
    coinManualCascades.find(
      (mc) =>
        mc.side === lv.side &&
        mc.price > 0 &&
        Math.abs((mc.price - lv.price) / lv.price) * 100 <= 0.08
    );

  // Hide thin auto line if the user already armed that exact level (avoid double-drawing)
  const visibleAutoLevels = useMemo(
    () => cascades.filter((lv) => !findArmedForLevel(lv)),
    [cascades, coinManualCascades]
  );

  const armAutoLevel = (lv: CascadeLevel) => {
    if (!onAddManualCascade || findArmedForLevel(lv)) return;
    void onAddManualCascade({
      exchange,
      market,
      symbol: cleanBase,
      side: lv.side,
      price: Number(lv.price.toPrecision(6)),
      anchorTime: lv.time,
      triggerPct: manualTriggerPct,
      takeProfitPct: manualTpPct,
      stopLossPct: manualSlPct,
    });
  };

  const armAllSide = (side: 'LONG' | 'SHORT') => {
    if (!onAddManualCascade) return;
    const targets = visibleAutoLevels.filter((lv) => lv.side === side);
    targets.forEach((lv) => {
      void onAddManualCascade({
        exchange,
        market,
        symbol: cleanBase,
        side: lv.side,
        price: Number(lv.price.toPrecision(6)),
        anchorTime: lv.time,
        triggerPct: manualTriggerPct,
        takeProfitPct: manualTpPct,
        stopLossPct: manualSlPct,
      });
    });
  };

  const levels = useMemo(() => {
    if (!activePos) return [];
    const list: Array<{
      key: string;
      price: number;
      label: string;
      color: string;
      dash?: string;
    }> = [
      {
        key: 'entry',
        price: activePos.entryPrice,
        label: `Вход ${activePos.side}`,
        color: '#3b82f6',
        dash: '5 4',
      },
    ];

    if (activePos.takeProfitPct > 0) {
      const tpPrice =
        activePos.side === 'LONG'
          ? activePos.entryPrice * (1 + activePos.takeProfitPct / 100)
          : activePos.entryPrice * (1 - activePos.takeProfitPct / 100);
      list.push({
        key: 'tp',
        price: tpPrice,
        label: activePos.trailingActive
          ? `Акт. TP +${activePos.takeProfitPct}%`
          : `TP +${activePos.takeProfitPct}%`,
        color: '#10b981',
        dash: '4 3',
      });
    }

    if (activePos.trailingActive && activePos.trailingStopPrice) {
      list.push({
        key: 'trail',
        price: activePos.trailingStopPrice,
        label: 'Трейлинг',
        color: '#f59e0b',
        dash: '2 2',
      });
    }

    if (activePos.stopLossPct > 0) {
      const slPrice =
        activePos.side === 'LONG'
          ? activePos.entryPrice * (1 - activePos.stopLossPct / 100)
          : activePos.entryPrice * (1 + activePos.stopLossPct / 100);
      list.push({
        key: 'sl',
        price: slPrice,
        label: `SL −${activePos.stopLossPct}%`,
        color: '#f43f5e',
        dash: '4 4',
      });
    }
    if (activePos.nextDcaPrice && activePos.nextDcaPrice > 0) {
      list.push({
        key: 'dca',
        price: activePos.nextDcaPrice,
        label: `Докуп #${activePos.dcaCount + 1}`,
        color: '#8b5cf6',
        dash: '3 3',
      });
    }
    return list;
  }, [activePos]);

  // Visible candle window (zoom + pan)
  const totalCandles = candles.length;
  const visibleLen =
    totalCandles === 0
      ? 0
      : zoomCount === null
      ? totalCandles
      : Math.min(totalCandles, Math.max(Math.min(MIN_VISIBLE_CANDLES, totalCandles), zoomCount));
  const maxPan = Math.max(0, totalCandles - visibleLen);
  const safePan = Math.max(0, Math.min(maxPan, panOffset));
  const viewEnd = totalCandles - safePan;
  const viewStart = Math.max(0, viewEnd - visibleLen);
  const isZoomed = totalCandles > 0 && visibleLen < totalCandles;
  viewStateRef.current = { total: totalCandles, visibleLen, panOffset: safePan, viewStart };

  // Attach native non-passive wheel listener so scrolling zooms chart without scrolling page
  const hasCandles = totalCandles > 0;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || collapsed || !hasCandles) return;
    const onWheel = (e: WheelEvent) => {
      const st = viewStateRef.current;
      if (st.total < 2) return;
      e.preventDefault();

      // Horizontal scroll / Shift+wheel pans left & right when zoomed in
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 2)) {
        const maxP = Math.max(0, st.total - st.visibleLen);
        if (maxP <= 0) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const step = Math.max(1, Math.round(st.visibleLen * 0.08));
        setPanOffset((prev) =>
          Math.max(0, Math.min(maxP, prev + (delta > 0 ? -step : step)))
        );
        return;
      }

      if (Math.abs(e.deltaY) < 1) return;
      const rect = svg.getBoundingClientRect();
      const plotLeftPx = rect.left + (PAD_LEFT / CHART_W) * rect.width;
      const plotWidthPx = ((CHART_W - PAD_LEFT - PAD_RIGHT) / CHART_W) * rect.width;
      const ratio = Math.max(0, Math.min(1, (e.clientX - plotLeftPx) / Math.max(plotWidthPx, 1)));

      const factor = e.deltaY < 0 ? 0.84 : 1.19;
      const minLen = Math.min(MIN_VISIBLE_CANDLES, st.total);
      let nextLen = Math.round(st.visibleLen * factor);
      if (nextLen === st.visibleLen) {
        nextLen = e.deltaY < 0 ? st.visibleLen - 1 : st.visibleLen + 1;
      }
      nextLen = Math.max(minLen, Math.min(st.total, nextLen));

      if (nextLen >= st.total) {
        setZoomCount(null);
        setPanOffset(0);
        return;
      }

      const anchorIdx = st.viewStart + ratio * Math.max(0, st.visibleLen - 1);
      const nextStart = anchorIdx - ratio * Math.max(0, nextLen - 1);
      const nextEnd = nextStart + nextLen;
      const nextPan = Math.max(0, Math.min(st.total - nextLen, Math.round(st.total - nextEnd)));
      setZoomCount(nextLen);
      setPanOffset(nextPan);
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      svg.removeEventListener('wheel', onWheel);
    };
  }, [collapsed, hasCandles]);

  const zoomInStep = () => {
    if (totalCandles < 2) return;
    const minLen = Math.min(MIN_VISIBLE_CANDLES, totalCandles);
    const nextLen = Math.max(minLen, Math.round(visibleLen * 0.78));
    if (nextLen >= totalCandles) {
      setZoomCount(null);
      setPanOffset(0);
      return;
    }
    setZoomCount(nextLen);
    setPanOffset((prev) => Math.max(0, Math.min(totalCandles - nextLen, prev)));
  };

  const zoomOutStep = () => {
    if (totalCandles < 2) return;
    const nextLen = Math.min(totalCandles, Math.round(visibleLen * 1.28));
    if (nextLen >= totalCandles) {
      setZoomCount(null);
      setPanOffset(0);
      return;
    }
    setZoomCount(nextLen);
    setPanOffset((prev) => Math.max(0, Math.min(totalCandles - nextLen, prev)));
  };

  const resetZoom = () => {
    setZoomCount(null);
    setPanOffset(0);
  };

  const geom = useMemo(() => {
    if (!candles.length || visibleLen <= 0) return null;
    const plotW = CHART_W - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_H - PAD_TOP - PAD_BOTTOM;
    const visibleCandles = candles.slice(viewStart, viewEnd);
    if (!visibleCandles.length) return null;

    let minP = Math.min(...visibleCandles.map((c) => c.low));
    let maxP = Math.max(...visibleCandles.map((c) => c.high));
    const baseMin = minP;
    const baseMax = maxP;
    for (const lv of levels) {
      if (lv.price > 0) {
        minP = Math.min(minP, lv.price);
        maxP = Math.max(maxP, lv.price);
      }
    }
    for (const mc of coinManualCascades) {
      const trigP =
        mc.side === 'LONG'
          ? mc.price * (1 + mc.triggerPct / 100)
          : mc.price * (1 - mc.triggerPct / 100);
      for (const p of [mc.price, trigP]) {
        if (p > 0 && p >= baseMin * 0.65 && p <= baseMax * 1.35) {
          minP = Math.min(minP, p);
          maxP = Math.max(maxP, p);
        }
      }
    }
    const pad = (maxP - minP) * 0.08 || maxP * 0.005;
    minP -= pad;
    maxP += pad;
    const rangeP = Math.max(maxP - minP, 1e-12);
    const maxVol = Math.max(...visibleCandles.map((c) => c.volume), 1);

    // Leave comfortable future breathing room (~11%) to the right of the latest candle at live edge
    const rightFutureGap = panOffset === 0 ? Math.round(plotW * 0.11) : 0;
    const candlesPlotW = Math.max(40, plotW - rightFutureGap);

    const xAt = (idx: number) =>
      visibleCandles.length === 1
        ? PAD_LEFT + candlesPlotW / 2
        : PAD_LEFT + ((idx - viewStart) / (visibleCandles.length - 1)) * candlesPlotW;
    const yAt = (price: number) => PAD_TOP + ((maxP - price) / rangeP) * plotH;
    const priceAtY = (y: number) => {
      const clampedY = Math.max(PAD_TOP, Math.min(PAD_TOP + plotH, y));
      return maxP - ((clampedY - PAD_TOP) / plotH) * rangeP;
    };

    const candleW = Math.max(
      2,
      Math.min(24, (candlesPlotW / Math.max(visibleCandles.length, 1)) * 0.72)
    );
    const stepMs = candles.length >= 2 ? candles[1].time - candles[0].time : 60_000;

    const findCandleIdx = (ts: number) => {
      if (ts < candles[0].time - stepMs) return -1;
      let best = 0;
      let bestDist = Math.abs(candles[0].time - ts);
      for (let i = 1; i < candles.length; i++) {
        const d = Math.abs(candles[i].time - ts);
        if (d < bestDist) {
          best = i;
          bestDist = d;
        }
      }
      return best;
    };

    return {
      plotW,
      candlesPlotW,
      plotH,
      minP,
      maxP,
      maxVol,
      candleW,
      xAt,
      yAt,
      priceAtY,
      findCandleIdx,
    };
  }, [candles, levels, coinManualCascades, viewStart, viewEnd, visibleLen, panOffset]);

  // Precompute anti-overlapping label Y positions for unarmed auto-levels
  const cascadeLabelPositions = useMemo(() => {
    if (!geom || !activeTfCfg.showLabels || !visibleAutoLevels.length) {
      return new Map<string, number>();
    }
    const items = visibleAutoLevels
      .map((lv) => ({ id: lv.id, y: geom.yAt(lv.price) }))
      .sort((a, b) => a.y - b.y);
    const minGap = 17;
    const out: Array<{ id: string; y: number }> = [];
    for (const item of items) {
      let y = Math.max(PAD_TOP + 9, Math.min(PAD_TOP + geom.plotH - 9, item.y));
      if (out.length > 0 && y - out[out.length - 1].y < minGap) {
        y = Math.min(PAD_TOP + geom.plotH - 9, out[out.length - 1].y + minGap);
      }
      out.push({ id: item.id, y });
    }
    const map = new Map<string, number>();
    for (const o of out) map.set(o.id, o.y);
    return map;
  }, [geom, activeTfCfg.showLabels, visibleAutoLevels]);

  const getManualAnchorX = (mc: ManualCascade, overrideAnchorTime?: number) => {
    if (!geom || !candles.length) return PAD_LEFT;
    const ts = overrideAnchorTime ?? mc.anchorTime;
    if (!ts || ts <= 0) return PAD_LEFT;
    const idx = geom.findCandleIdx(ts);
    if (idx < 0) return PAD_LEFT;
    return geom.xAt(idx);
  };

  const pointerToSvgCoords = (e: React.MouseEvent<SVGRectElement>) => {
    if (!geom || !candles.length) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * geom.plotW;
    const relY = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * geom.plotH;
    const svgX = PAD_LEFT + relX;
    const svgY = PAD_TOP + relY;
    const ratio = Math.max(0, Math.min(1, relX / geom.candlesPlotW));
    const idx = Math.max(
      0,
      Math.min(candles.length - 1, viewStart + Math.round(ratio * Math.max(0, visibleLen - 1)))
    );
    const price = geom.priceAtY(svgY);
    const time = candles[idx]?.time ?? Date.now();
    return { svgX, svgY, idx, price, time };
  };

  const hitTestManualCascade = (svgX: number, svgY: number) => {
    if (!geom || !coinManualCascades.length) return null;
    // Prefer anchor dots first so users can grab start point precisely
    for (let i = coinManualCascades.length - 1; i >= 0; i--) {
      const mc = coinManualCascades[i];
      const xStart = getManualAnchorX(mc);
      const yLevel = geom.yAt(mc.price);
      if (Math.hypot(svgX - xStart, svgY - yLevel) <= 11) {
        return { mc, mode: 'anchor' as const };
      }
    }
    for (let i = coinManualCascades.length - 1; i >= 0; i--) {
      const mc = coinManualCascades[i];
      const xStart = getManualAnchorX(mc);
      const yLevel = geom.yAt(mc.price);
      if (svgX >= xStart - 4 && svgX <= CHART_W - PAD_RIGHT + 4 && Math.abs(svgY - yLevel) <= 7) {
        return { mc, mode: 'line' as const };
      }
    }
    return null;
  };

  const hitTestAutoLevel = (svgX: number, svgY: number): CascadeLevel | null => {
    if (!geom || !visibleAutoLevels.length) return null;
    for (const lv of visibleAutoLevels) {
      const xStart = geom.xAt(lv.index);
      const yLevel = geom.yAt(lv.price);
      if (svgX >= xStart - 6 && svgX <= CHART_W - PAD_RIGHT + 4 && Math.abs(svgY - yLevel) <= 6) {
        return lv;
      }
    }
    return null;
  };

  const handleOverlayMouseDown = (e: React.MouseEvent<SVGRectElement>) => {
    if (e.button !== 0) return;
    const pt = pointerToSvgCoords(e);
    if (!pt) return;

    if (manualMode && onAddManualCascade) {
      if (pt.price <= 0) return;
      const roundedPrice = Number(pt.price.toPrecision(6));
      void onAddManualCascade({
        exchange,
        market,
        symbol: cleanBase,
        side: manualMode,
        price: roundedPrice,
        anchorTime: pt.time,
        triggerPct: manualTriggerPct,
        takeProfitPct: manualTpPct,
        stopLossPct: manualSlPct,
      });
      setManualMode(null);
      return;
    }

    if (!rulerMode && !e.shiftKey) {
      if (onUpdateManualCascade) {
        const hit = hitTestManualCascade(pt.svgX, pt.svgY);
        if (hit) {
          const origAnchor = hit.mc.anchorTime ?? candles[0]?.time ?? Date.now();
          const drag = {
            id: hit.mc.id,
            price: hit.mc.price,
            anchorTime: origAnchor,
            origPrice: hit.mc.price,
            origAnchorTime: origAnchor,
            mode: hit.mode,
          };
          dragCascadeRef.current = drag;
          setDragCascade({
            id: drag.id,
            price: drag.price,
            anchorTime: drag.anchorTime,
            mode: drag.mode,
          });
          setRuler(null);
          return;
        }
      }
      // Clicking directly on an auto-detected level arms it in the bot immediately
      if (onAddManualCascade) {
        const autoHit = hitTestAutoLevel(pt.svgX, pt.svgY);
        if (autoHit) {
          armAutoLevel(autoHit);
          setHighlightedCascadeId(null);
          return;
        }
      }
      // If zoomed in, drag empty chart space to pan horizontally
      if (isZoomed) {
        const rect = e.currentTarget.getBoundingClientRect();
        panDragRef.current = {
          startClientX: e.clientX,
          startPan: safePan,
          rectWidth: Math.max(rect.width, 1),
          visibleLen,
          total: totalCandles,
        };
        setIsPanning(true);
      }
      return;
    }

    // Two-click mode: if already placing start point (unlocked), click locks point B
    if (ruler && !ruler.locked && !draggingRulerRef.current) {
      setRuler({ start: ruler.start, end: { idx: pt.idx, price: pt.price, time: pt.time }, locked: true });
      return;
    }

    draggingRulerRef.current = true;
    const rp: RulerPoint = { idx: pt.idx, price: pt.price, time: pt.time };
    setRuler({ start: rp, end: rp, locked: false });
  };

  const handleOverlayMouseMove = (e: React.MouseEvent<SVGRectElement>) => {
    if (panDragRef.current) {
      const p = panDragRef.current;
      const dx = e.clientX - p.startClientX;
      const deltaCandles = Math.round((dx / p.rectWidth) * p.visibleLen);
      const maxP = Math.max(0, p.total - p.visibleLen);
      setPanOffset(Math.max(0, Math.min(maxP, p.startPan + deltaCandles)));
      return;
    }

    const pt = pointerToSvgCoords(e);
    if (!pt) return;
    setHoverIdx((prev) => (prev === pt.idx ? prev : pt.idx));
    setHoverPrice((prev) => {
      if (prev === null || !geom) return pt.price;
      const minStep = (geom.maxP - geom.minP) / geom.plotH;
      return Math.abs(prev - pt.price) >= Math.max(minStep * 0.75, 1e-12) ? pt.price : prev;
    });

    if (dragCascadeRef.current) {
      const nextPrice = Number(Math.max(pt.price, 1e-12).toPrecision(6));
      const nextAnchor =
        dragCascadeRef.current.mode === 'anchor' ? pt.time : dragCascadeRef.current.anchorTime;
      dragCascadeRef.current.price = nextPrice;
      dragCascadeRef.current.anchorTime = nextAnchor;
      setDragCascade({
        id: dragCascadeRef.current.id,
        price: nextPrice,
        anchorTime: nextAnchor,
        mode: dragCascadeRef.current.mode,
      });
      return;
    }

    if (ruler && !ruler.locked) {
      setRuler((prev) =>
        prev ? { ...prev, end: { idx: pt.idx, price: pt.price, time: pt.time } } : null
      );
      return;
    }

    if (!manualMode && !rulerMode) {
      if (onUpdateManualCascade) {
        const hit = hitTestManualCascade(pt.svgX, pt.svgY);
        if (hit) {
          setHoverTarget((prev) => (prev === hit.mode ? prev : hit.mode));
          setHighlightedCascadeId((prev) => (prev === null ? prev : null));
          return;
        }
      }
      if (onAddManualCascade) {
        const autoHit = hitTestAutoLevel(pt.svgX, pt.svgY);
        if (autoHit) {
          setHoverTarget((prev) => (prev === 'auto' ? prev : 'auto'));
          setHighlightedCascadeId((prev) => (prev === autoHit.id ? prev : autoHit.id));
          return;
        }
      }
      if (hoverTarget !== 'none') setHoverTarget('none');
      if (highlightedCascadeId !== null) setHighlightedCascadeId(null);
    } else if (hoverTarget !== 'none') {
      setHoverTarget('none');
    }
  };

  const handleOverlayMouseUp = (e: React.MouseEvent<SVGRectElement>) => {
    if (panDragRef.current) {
      panDragRef.current = null;
      setIsPanning(false);
      return;
    }
    if (dragCascadeRef.current) {
      const d = dragCascadeRef.current;
      dragCascadeRef.current = null;
      setDragCascade(null);
      const priceChanged = Math.abs(d.price - d.origPrice) > Math.max(d.origPrice * 1e-7, 1e-10);
      const anchorChanged = d.mode === 'anchor' && d.anchorTime !== d.origAnchorTime;
      if ((priceChanged || anchorChanged) && onUpdateManualCascadeRef.current) {
        const patch: { price?: number; anchorTime?: number } = { price: d.price };
        if (d.mode === 'anchor') patch.anchorTime = d.anchorTime;
        void onUpdateManualCascadeRef.current(d.id, patch);
      }
      return;
    }
    if (!draggingRulerRef.current) return;
    draggingRulerRef.current = false;
    const pt = pointerToSvgCoords(e);
    if (!pt) return;
    const rp: RulerPoint = { idx: pt.idx, price: pt.price, time: pt.time };
    setRuler((prev) => {
      if (!prev) return null;
      const movedPx = Math.abs(rp.idx - prev.start.idx);
      const movedPct =
        prev.start.price > 0 ? Math.abs((rp.price - prev.start.price) / prev.start.price) * 100 : 0;
      // If user just clicked once without dragging, keep unlocked so second click sets end point
      if (movedPx === 0 && movedPct < 0.03) {
        return { start: prev.start, end: rp, locked: false };
      }
      return { start: prev.start, end: rp, locked: true };
    });
  };

  const lastCandle = candles[candles.length - 1] ?? null;
  const firstCandle = candles[0] ?? null;
  const windowChangePct =
    firstCandle && lastCandle && firstCandle.open > 0
      ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
      : 0;
  const inspected = hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : lastCandle;
  const exName = exchange === 'bybit' ? 'Bybit' : 'Binance';
  const intervalMeta = INTERVALS.find((it) => it.value === interval) ?? INTERVALS[0];

  // Per-candle countdown timer (works cleanly for 1m / 3m / 5m / 15m / 30m / 1h)
  const intervalMs = intervalMeta.minutes * 60_000;
  const candleCloseAt = lastCandle ? lastCandle.time + intervalMs : 0;
  const remainingSec = lastCandle
    ? Math.max(0, Math.floor((candleCloseAt - nowMs) / 1000))
    : 0;
  const formatCountdown = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };
  const countdownText = lastCandle ? formatCountdown(remainingSec) : '--:--';

  // Volume anomaly detection via rolling median (resistant to prior whale spikes)
  const volumeStats = useMemo(() => {
    const ratios = new Array<number>(candles.length).fill(1);
    const levels = new Array<'normal' | 'spike' | 'extreme'>(candles.length).fill('normal');
    if (candles.length < 5) {
      return { ratios, levels, anomalyIndices: [] as number[], liveAnomaly: null as null | { ratio: number; volume: number; isBuy: boolean; level: 'spike' | 'extreme' } };
    }
    const medianOf = (vals: number[]) => {
      if (!vals.length) return 0;
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    };
    const closedVols = candles.slice(0, -1).map((c) => c.volume).filter((v) => v > 0);
    const fallbackMed = medianOf(closedVols);
    const anomalyIndices: number[] = [];

    for (let i = 0; i < candles.length; i++) {
      const start = Math.max(0, i - 20);
      const prevVols: number[] = [];
      for (let j = start; j < i; j++) {
        if (candles[j].volume > 0) prevVols.push(candles[j].volume);
      }
      const baseline = prevVols.length >= 4 ? medianOf(prevVols) : fallbackMed;
      if (baseline <= 0) continue;
      const ratio = candles[i].volume / baseline;
      ratios[i] = ratio;
      if (ratio >= 5.0) {
        levels[i] = 'extreme';
        anomalyIndices.push(i);
      } else if (ratio >= 2.8) {
        levels[i] = 'spike';
        anomalyIndices.push(i);
      }
    }

    const lastIdx = candles.length - 1;
    const lastRatio = ratios[lastIdx] ?? 1;
    const lastC = candles[lastIdx];
    const liveAnomaly =
      lastC && lastRatio >= 2.5
        ? {
            ratio: lastRatio,
            volume: lastC.volume,
            isBuy: lastC.close >= lastC.open,
            level: (lastRatio >= 5.0 ? 'extreme' : 'spike') as 'spike' | 'extreme',
          }
        : null;

    return { ratios, levels, anomalyIndices, liveAnomaly };
  }, [candles]);

  const inspectedIdx = hoverIdx !== null && candles[hoverIdx] ? hoverIdx : candles.length - 1;
  const inspectedVolRatio = inspectedIdx >= 0 ? volumeStats.ratios[inspectedIdx] ?? 1 : 1;

  const rulerMetrics = useMemo(() => {
    if (!ruler || !geom) return null;
    const p1 = ruler.start.price;
    const p2 = ruler.end.price;
    if (p1 <= 0 || p2 <= 0) return null;
    const diff = p2 - p1;
    const pct = (diff / p1) * 100;
    const candleSpan = Math.abs(ruler.end.idx - ruler.start.idx);
    const minutes = candleSpan * intervalMeta.minutes;
    const x1 = geom.xAt(ruler.start.idx);
    const x2 = geom.xAt(ruler.end.idx);
    const y1 = geom.yAt(p1);
    const y2 = geom.yAt(p2);
    const isUp = diff >= 0;
    return {
      p1,
      p2,
      diff,
      pct,
      candleSpan,
      minutes,
      x1,
      x2,
      y1,
      y2,
      isUp,
    };
  }, [ruler, geom, intervalMeta.minutes]);

  const longCascades = cascades.filter((c) => c.side === 'LONG');
  const shortCascades = cascades.filter((c) => c.side === 'SHORT');

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2736] dark:bg-[#121821]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 sm:px-4 sm:py-2.5 dark:border-[#1A2230]">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400"
          >
            {collapsed ? (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
            <span>
              График {cleanBase}/USDT · {exName}
            </span>
          </button>

          {availableSymbols && availableSymbols.length > 0 && onSelectSymbol && (
            <select
              value={cleanBase}
              onChange={(e) => onSelectSymbol(e.target.value)}
              aria-label="Выбрать монету для графика"
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs font-semibold text-slate-800 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-100"
            >
              {Array.from(new Set([cleanBase, ...availableSymbols])).map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>
          )}

          {lastCandle && (
            <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
              <span className="font-bold text-slate-900 dark:text-white">
                {formatPrice(lastCandle.close, lastCandle.close)}
              </span>
              <span
                className={
                  windowChangePct >= 0
                    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'font-semibold text-rose-600 dark:text-rose-400'
                }
              >
                {formatPct(windowChangePct, 2, true)}
              </span>
              <span
                title={`Осталось до закрытия текущей свечи (${intervalMeta.label})`}
                className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-[#1A2433] dark:text-slate-200"
              >
                <Clock className="h-3 w-3 text-blue-500" aria-hidden="true" />
                {countdownText}
              </span>
            </div>
          )}

          {volumeStats.liveAnomaly && (
            <span
              title="В текущей свече зашёл аномально большой объём по сравнению с обычными свечами"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                volumeStats.liveAnomaly.level === 'extreme'
                  ? 'animate-pulse bg-amber-500 text-slate-950'
                  : volumeStats.liveAnomaly.isBuy
                  ? 'bg-emerald-500/20 text-emerald-700 ring-1 ring-emerald-500/40 dark:text-emerald-300'
                  : 'bg-rose-500/20 text-rose-700 ring-1 ring-rose-500/40 dark:text-rose-300'
              }`}
            >
              <Flame className="h-3 w-3" aria-hidden="true" />
              Объём ×{volumeStats.liveAnomaly.ratio.toFixed(1)} · {formatUsd(volumeStats.liveAnomaly.volume)}{' '}
              {volumeStats.liveAnomaly.isBuy ? '(залив)' : '(слив)'}
            </span>
          )}

          {activePos && (
            <span
              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                activePos.unrealizedPnlUsd >= 0
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              {activePos.side} · {activePos.unrealizedPnlUsd >= 0 ? 'Прибыль +' : 'Убыток −'}$
              {Math.abs(activePos.unrealizedPnlUsd).toFixed(2)} (
              {formatPct(activePos.unrealizedMovePct, 2, true)})
              {activePos.trailingActive
                ? ` · Трейлинг пик +${activePos.peakMovePct.toFixed(2)}%`
                : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!collapsed && (
            <>
              <div className="flex max-w-full items-center overflow-x-auto rounded-md bg-slate-100 p-0.5 dark:bg-[#171F2C]">
                {INTERVALS.map((opt) => {
                  const tfOn = cascadeSettings[opt.value].enabled;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setIntervalVal(opt.value)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                        interval === opt.value
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {tfOn && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-cyan-500"
                          title={`Каскады включены на ${opt.label}`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div
                className="inline-flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-[#171F2C]"
                role="group"
                aria-label="Режим отображения уровней на графике"
              >
                <button
                  type="button"
                  onClick={() => {
                    setStrategyView('spike');
                    setManualMode(null);
                    setCascadePanelOpen(false);
                  }}
                  title="Обычная торговля: чистые уровни и пробой строго 1 свечой"
                  className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                    strategyView === 'spike'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  1 свеча
                </button>
                <button
                  type="button"
                  onClick={() => setStrategyView('cascade_only')}
                  title="Торговля каскадов: структура ZigZag и ручные каскады"
                  className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                    strategyView === 'cascade_only'
                      ? 'bg-cyan-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Каскады
                </button>
              </div>

              {strategyView === 'cascade_only' && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => updateTfCascade(interval, { enabled: !activeTfCfg.enabled })}
                    title={`Включить или скрыть каскады на таймфрейме ${intervalMeta.label}`}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      activeTfCfg.enabled
                        ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-700 dark:border-cyan-400/40 dark:bg-cyan-500/15 dark:text-cyan-300'
                        : 'border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-900 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-400'
                    }`}
                  >
                    <span>Каскады</span>
                    <span className="font-mono text-[10px] opacity-85">
                      {activeTfCfg.enabled
                        ? `${longCascades.length}↑ ${shortCascades.length}↓`
                        : 'выкл'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCascadePanelOpen((v) => !v)}
                    title="Настройка отрисовки каскадов для каждого таймфрейма"
                    aria-label="Настроить каскады по таймфреймам"
                    className={`inline-flex items-center justify-center rounded-md border p-1.5 transition-colors ${
                      cascadePanelOpen
                        ? 'border-blue-500/50 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-300'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="inline-flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setRulerMode((v) => {
                      if (v) {
                        setRuler(null);
                        draggingRulerRef.current = false;
                      } else {
                        setManualMode(null);
                      }
                      return !v;
                    });
                  }}
                  title="Линейка % (также работает через Shift + зажатая кнопка мыши)"
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    rulerMode
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:border-amber-400/50 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-300'
                  }`}
                >
                  <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Линейка</span>
                </button>

                {strategyView === 'cascade_only' && onAddManualCascade && (
                  <button
                    type="button"
                    onClick={() => {
                      setRulerMode(false);
                      setRuler(null);
                      setManualMode((prev) => (prev ? null : 'LONG'));
                      if (lastCandle && !manualPriceInput) {
                        setManualPriceInput(String(Number(lastCandle.close.toPrecision(6))));
                      }
                    }}
                    title="Поставить ручной каскад на графике для авто-торговли"
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      manualMode
                        ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-700 dark:border-cyan-400/50 dark:bg-cyan-500/20 dark:text-cyan-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-300'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+ Каскад</span>
                    {coinManualCascades.length > 0 && (
                      <span className="font-mono text-[10px] opacity-80">
                        {coinManualCascades.length}
                      </span>
                    )}
                  </button>
                )}

                <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-[#243044] dark:bg-[#171F2C]">
                  <button
                    type="button"
                    onClick={zoomOutStep}
                    disabled={!isZoomed}
                    title="Отдалить (или колёсико мыши вниз)"
                    aria-label="Отдалить график"
                    className="rounded p-1 text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-[#243044]"
                  >
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {isZoomed && (
                    <button
                      type="button"
                      onClick={resetZoom}
                      title="Сбросить масштаб (показать все свечи)"
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
                    >
                      {visibleLen}/{totalCandles}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={zoomInStep}
                    disabled={visibleLen <= Math.min(MIN_VISIBLE_CANDLES, totalCandles)}
                    title="Приблизить (или колёсико мыши вверх)"
                    aria-label="Приблизить график"
                    className="rounded p-1 text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-[#243044]"
                  >
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}

          {onQuickTrade && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => onQuickTrade(cleanBase, 'LONG')}
                className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
              >
                <TrendingUp className="h-3 w-3" aria-hidden="true" />
                Long
              </button>
              {market === 'futures' && (
                <button
                  type="button"
                  onClick={() => onQuickTrade(cleanBase, 'SHORT')}
                  className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                >
                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  Short
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Per-timeframe cascade settings panel */}
      {!collapsed && cascadePanelOpen && (
        <div className="border-b border-slate-100 bg-slate-50/75 px-4 py-3 text-xs dark:border-[#1A2230] dark:bg-[#0E141C]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-900 dark:text-white">
                Настройка каскадов по таймфреймам:
              </span>
              <div className="flex items-center rounded-md bg-white p-0.5 shadow-sm ring-1 ring-slate-200 dark:bg-[#171F2C] dark:ring-[#243044]">
                {INTERVALS.map((opt) => {
                  const isActive = editTf === opt.value;
                  const on = cascadeSettings[opt.value].enabled;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setEditTf(opt.value);
                        setIntervalVal(opt.value);
                      }}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                        isActive
                          ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          on ? (isActive ? 'bg-white dark:bg-slate-950' : 'bg-cyan-500') : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => resetTfCascade(editTf)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-300"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Сбросить {INTERVALS.find((x) => x.value === editTf)?.label}
              </button>
              <button
                type="button"
                onClick={() => setCascadePanelOpen(false)}
                aria-label="Закрыть настройки каскадов"
                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-[#1C2636] dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Ближайших уровней (на сторону)
              </span>
              <div className="flex items-center gap-1">
                {[3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => updateTfCascade(editTf, { maxLevels: n })}
                    className={`rounded-md border px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                      editTfCfg.maxLevels === n
                        ? 'border-cyan-500 bg-cyan-500 text-slate-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={6}
                  step={1}
                  value={editTfCfg.maxLevels}
                  onChange={(e) => updateTfCascade(editTf, { maxLevels: Number(e.target.value) })}
                  className="ml-1 w-14 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Чувствительность
              </span>
              <div className="flex items-center rounded-md bg-white p-0.5 ring-1 ring-slate-200 dark:bg-[#171F2C] dark:ring-[#243044]">
                {(
                  [
                    { key: 'fine', label: 'Мелкие' },
                    { key: 'normal', label: 'Средние' },
                    { key: 'major', label: 'Крупные' },
                  ] as Array<{ key: CascadeSensitivity; label: string }>
                ).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => updateTfCascade(editTf, { sensitivity: s.key })}
                    className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      editTfCfg.sensitivity === s.key
                        ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Разворот структуры % (0=авто:{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {structure.effectiveReversalPct.toFixed(2)}%
                </strong>
                )
              </span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.1}
                value={editTfCfg.reversalPct}
                onChange={(e) => updateTfCascade(editTf, { reversalPct: Number(e.target.value) })}
                className="w-28 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  key: 'enabled' as const,
                  label: `Вкл на ${INTERVALS.find((x) => x.value === editTf)?.label}`,
                  activeClass:
                    'border-blue-500/50 bg-blue-500/15 text-blue-700 dark:text-blue-300',
                },
                {
                  key: 'showLong' as const,
                  label: 'ЛОНГ (хаи сверху)',
                  activeClass:
                    'border-cyan-500/50 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
                },
                {
                  key: 'showShort' as const,
                  label: 'ШОРТ (лои снизу)',
                  activeClass:
                    'border-orange-500/50 bg-orange-500/15 text-orange-700 dark:text-orange-300',
                },
                {
                  key: 'showStructure' as const,
                  label: 'Структура',
                  activeClass:
                    'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300',
                },
                {
                  key: 'showLabels' as const,
                  label: 'Подписи',
                  activeClass:
                    'border-slate-400 bg-slate-200 text-slate-900 dark:border-slate-500 dark:bg-[#263246] dark:text-white',
                },
              ].map((t) => {
                const active = editTfCfg[t.key];
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => updateTfCascade(editTf, { [t.key]: !active })}
                    className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? t.activeClass
                        : 'border-slate-200 bg-white text-slate-400 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-500'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
            Бот строит структуру (ZigZag) и берёт только <strong>крупные непробитые хаи и лои</strong> — мелкие откаты внутри движения пропускаются.{' '}
            <strong>Клик по линии</strong> на графике сразу ставит уровень в работу.
          </p>
        </div>
      )}

      {!collapsed && (
        <div className="px-3 py-2">
          {/* Fixed-height single-line OHLC readout (prevents any vertical layout jump/vibration on hover) */}
          <div className="mb-1 flex h-6 items-center gap-x-3 overflow-x-auto overflow-y-hidden whitespace-nowrap px-1 font-mono text-[11px] leading-6 text-slate-500 tabular-nums dark:text-slate-400">
            {inspected && (
              <>
                <span className="shrink-0">
                  {new Date(inspected.time).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
                <span className="shrink-0">O {formatPrice(inspected.open, inspected.close)}</span>
                <span className="shrink-0">H {formatPrice(inspected.high, inspected.close)}</span>
                <span className="shrink-0">L {formatPrice(inspected.low, inspected.close)}</span>
                <span className="shrink-0">C {formatPrice(inspected.close, inspected.close)}</span>
                <span className="inline-flex shrink-0 items-center gap-1">
                  <span>Объём {formatUsd(inspected.volume)}</span>
                  <span
                    aria-hidden={inspectedVolRatio < 2.0}
                    className={`inline-flex h-4 min-w-[44px] items-center justify-center rounded px-1 text-[10px] font-bold leading-none ${
                      inspectedVolRatio < 2.0
                        ? 'invisible'
                        : inspectedVolRatio >= 5.0
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    ×{inspectedVolRatio.toFixed(1)}
                  </span>
                </span>
              </>
            )}
            {rulerMetrics && (
              <span
                className={`inline-flex h-5 shrink-0 items-center gap-1.5 rounded px-1.5 text-[10px] font-bold leading-none ${
                  rulerMetrics.isUp
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                  <Ruler className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {formatPct(rulerMetrics.pct, 2, true)} (
                    {formatSignedPriceDiff(rulerMetrics.diff, rulerMetrics.p1)}) ·{' '}
                    {rulerMetrics.candleSpan} св. ({formatDuration(rulerMetrics.minutes)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setRuler(null)}
                    title="Сбросить линейку (Esc)"
                    className="ml-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              )}
              {levels.length > 0 && (
                <span className="ml-auto flex flex-wrap items-center gap-2 text-[10px]">
                  {levels.map((lv) => (
                    <span key={lv.key} style={{ color: lv.color }} className="font-semibold">
                      {lv.label}: {formatPrice(lv.price, lastCandle?.close ?? lv.price)}
                    </span>
                  ))}
                </span>
              )}
          </div>

          {/* 1-Candle Level Mode Info Bar */}
          {strategyView === 'spike' && candles.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-500/25 bg-blue-50/70 px-3 py-1.5 text-[11px] dark:border-blue-500/30 dark:bg-blue-500/10">
              <div className="flex flex-wrap items-center gap-2 text-blue-900 dark:text-blue-100">
                <span className="font-bold">Обычная · 1 свеча ({intervalMeta.label})</span>
                <div className="inline-flex items-center rounded bg-white/80 p-0.5 ring-1 ring-blue-500/20 dark:bg-[#171F2C] dark:ring-blue-400/25">
                  <button
                    type="button"
                    onClick={() => setChartSingleStyle('quality')}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                      chartSingleStyle === 'quality'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Качеств.
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartSingleStyle('active')}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                      chartSingleStyle === 'active'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Актив. A
                  </button>
                </div>
                <span className="font-mono text-[10px] opacity-85">
                  пробой ≥ {singleCandleMinBreakPct}% → профит = пробой − {singleCandleTpBufferPct}% (фикс. TP) · кач. ≥ {effectiveSingleQuality}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                <span className="text-rose-600 dark:text-rose-300">
                  ↑ Сопр.: {singleCandleLevels.filter((l) => l.side === 'HIGH').length}
                </span>
                <span className="text-emerald-600 dark:text-emerald-300">
                  ↓ Подд.: {singleCandleLevels.filter((l) => l.side === 'LOW').length}
                </span>
                <span className="text-blue-700 dark:text-blue-300">
                  Кружков на истории: {historicalSingleSetups.length}
                </span>
              </div>
            </div>
          )}

          {/* Nearest Unbroken Cascade Levels + One-Click Trade Bar */}
          {strategyView === 'cascade_only' && activeTfCfg.enabled && candles.length > 0 && (() => {
            const unarmedLong = visibleAutoLevels.filter((l) => l.side === 'LONG');
            const unarmedShort = visibleAutoLevels.filter((l) => l.side === 'SHORT');
            return (
              <div className="mb-2 space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-[11px] dark:border-[#1E2736] dark:bg-[#0D131B]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      Ближайшие уровни ({intervalMeta.label}):
                    </span>
                    {onAddManualCascade && (
                      <div className="inline-flex flex-wrap items-center gap-1.5 rounded-md bg-white px-2 py-0.5 font-mono text-[10px] ring-1 ring-slate-200 dark:bg-[#171F2C] dark:ring-[#243044]">
                        <label className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400">
                          <span>Пробой</span>
                          <input
                            type="number"
                            min={0.05}
                            max={50}
                            step={0.1}
                            value={manualTriggerPct}
                            onChange={(e) => setManualTriggerPct(Number(e.target.value))}
                            className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-right font-bold text-slate-900 dark:border-[#2A374C] dark:bg-[#0E141C] dark:text-white"
                          />
                          <span>%</span>
                        </label>
                        <label className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                          <span>TP</span>
                          <input
                            type="number"
                            min={0.05}
                            max={100}
                            step={0.1}
                            value={manualTpPct}
                            onChange={(e) => setManualTpPct(Number(e.target.value))}
                            className="w-11 rounded border border-emerald-400/40 bg-slate-50 px-1 py-0.5 text-right font-bold text-emerald-700 dark:border-emerald-500/35 dark:bg-[#0E141C] dark:text-emerald-300"
                          />
                          <span>%</span>
                        </label>
                        <label className="inline-flex items-center gap-0.5 text-rose-500">
                          <span>SL</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.1}
                            value={manualSlPct}
                            onChange={(e) => setManualSlPct(Number(e.target.value))}
                            className="w-11 rounded border border-rose-400/40 bg-slate-50 px-1 py-0.5 text-right font-bold text-rose-600 dark:border-rose-500/35 dark:bg-[#0E141C] dark:text-rose-300"
                          />
                          <span>%</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {onAddManualCascade && (unarmedLong.length > 0 || unarmedShort.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {unarmedLong.length > 0 && (
                        <button
                          type="button"
                          onClick={() => armAllSide('LONG')}
                          title="Взять в работу все ближайшие ЛОНГ-уровни (пробой вверх → SHORT)"
                          className="rounded border border-cyan-500/50 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-800 hover:bg-cyan-500/25 dark:text-cyan-200"
                        >
                          + Все ЛОНГ ({unarmedLong.length})
                        </button>
                      )}
                      {unarmedShort.length > 0 && (
                        <button
                          type="button"
                          onClick={() => armAllSide('SHORT')}
                          title="Взять в работу все ближайшие ШОРТ-уровни (пробой вниз → LONG)"
                          className="rounded border border-orange-500/50 bg-orange-500/15 px-2 py-0.5 text-[10px] font-bold text-orange-800 hover:bg-orange-500/25 dark:text-orange-200"
                        >
                          + Все ШОРТ ({unarmedShort.length})
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {cascades.length === 0 ? (
                  <div className="text-[11px] text-slate-400">
                    Непробитых уровней структуры сейчас нет — попробуйте «Мелкие» или уменьшить «Разворот %» в настройках.
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {longCascades.map((lv) => {
                      const armed = findArmedForLevel(lv);
                      const active = highlightedCascadeId === lv.id;
                      return (
                        <button
                          key={lv.id}
                          type="button"
                          onMouseEnter={() => setHighlightedCascadeId(lv.id)}
                          onMouseLeave={() => setHighlightedCascadeId(null)}
                          onClick={() => {
                            if (!armed && onAddManualCascade) armAutoLevel(lv);
                          }}
                          title={
                            armed
                              ? 'Этот уровень уже в работе у бота'
                              : `Клик: взять в работу ЛОНГ #${lv.rank} (пробой +${manualTriggerPct}% → SHORT, TP +${manualTpPct}%)`
                          }
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums transition-colors ${
                            armed
                              ? 'border-cyan-500 bg-cyan-500 text-slate-950'
                              : active
                              ? 'border-cyan-500 bg-cyan-500/30 text-cyan-900 dark:text-white'
                              : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-800 hover:bg-cyan-500/25 dark:text-cyan-200'
                          }`}
                        >
                          <span>
                            ЛОНГ #{lv.rank} {formatPrice(lv.price, lastCandle?.close ?? lv.price)} (
                            {formatPct(lv.distancePct, 2, true)})
                          </span>
                          <span className="text-[9px] opacity-80">
                            {armed ? '✓ в работе' : '+ в бот'}
                          </span>
                        </button>
                      );
                    })}
                    {shortCascades.map((lv) => {
                      const armed = findArmedForLevel(lv);
                      const active = highlightedCascadeId === lv.id;
                      return (
                        <button
                          key={lv.id}
                          type="button"
                          onMouseEnter={() => setHighlightedCascadeId(lv.id)}
                          onMouseLeave={() => setHighlightedCascadeId(null)}
                          onClick={() => {
                            if (!armed && onAddManualCascade) armAutoLevel(lv);
                          }}
                          title={
                            armed
                              ? 'Этот уровень уже в работе у бота'
                              : `Клик: взять в работу ШОРТ #${lv.rank} (пробой −${manualTriggerPct}% → LONG, TP +${manualTpPct}%)`
                          }
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums transition-colors ${
                            armed
                              ? 'border-orange-500 bg-orange-500 text-slate-950'
                              : active
                              ? 'border-orange-500 bg-orange-500/30 text-orange-900 dark:text-white'
                              : 'border-orange-500/35 bg-orange-500/10 text-orange-800 hover:bg-orange-500/25 dark:text-orange-200'
                          }`}
                        >
                          <span>
                            ШОРТ #{lv.rank} {formatPrice(lv.price, lastCandle?.close ?? lv.price)} (
                            {formatPct(lv.distancePct, 2, true)})
                          </span>
                          <span className="text-[9px] opacity-80">
                            {armed ? '✓ в работе' : '+ в бот'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {rulerMode && !ruler && (
                  <div className="font-medium text-amber-600 dark:text-amber-400">
                    Линейка: кликните и потяните по графику для замера %
                  </div>
                )}
              </div>
            );
          })()}

          {/* Manual Cascade Placement Bar */}
          {manualMode && onAddManualCascade && (
            <div className="mb-2 flex flex-wrap items-end gap-2.5 rounded-lg border border-cyan-500/35 bg-cyan-50/60 px-3 py-2.5 text-xs dark:border-cyan-500/30 dark:bg-cyan-500/[0.06]">
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Тип каскада
                </span>
                <div className="flex items-center rounded-md bg-white p-0.5 ring-1 ring-slate-200 dark:bg-[#171F2C] dark:ring-[#243044]">
                  <button
                    type="button"
                    onClick={() => setManualMode('LONG')}
                    className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      manualMode === 'LONG'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    ЛОНГ → SHORT
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualMode('SHORT')}
                    className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      manualMode === 'SHORT'
                        ? 'bg-orange-500 text-slate-950'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    ШОРТ → LONG
                  </button>
                </div>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Пробой уровня (%)
                </span>
                <input
                  type="number"
                  min={0.05}
                  max={50}
                  step={0.1}
                  value={manualTriggerPct}
                  onChange={(e) => setManualTriggerPct(Number(e.target.value))}
                  className="w-20 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Тейк-профит (%)
                </span>
                <input
                  type="number"
                  min={0.05}
                  max={100}
                  step={0.1}
                  value={manualTpPct}
                  onChange={(e) => setManualTpPct(Number(e.target.value))}
                  className="w-20 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-semibold text-emerald-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-emerald-400"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Стоп-лосс (%, 0=нет)
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={manualSlPct}
                  onChange={(e) => setManualSlPct(Number(e.target.value))}
                  className="w-20 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-semibold text-rose-700 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-rose-400"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Точная цена (или клик по графику)
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    step="any"
                    value={manualPriceInput}
                    onChange={(e) => setManualPriceInput(e.target.value)}
                    placeholder={lastCandle ? String(lastCandle.close) : '0.00'}
                    className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-semibold text-slate-900 tabular-nums dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const p = Number(manualPriceInput);
                      if (!Number.isFinite(p) || p <= 0) return;
                      void onAddManualCascade({
                        exchange,
                        market,
                        symbol: cleanBase,
                        side: manualMode,
                        price: p,
                        anchorTime: lastCandle?.time ?? Date.now(),
                        triggerPct: manualTriggerPct,
                        takeProfitPct: manualTpPct,
                        stopLossPct: manualSlPct,
                      });
                      setManualMode(null);
                    }}
                    className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 dark:bg-cyan-500 dark:text-slate-950"
                  >
                    Поставить
                  </button>
                </div>
              </label>

              <button
                type="button"
                onClick={() => setManualMode(null)}
                aria-label="Отменить добавление каскада"
                className="ml-auto rounded p-1 text-slate-400 hover:bg-black/10 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>

              <div className="w-full text-[11px] text-slate-600 dark:text-slate-300">
                {manualMode === 'LONG' ? (
                  <>
                    Кликните по уровню на графике: если цена пробьёт его <strong>вверх на +{manualTriggerPct}%</strong>, бот откроет <strong>SHORT</strong> с целью <strong>TP +{manualTpPct}%</strong>.
                  </>
                ) : (
                  <>
                    Кликните по уровню на графике: если цена пробьёт его <strong>вниз на −{manualTriggerPct}%</strong>, бот откроет <strong>LONG</strong> с целью <strong>TP +{manualTpPct}%</strong>.
                  </>
                )}
                {!botRunning && (
                  <span className="ml-2 font-semibold text-amber-600 dark:text-amber-400">
                    (Бот сейчас остановлен — включите «Запустить бота» для авто-входа.)
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Manageable Manual Cascades List (This Coin / All) */}
          {manualCascades.length > 0 && (() => {
            const visibleList =
              cascadeListTab === 'coin' ? coinManualCascades : manualCascades;
            return (
              <div className="mb-2.5 rounded-lg border border-slate-200 bg-slate-50/80 p-2 text-[11px] dark:border-[#1E2736] dark:bg-[#0D131B]">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1">
                    <span className="mr-1 font-semibold text-slate-600 dark:text-slate-300">
                      Ручные каскады:
                    </span>
                    <button
                      type="button"
                      onClick={() => setCascadeListTab('coin')}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        cascadeListTab === 'coin'
                          ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                          : 'bg-white text-slate-600 hover:bg-slate-200 dark:bg-[#171F2C] dark:text-slate-300 dark:hover:bg-[#1F2A3A]'
                      }`}
                    >
                      {cleanBase} ({coinManualCascades.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCascadeListTab('all')}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        cascadeListTab === 'all'
                          ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                          : 'bg-white text-slate-600 hover:bg-slate-200 dark:bg-[#171F2C] dark:text-slate-300 dark:hover:bg-[#1F2A3A]'
                      }`}
                    >
                      Все ({manualCascades.length})
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Линию можно тащить вверх/вниз на графике · точку — влево/вправо
                  </span>
                </div>

                {visibleList.length === 0 ? (
                  <div className="px-1 py-1 text-[11px] text-slate-400">
                    На {cleanBase} ручных каскадов нет. Нажмите «Все», чтобы увидеть остальные ({manualCascades.length}).
                  </div>
                ) : (
                  <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                    {visibleList.map((mc) => {
                      const isLong = mc.side === 'LONG';
                      const isCurrentCoin =
                        mc.exchange === exchange &&
                        mc.market === market &&
                        (mc.symbol === pairSymbol || mc.baseAsset === cleanBase);
                      const curP = isCurrentCoin && lastCandle ? lastCandle.close : mc.price;
                      const movePct =
                        isCurrentCoin && lastCandle && mc.price > 0
                          ? ((lastCandle.close - mc.price) / mc.price) * 100
                          : null;
                      const rowStyle =
                        mc.status === 'triggered'
                          ? 'border-emerald-500/35 bg-emerald-500/8'
                          : mc.status === 'paused'
                          ? 'border-slate-300/70 bg-slate-100/70 opacity-75 dark:border-[#243044] dark:bg-[#131B26]'
                          : isLong
                          ? 'border-cyan-500/40 bg-cyan-500/8'
                          : 'border-orange-500/40 bg-orange-500/8';
                      return (
                        <div
                          key={mc.id}
                          className={`flex flex-wrap items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[10px] tabular-nums ${rowStyle}`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectSymbol?.(mc.baseAsset)}
                            title={
                              isCurrentCoin
                                ? 'Текущая монета'
                                : `Открыть ${mc.baseAsset} на графике`
                            }
                            className={`rounded px-1.5 py-0.5 font-bold ${
                              isCurrentCoin
                                ? 'text-slate-900 dark:text-white'
                                : 'text-cyan-700 underline decoration-dotted hover:bg-cyan-500/10 dark:text-cyan-300'
                            }`}
                          >
                            {mc.baseAsset}
                          </button>

                          <span
                            className={`font-bold ${
                              isLong
                                ? 'text-cyan-700 dark:text-cyan-300'
                                : 'text-orange-700 dark:text-orange-300'
                            }`}
                          >
                            {isLong ? 'ЛОНГ→SHORT' : 'ШОРТ→LONG'}
                          </span>

                          {onUpdateManualCascade ? (
                            <>
                              <label className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400">
                                <span>Ур.</span>
                                <InlineNumInput
                                  value={mc.price}
                                  title="Уровень цены каскада (Enter — сохранить)"
                                  onCommit={(next) =>
                                    void onUpdateManualCascade(mc.id, {
                                      price: Number(next.toPrecision(7)),
                                    })
                                  }
                                  className="w-20 rounded border border-slate-300/80 bg-white px-1 py-0.5 text-right font-mono text-[10px] font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-[#2A374C] dark:bg-[#171F2C] dark:text-white"
                                />
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400">
                                <span>Пр.%</span>
                                <InlineNumInput
                                  value={mc.triggerPct}
                                  min={0.05}
                                  max={50}
                                  title="Пробой в % для открытия сделки"
                                  onCommit={(next) =>
                                    void onUpdateManualCascade(mc.id, { triggerPct: next })
                                  }
                                  className="w-11 rounded border border-slate-300/80 bg-white px-1 py-0.5 text-right font-mono text-[10px] font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-[#2A374C] dark:bg-[#171F2C] dark:text-white"
                                />
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                <span>TP%</span>
                                <InlineNumInput
                                  value={mc.takeProfitPct}
                                  min={0.05}
                                  max={100}
                                  title="Тейк-профит %"
                                  onCommit={(next) =>
                                    void onUpdateManualCascade(mc.id, { takeProfitPct: next })
                                  }
                                  className="w-11 rounded border border-emerald-400/50 bg-white px-1 py-0.5 text-right font-mono text-[10px] font-semibold text-emerald-700 focus:border-emerald-500 focus:outline-none dark:border-emerald-500/35 dark:bg-[#171F2C] dark:text-emerald-300"
                                />
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-rose-500">
                                <span>SL%</span>
                                <InlineNumInput
                                  value={mc.stopLossPct}
                                  min={0}
                                  max={100}
                                  allowZero
                                  title="Стоп-лосс % (0 = без стопа)"
                                  onCommit={(next) =>
                                    void onUpdateManualCascade(mc.id, { stopLossPct: next })
                                  }
                                  className="w-11 rounded border border-rose-400/50 bg-white px-1 py-0.5 text-right font-mono text-[10px] font-semibold text-rose-600 focus:border-rose-500 focus:outline-none dark:border-rose-500/35 dark:bg-[#171F2C] dark:text-rose-300"
                                />
                              </label>
                            </>
                          ) : (
                            <span>
                              {formatPrice(mc.price, curP)} · пробой {mc.triggerPct}% · TP +
                              {mc.takeProfitPct}%
                            </span>
                          )}

                          <span className="ml-auto text-[10px] text-slate-500 dark:text-slate-400">
                            {mc.status === 'triggered'
                              ? 'сработал'
                              : mc.status === 'paused'
                              ? 'пауза'
                              : movePct !== null
                              ? `от цены ${formatPct(movePct, 2, true)}`
                              : `${mc.exchange === 'bybit' ? 'BYB' : 'BIN'} · ${mc.market === 'futures' ? 'FUT' : 'SPOT'}`}
                          </span>

                          {onUpdateManualCascade && (
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateManualCascade(mc.id, {
                                  status: mc.status === 'armed' ? 'paused' : 'armed',
                                })
                              }
                              title={
                                mc.status === 'armed'
                                  ? 'Поставить на паузу'
                                  : 'Активировать снова'
                              }
                              className="rounded border border-slate-300/60 bg-white/70 p-0.5 text-slate-700 hover:bg-slate-200 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200 dark:hover:bg-[#223044]"
                            >
                              {mc.status === 'armed' ? (
                                <Pause className="h-3 w-3" aria-hidden="true" />
                              ) : mc.status === 'triggered' ? (
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Play className="h-3 w-3" aria-hidden="true" />
                              )}
                            </button>
                          )}
                          {onDeleteManualCascade && (
                            <button
                              type="button"
                              onClick={() => void onDeleteManualCascade(mc.id)}
                              title="Удалить ручной каскад"
                              className="rounded border border-rose-400/40 bg-white/70 p-0.5 text-rose-600 hover:bg-rose-500/20 dark:bg-[#171F2C]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {loading && !candles.length ? (
            <div className="flex h-[240px] items-center justify-center text-xs text-slate-400 sm:h-[320px]">
              Загружаем свечи {cleanBase}/USDT с {exName}…
            </div>
          ) : !geom ? (
            <div className="flex h-[240px] items-center justify-center text-xs text-slate-400 sm:h-[320px]">
              Нет данных свечей для {cleanBase}/USDT.
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              className="h-[240px] w-full select-none sm:h-[340px]"
              onMouseLeave={() => {
                setHoverIdx(null);
                setHoverPrice(null);
              }}
            >
              <defs>
                <clipPath id={clipId}>
                  <rect x={PAD_LEFT} y={PAD_TOP} width={geom.plotW} height={geom.plotH} />
                </clipPath>
              </defs>

              {/* Horizontal price gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = PAD_TOP + t * geom.plotH;
                const price = geom.maxP - t * (geom.maxP - geom.minP);
                return (
                  <g key={t}>
                    <line
                      x1={PAD_LEFT}
                      x2={CHART_W - PAD_RIGHT}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      className="text-slate-200 dark:text-[#1D2736]"
                      strokeWidth={1}
                    />
                    <text
                      x={CHART_W - PAD_RIGHT + 6}
                      y={y + 3.5}
                      fontSize={10}
                      fontFamily="JetBrains Mono, monospace"
                      className="fill-slate-400"
                    >
                      {formatPrice(price, lastCandle?.close ?? price)}
                    </text>
                  </g>
                );
              })}

              {/* Clipped plot area: volume, candles, structure, auto-levels, markers */}
              <g clipPath={`url(#${clipId})`}>
              {/* Volume bars with anomaly highlights */}
              {candles.slice(viewStart, viewEnd).map((c, localIdx) => {
                const idx = viewStart + localIdx;
                const x = geom.xAt(idx);
                const h = (c.volume / geom.maxVol) * VOL_HEIGHT;
                const up = c.close >= c.open;
                const volLevel = volumeStats.levels[idx] ?? 'normal';
                const ratio = volumeStats.ratios[idx] ?? 1;
                const yTop = CHART_H - PAD_BOTTOM - h;
                const barFill =
                  volLevel === 'extreme'
                    ? '#f59e0b'
                    : volLevel === 'spike'
                    ? up
                      ? 'rgba(16,185,129,0.72)'
                      : 'rgba(244,63,94,0.72)'
                    : up
                    ? 'rgba(16,185,129,0.22)'
                    : 'rgba(244,63,94,0.22)';
                return (
                  <g key={`v-${c.time}`}>
                    {volLevel === 'extreme' && (
                      <rect
                        x={x - geom.candleW / 2 - 1}
                        y={PAD_TOP}
                        width={geom.candleW + 2}
                        height={geom.plotH}
                        fill="rgba(245,158,11,0.07)"
                        pointerEvents="none"
                      />
                    )}
                    <rect
                      x={x - geom.candleW / 2}
                      y={yTop}
                      width={geom.candleW}
                      height={Math.max(1, h)}
                      fill={barFill}
                    />
                    {volLevel !== 'normal' && (
                      <g pointerEvents="none">
                        <circle
                          cx={x}
                          cy={Math.max(PAD_TOP + 6, yTop - 4)}
                          r={volLevel === 'extreme' ? 2.6 : 1.9}
                          fill={volLevel === 'extreme' ? '#f59e0b' : up ? '#10b981' : '#f43f5e'}
                        />
                        {volLevel === 'extreme' && (
                          <text
                            x={x}
                            y={Math.max(PAD_TOP + 12, yTop - 9)}
                            textAnchor="middle"
                            fontSize={8}
                            fontWeight={800}
                            fontFamily="JetBrains Mono, monospace"
                            fill="#f59e0b"
                          >
                            ×{ratio.toFixed(1)}
                          </text>
                        )}
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Candlesticks */}
              {candles.slice(viewStart, viewEnd).map((c, localIdx) => {
                const idx = viewStart + localIdx;
                const x = geom.xAt(idx);
                const up = c.close >= c.open;
                const color = up ? '#10b981' : '#f43f5e';
                const yHigh = geom.yAt(c.high);
                const yLow = geom.yAt(c.low);
                const yOpen = geom.yAt(c.open);
                const yClose = geom.yAt(c.close);
                const bodyTop = Math.min(yOpen, yClose);
                const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));

                return (
                  <g key={c.time}>
                    <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1.1} />
                    <rect
                      x={x - geom.candleW / 2}
                      y={bodyTop}
                      width={geom.candleW}
                      height={bodyH}
                      fill={color}
                      rx={0.5}
                    />
                  </g>
                );
              })}

              {/* Single-Candle Quality Horizontal Levels + Breakout Rings (Обычная торговля) */}
              {strategyView === 'spike' && (
                <g pointerEvents="none">
                  {/* Historical 1-candle breakout setups with circular highlight rings, entry dot & TP dash */}
                  {historicalSingleSetups.map((hs) => {
                    const isHigh = hs.side === 'HIGH';
                    const color = isHigh ? '#f43f5e' : '#10b981';
                    const xStart = geom.xAt(Math.max(0, hs.levelIndex));
                    const xBar = geom.xAt(hs.candleIndex);
                    const yLv = geom.yAt(hs.levelPrice);
                    const yExt = geom.yAt(hs.extremePrice);
                    const yTp = geom.yAt(hs.tpPrice);
                    const cy = (yLv + yExt) / 2;
                    const ry = Math.max(8, Math.abs(yExt - yLv) / 2 + 4);
                    return (
                      <g key={hs.id} opacity={0.9}>
                        <line
                          x1={xStart}
                          x2={xBar + 12}
                          y1={yLv}
                          y2={yLv}
                          stroke={color}
                          strokeWidth={1.3}
                          strokeDasharray="4 3"
                          opacity={0.78}
                        />
                        <line
                          x1={xBar - 5}
                          x2={xBar + 14}
                          y1={yTp}
                          y2={yTp}
                          stroke="#2563eb"
                          strokeWidth={1.8}
                        />
                        <ellipse
                          cx={xBar}
                          cy={cy}
                          rx={8}
                          ry={ry}
                          fill={isHigh ? 'rgba(244,63,94,0.10)' : 'rgba(16,185,129,0.10)'}
                          stroke={color}
                          strokeWidth={1.8}
                        />
                        <circle
                          cx={xBar}
                          cy={yExt}
                          r={3}
                          fill={color}
                          stroke="#ffffff"
                          strokeWidth={1.1}
                        />
                      </g>
                    );
                  })}

                  {/* Active quality horizontal levels (thickness reflects quality score) */}
                  {singleCandleLevels.map((lv) => {
                    const isHigh = lv.side === 'HIGH';
                    const color = isHigh ? '#f43f5e' : '#10b981';
                    const x1 = geom.xAt(lv.index);
                    const y = geom.yAt(lv.price);
                    const strokeW = lv.quality >= 75 ? 2.2 : lv.quality >= 60 ? 1.7 : 1.3;
                    const labelText = `${isHigh ? 'СОПР.' : 'ПОДД.'}${lv.structureBacked ? ' · стр.' : ''} · кач. ${lv.quality} · ×${lv.touches}`;
                    const labelW = Math.min(210, labelText.length * 5.6 + 12);
                    return (
                      <g key={lv.id} opacity={0.92}>
                        <line
                          x1={x1}
                          x2={CHART_W - PAD_RIGHT}
                          y1={y}
                          y2={y}
                          stroke={color}
                          strokeWidth={strokeW}
                        />
                        <circle
                          cx={x1}
                          cy={y}
                          r={3}
                          fill={color}
                          stroke="#ffffff"
                          strokeWidth={1}
                        />
                        <rect
                          x={CHART_W - PAD_RIGHT - labelW - 4}
                          y={y - 16}
                          width={labelW}
                          height={13}
                          rx={3}
                          fill={color}
                          opacity={0.9}
                        />
                        <text
                          x={CHART_W - PAD_RIGHT - labelW + 2}
                          y={y - 6.5}
                          fontSize={8.5}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#ffffff"
                        >
                          {labelText}
                        </text>
                      </g>
                    );
                  })}

                  {/* Live active 1-candle breakout part highlight + TP-before-level dashed line */}
                  {liveSingleBreakouts.slice(0, 1).map((m) => {
                    const xLive = geom.xAt(candles.length - 1);
                    const yLv = geom.yAt(m.level.price);
                    const yEntry = geom.yAt(m.entryPrice);
                    const yTp = geom.yAt(m.tpPrice);
                    const top = Math.min(yLv, yEntry);
                    const h = Math.max(2, Math.abs(yEntry - yLv));
                    const isShort = m.tradeSide === 'SHORT';
                    const color = isShort ? '#f43f5e' : '#10b981';
                    return (
                      <g key={`live-sc-${m.level.id}`}>
                        <rect
                          x={xLive - 14}
                          y={top}
                          width={CHART_W - PAD_RIGHT - (xLive - 14)}
                          height={h}
                          fill={isShort ? 'rgba(244,63,94,0.16)' : 'rgba(16,185,129,0.16)'}
                        />
                        <line
                          x1={Math.max(PAD_LEFT, xLive - 40)}
                          x2={CHART_W - PAD_RIGHT}
                          y1={yTp}
                          y2={yTp}
                          stroke="#2563eb"
                          strokeWidth={1.6}
                          strokeDasharray="4 2"
                        />
                        <text
                          x={CHART_W - PAD_RIGHT - 6}
                          y={isShort ? yTp - 4 : yTp + 10}
                          textAnchor="end"
                          fontSize={9}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#2563eb"
                        >
                          TP {formatPrice(m.tpPrice, m.entryPrice)} (+{m.expectedTpPct.toFixed(2)}%)
                        </text>
                        <circle
                          cx={xLive}
                          cy={top + h / 2}
                          r={Math.max(7, h / 2 + 3)}
                          fill="none"
                          stroke={color}
                          strokeWidth={2}
                        />
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Optional ZigZag Market Structure Line */}
              {strategyView === 'cascade_only' &&
                activeTfCfg.enabled &&
                activeTfCfg.showStructure &&
                structure.zigzag.length >= 2 && (
                  <g pointerEvents="none" opacity={0.62}>
                    <polyline
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth={1.6}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={structure.zigzag
                        .map((p) => `${geom.xAt(p.index)},${geom.yAt(p.price)}`)
                        .join(' ')}
                    />
                    {structure.zigzag.map((p) => (
                      <circle
                        key={`zz-${p.time}-${p.type}`}
                        cx={geom.xAt(p.index)}
                        cy={geom.yAt(p.price)}
                        r={p.confirmed ? 2.4 : 2}
                        fill={p.confirmed ? '#f59e0b' : 'transparent'}
                        stroke="#f59e0b"
                        strokeWidth={1.2}
                      />
                    ))}
                  </g>
                )}

              {/* Clean Unbroken Swing Levels (extending from exact wick candle to the right) */}
              {strategyView === 'cascade_only' && visibleAutoLevels.map((lv) => {
                const isLong = lv.side === 'LONG';
                const color = isLong ? LONG_CASCADE_COLOR : SHORT_CASCADE_COLOR;
                const isHighlighted = highlightedCascadeId === lv.id;
                const x1 = geom.xAt(lv.index);
                const y = geom.yAt(lv.price);
                const labelY = cascadeLabelPositions.get(lv.id);
                const tagText = `${isLong ? 'ЛОНГ' : 'ШОРТ'} #${lv.rank} ${formatPct(lv.distancePct, 2, true)}${isHighlighted && onAddManualCascade ? ' · клик в бот' : ''}`;
                const tagW = Math.min(185, tagText.length * 5.7 + 12);

                return (
                  <g
                    key={`al-${lv.id}`}
                    opacity={isHighlighted ? 1 : 0.88}
                    pointerEvents="none"
                  >
                    <line
                      x1={x1}
                      x2={CHART_W - PAD_RIGHT}
                      y1={y}
                      y2={y}
                      stroke={color}
                      strokeWidth={isHighlighted ? 2.2 : 1.5}
                    />
                    <circle
                      cx={x1}
                      cy={y}
                      r={isHighlighted ? 4.2 : 3}
                      fill={color}
                      stroke="#ffffff"
                      strokeWidth={1}
                    />
                    {activeTfCfg.showLabels && labelY !== undefined && (
                      <g>
                        <rect
                          x={CHART_W - PAD_RIGHT - tagW - 4}
                          y={labelY - 7.5}
                          width={tagW}
                          height={15}
                          rx={3}
                          fill={color}
                          opacity={isHighlighted ? 1 : 0.9}
                        />
                        <text
                          x={CHART_W - PAD_RIGHT - tagW + 2}
                          y={labelY + 3}
                          fontSize={8.8}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#0f172a"
                        >
                          {tagText}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Translucent live profit/loss zone between entry and current price */}
              {activePos && lastCandle && (() => {
                const yEntry = geom.yAt(activePos.entryPrice);
                const yNow = geom.yAt(lastCandle.close);
                const top = Math.min(yEntry, yNow);
                const height = Math.max(1, Math.abs(yNow - yEntry));
                const isProfit = activePos.unrealizedPnlUsd >= 0;
                return (
                  <rect
                    x={PAD_LEFT}
                    y={top}
                    width={geom.plotW}
                    height={height}
                    fill={isProfit ? 'rgba(16,185,129,0.09)' : 'rgba(244,63,94,0.09)'}
                  />
                );
              })()}
              </g>

              {/* Live price dashed line + countdown timer badge */}
              {lastCandle && (() => {
                const yNow = geom.yAt(lastCandle.close);
                return (
                  <g>
                    <line
                      x1={PAD_LEFT}
                      x2={CHART_W - PAD_RIGHT}
                      y1={yNow}
                      y2={yNow}
                      stroke="#64748b"
                      strokeDasharray="2 3"
                      strokeWidth={1}
                    />
                    <rect
                      x={CHART_W - PAD_RIGHT + 2}
                      y={yNow - 8}
                      width={PAD_RIGHT - 4}
                      height={16}
                      rx={3}
                      fill="#334155"
                    />
                    <text
                      x={CHART_W - PAD_RIGHT + 6}
                      y={yNow + 3.5}
                      fontSize={9.5}
                      fontWeight={700}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#f8fafc"
                    >
                      {formatPrice(lastCandle.close, lastCandle.close)}
                    </text>
                    <rect
                      x={CHART_W - PAD_RIGHT + 2}
                      y={yNow + 9}
                      width={PAD_RIGHT - 4}
                      height={13}
                      rx={2.5}
                      fill={remainingSec <= 10 ? '#0284c7' : '#1e293b'}
                    />
                    <text
                      x={CHART_W - PAD_RIGHT + 6}
                      y={yNow + 18.5}
                      fontSize={8.5}
                      fontWeight={700}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#e2e8f0"
                    >
                      {countdownText}
                    </text>
                  </g>
                );
              })()}

              {/* Position Entry / TP / Trailing / SL lines */}
              {levels.map((lv) => {
                const y = geom.yAt(lv.price);
                return (
                  <g key={lv.key}>
                    <line
                      x1={PAD_LEFT}
                      x2={CHART_W - PAD_RIGHT}
                      y1={y}
                      y2={y}
                      stroke={lv.color}
                      strokeDasharray={lv.dash}
                      strokeWidth={1.4}
                    />
                    <rect
                      x={PAD_LEFT + 4}
                      y={y - 13}
                      width={Math.min(130, lv.label.length * 6.5 + 10)}
                      height={14}
                      rx={3}
                      fill={lv.color}
                      opacity={0.92}
                    />
                    <text
                      x={PAD_LEFT + 9}
                      y={y - 3}
                      fontSize={9}
                      fontWeight={700}
                      fontFamily="Manrope, sans-serif"
                      fill="#ffffff"
                    >
                      {lv.label}
                    </text>
                    <rect
                      x={CHART_W - PAD_RIGHT + 2}
                      y={y - 8}
                      width={PAD_RIGHT - 4}
                      height={16}
                      rx={3}
                      fill={lv.color}
                    />
                    <text
                      x={CHART_W - PAD_RIGHT + 6}
                      y={y + 3.5}
                      fontSize={9.5}
                      fontWeight={700}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#ffffff"
                    >
                      {formatPrice(lv.price, lastCandle?.close ?? lv.price)}
                    </text>
                  </g>
                );
              })}

              {/* User-placed Manual Tradable Cascade Levels + Trigger Zones (anchored right-only from placement candle) */}
              {strategyView === 'cascade_only' && coinManualCascades.map((mc) => {
                const isDragging = dragCascade?.id === mc.id;
                const activePrice = isDragging ? dragCascade.price : mc.price;
                const activeAnchor = isDragging ? dragCascade.anchorTime : mc.anchorTime;
                const isLong = mc.side === 'LONG';
                const color = isLong ? LONG_CASCADE_COLOR : SHORT_CASCADE_COLOR;
                const triggerPrice = isLong
                  ? activePrice * (1 + mc.triggerPct / 100)
                  : activePrice * (1 - mc.triggerPct / 100);
                const rawXStart = getManualAnchorX(mc, activeAnchor);
                const xStart = Math.max(PAD_LEFT, Math.min(CHART_W - PAD_RIGHT, rawXStart));
                const anchorInView = rawXStart >= PAD_LEFT - 2 && rawXStart <= CHART_W - PAD_RIGHT + 2;
                const spanW = Math.max(0, CHART_W - PAD_RIGHT - xStart);
                const yLevel = geom.yAt(activePrice);
                const yTrig = geom.yAt(triggerPrice);
                const zoneTop = Math.min(yLevel, yTrig);
                const zoneH = Math.max(2, Math.abs(yTrig - yLevel));
                const opacity = isDragging ? 1 : mc.status === 'armed' ? 0.95 : 0.42;
                const levelLabel = `РУЧ. ${isLong ? 'ЛОНГ' : 'ШОРТ'} · ${formatPrice(activePrice, lastCandle?.close ?? activePrice)}`;
                const trigLabel = `Вход ${isLong ? 'SHORT' : 'LONG'} (${isLong ? '+' : '−'}${mc.triggerPct}%) · TP +${mc.takeProfitPct}%`;
                const lvlVisible = yLevel >= PAD_TOP - 8 && yLevel <= PAD_TOP + geom.plotH + 8;
                const trigVisible = yTrig >= PAD_TOP - 8 && yTrig <= PAD_TOP + geom.plotH + 8;
                const lvlTagW = Math.min(185, levelLabel.length * 5.9 + 12);
                const trigTagW = Math.min(205, trigLabel.length * 5.7 + 12);
                const lvlTagX = Math.min(xStart + 8, Math.max(PAD_LEFT + 4, CHART_W - PAD_RIGHT - lvlTagW - 4));
                const trigTagX = Math.min(xStart + 8, Math.max(PAD_LEFT + 4, CHART_W - PAD_RIGHT - trigTagW - 4));

                return (
                  <g key={`mc-svg-${mc.id}`} opacity={opacity} pointerEvents="none">
                    <rect
                      x={xStart}
                      y={Math.max(PAD_TOP, zoneTop)}
                      width={spanW}
                      height={Math.max(0, Math.min(PAD_TOP + geom.plotH, zoneTop + zoneH) - Math.max(PAD_TOP, zoneTop))}
                      fill={color}
                      opacity={isDragging ? 0.2 : mc.status === 'armed' ? 0.12 : 0.05}
                    />
                    {lvlVisible && (
                      <>
                        <line
                          x1={xStart}
                          x2={CHART_W - PAD_RIGHT}
                          y1={yLevel}
                          y2={yLevel}
                          stroke={color}
                          strokeWidth={isDragging ? 2.6 : 2}
                        />
                        {/* Draggable anchor dot at placement candle */}
                        {anchorInView && (
                          <circle
                            cx={xStart}
                            cy={yLevel}
                            r={isDragging ? 6.5 : 4.8}
                            fill={color}
                            stroke="#ffffff"
                            strokeWidth={1.6}
                          />
                        )}
                        <rect
                          x={lvlTagX}
                          y={yLevel - 16}
                          width={lvlTagW}
                          height={14}
                          rx={3}
                          fill={color}
                        />
                        <text
                          x={lvlTagX + 6}
                          y={yLevel - 6}
                          fontSize={8.8}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#0f172a"
                        >
                          {levelLabel}
                        </text>
                        {/* Right-axis price pill */}
                        <rect
                          x={CHART_W - PAD_RIGHT + 2}
                          y={yLevel - 8}
                          width={PAD_RIGHT - 4}
                          height={16}
                          rx={3}
                          fill={color}
                        />
                        <text
                          x={CHART_W - PAD_RIGHT + 6}
                          y={yLevel + 3.5}
                          fontSize={9.2}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#0f172a"
                        >
                          {formatPrice(activePrice, lastCandle?.close ?? activePrice)}
                        </text>
                      </>
                    )}
                    {trigVisible && (
                      <>
                        <line
                          x1={xStart}
                          x2={CHART_W - PAD_RIGHT}
                          y1={yTrig}
                          y2={yTrig}
                          stroke={color}
                          strokeDasharray="6 3"
                          strokeWidth={1.3}
                        />
                        <rect
                          x={trigTagX}
                          y={isLong ? yTrig - 14 : yTrig + 2}
                          width={trigTagW}
                          height={13}
                          rx={3}
                          fill="#0f172a"
                          opacity={0.85}
                        />
                        <text
                          x={trigTagX + 6}
                          y={isLong ? yTrig - 4.5 : yTrig + 11.5}
                          fontSize={8.5}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                          fill={color}
                        >
                          {trigLabel}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {/* Ghost preview line when placing manual cascade (anchored from hovered candle to the right) */}
              {manualMode && hoverPrice !== null && hoverPrice > 0 && (() => {
                const isLong = manualMode === 'LONG';
                const color = isLong ? LONG_CASCADE_COLOR : SHORT_CASCADE_COLOR;
                const trigP = isLong
                  ? hoverPrice * (1 + manualTriggerPct / 100)
                  : hoverPrice * (1 - manualTriggerPct / 100);
                const xStart = hoverIdx !== null ? geom.xAt(hoverIdx) : PAD_LEFT;
                const spanW = Math.max(0, CHART_W - PAD_RIGHT - xStart);
                const yL = geom.yAt(hoverPrice);
                const yT = geom.yAt(trigP);
                return (
                  <g pointerEvents="none">
                    <rect
                      x={xStart}
                      y={Math.max(PAD_TOP, Math.min(yL, yT))}
                      width={spanW}
                      height={Math.max(1, Math.abs(yT - yL))}
                      fill={color}
                      opacity={0.14}
                    />
                    <line
                      x1={xStart}
                      x2={CHART_W - PAD_RIGHT}
                      y1={yL}
                      y2={yL}
                      stroke={color}
                      strokeWidth={1.8}
                      strokeDasharray="4 2"
                    />
                    <circle
                      cx={xStart}
                      cy={yL}
                      r={4.5}
                      fill={color}
                      stroke="#ffffff"
                      strokeWidth={1.4}
                    />
                    <line
                      x1={xStart}
                      x2={CHART_W - PAD_RIGHT}
                      y1={yT}
                      y2={yT}
                      stroke={color}
                      strokeWidth={1.2}
                      strokeDasharray="2 3"
                    />
                  </g>
                );
              })()}

              {/* Open position entry marker */}
              {activePos &&
                (() => {
                  const idx = geom.findCandleIdx(activePos.openedAt);
                  if (idx < viewStart || idx >= viewEnd) return null;
                  const x = geom.xAt(idx);
                  const y = geom.yAt(activePos.entryPrice);
                  const isLong = activePos.side === 'LONG';
                  return (
                    <polygon
                      points={
                        isLong
                          ? `${x},${y - 7} ${x - 6},${y + 5} ${x + 6},${y + 5}`
                          : `${x},${y + 7} ${x - 6},${y - 5} ${x + 6},${y - 5}`
                      }
                      fill={isLong ? '#10b981' : '#f43f5e'}
                      stroke="#ffffff"
                      strokeWidth={1.2}
                    />
                  );
                })()}

              {/* DCA averaging fill markers */}
              {activePos &&
                (activePos.entries ?? []).slice(1).map((fill, i) => {
                  const idx = geom.findCandleIdx(fill.time);
                  if (idx < viewStart || idx >= viewEnd) return null;
                  const x = geom.xAt(idx);
                  const y = geom.yAt(fill.price);
                  return (
                    <polygon
                      key={`dca-${fill.time}-${i}`}
                      points={`${x},${y - 5.5} ${x + 5.5},${y} ${x},${y + 5.5} ${x - 5.5},${y}`}
                      fill="#8b5cf6"
                      stroke="#ffffff"
                      strokeWidth={1.1}
                    />
                  );
                })}

              {/* Historical trade entry & exit markers */}
              {coinHistory.slice(0, 18).map((trade) => {
                const entryIdx = geom.findCandleIdx(trade.openedAt);
                const exitIdx = geom.findCandleIdx(trade.closedAt);
                return (
                  <g key={trade.id}>
                    {entryIdx >= viewStart && entryIdx < viewEnd && (
                      <circle
                        cx={geom.xAt(entryIdx)}
                        cy={geom.yAt(trade.entryPrice)}
                        r={3.5}
                        fill={trade.side === 'LONG' ? '#10b981' : '#f43f5e'}
                        stroke="#ffffff"
                        strokeWidth={1}
                      />
                    )}
                    {exitIdx >= viewStart && exitIdx < viewEnd && (
                      <circle
                        cx={geom.xAt(exitIdx)}
                        cy={geom.yAt(trade.exitPrice)}
                        r={4}
                        fill="none"
                        stroke={trade.netPnlUsd >= 0 ? '#10b981' : '#f43f5e'}
                        strokeWidth={2}
                      />
                    )}
                  </g>
                );
              })}

              {/* Interactive Ruler (% Measure Overlay) */}
              {rulerMetrics && (() => {
                const rx = Math.min(rulerMetrics.x1, rulerMetrics.x2);
                const rw = Math.max(1, Math.abs(rulerMetrics.x2 - rulerMetrics.x1));
                const ry = Math.min(rulerMetrics.y1, rulerMetrics.y2);
                const rh = Math.max(1, Math.abs(rulerMetrics.y2 - rulerMetrics.y1));
                const stroke = rulerMetrics.isUp ? '#10b981' : '#f43f5e';
                const fill = rulerMetrics.isUp ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.14)';
                const line1 = `${formatPct(rulerMetrics.pct, 2, true)} (${formatSignedPriceDiff(rulerMetrics.diff, rulerMetrics.p1)})`;
                const line2 = `${rulerMetrics.candleSpan} св. · ${formatDuration(rulerMetrics.minutes)}`;
                const boxW = Math.max(118, Math.max(line1.length * 6.3, line2.length * 6.1) + 16);
                const boxH = 34;
                const midX = (rulerMetrics.x1 + rulerMetrics.x2) / 2;
                const bx = Math.max(
                  PAD_LEFT + 4,
                  Math.min(CHART_W - PAD_RIGHT - boxW - 4, midX - boxW / 2)
                );
                const by =
                  ry - boxH - 8 >= PAD_TOP
                    ? ry - boxH - 8
                    : Math.min(PAD_TOP + geom.plotH - boxH - 4, ry + rh + 8);

                return (
                  <g pointerEvents="none">
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={1.2}
                      strokeDasharray="4 3"
                    />
                    <line
                      x1={rulerMetrics.x1}
                      y1={rulerMetrics.y1}
                      x2={rulerMetrics.x2}
                      y2={rulerMetrics.y2}
                      stroke={stroke}
                      strokeWidth={1.6}
                    />
                    <circle
                      cx={rulerMetrics.x1}
                      cy={rulerMetrics.y1}
                      r={3.5}
                      fill={stroke}
                      stroke="#ffffff"
                      strokeWidth={1.2}
                    />
                    <circle
                      cx={rulerMetrics.x2}
                      cy={rulerMetrics.y2}
                      r={3.5}
                      fill={stroke}
                      stroke="#ffffff"
                      strokeWidth={1.2}
                    />
                    <rect
                      x={bx}
                      y={by}
                      width={boxW}
                      height={boxH}
                      rx={5}
                      fill={stroke}
                      opacity={0.95}
                    />
                    <text
                      x={bx + boxW / 2}
                      y={by + 14}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={700}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#ffffff"
                    >
                      {line1}
                    </text>
                    <text
                      x={bx + boxW / 2}
                      y={by + 27}
                      textAnchor="middle"
                      fontSize={9.2}
                      fontWeight={600}
                      fontFamily="JetBrains Mono, monospace"
                      fill="rgba(255,255,255,0.92)"
                    >
                      {line2}
                    </text>
                  </g>
                );
              })()}

              {/* Crosshair (vertical + horizontal price readout) */}
              {hoverIdx !== null && candles[hoverIdx] && (
                <g pointerEvents="none">
                  <line
                    x1={geom.xAt(hoverIdx)}
                    x2={geom.xAt(hoverIdx)}
                    y1={PAD_TOP}
                    y2={CHART_H - PAD_BOTTOM}
                    stroke="#94a3b8"
                    strokeDasharray="3 3"
                    strokeWidth={1}
                  />
                  {hoverPrice !== null && (
                    <>
                      <line
                        x1={PAD_LEFT}
                        x2={CHART_W - PAD_RIGHT}
                        y1={geom.yAt(hoverPrice)}
                        y2={geom.yAt(hoverPrice)}
                        stroke="#94a3b8"
                        strokeDasharray="3 3"
                        strokeWidth={0.9}
                        opacity={0.7}
                      />
                      <rect
                        x={CHART_W - PAD_RIGHT + 2}
                        y={geom.yAt(hoverPrice) - 8}
                        width={PAD_RIGHT - 4}
                        height={16}
                        rx={3}
                        fill="#475569"
                      />
                      <text
                        x={CHART_W - PAD_RIGHT + 6}
                        y={geom.yAt(hoverPrice) + 3.5}
                        fontSize={9.2}
                        fontWeight={600}
                        fontFamily="JetBrains Mono, monospace"
                        fill="#f8fafc"
                      >
                        {formatPrice(hoverPrice, lastCandle?.close ?? hoverPrice)}
                      </text>
                    </>
                  )}
                </g>
              )}

              {/* X-axis timestamps */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const span = Math.max(0, viewEnd - 1 - viewStart);
                const idx = Math.min(candles.length - 1, viewStart + Math.round(t * span));
                const c = candles[idx];
                if (!c) return null;
                return (
                  <text
                    key={`t-${t}`}
                    x={geom.xAt(idx)}
                    y={CHART_H - 8}
                    textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                    fontSize={10}
                    fontFamily="JetBrains Mono, monospace"
                    className="fill-slate-400"
                  >
                    {new Date(c.time).toLocaleTimeString('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </text>
                );
              })}

              {/* Interactive Hover / Ruler / Manual Cascade / Pan capture overlay */}
              <rect
                x={PAD_LEFT}
                y={PAD_TOP}
                width={geom.plotW}
                height={geom.plotH}
                fill="transparent"
                className={
                  rulerMode || manualMode
                    ? 'cursor-crosshair'
                    : isPanning
                    ? 'cursor-grabbing'
                    : dragCascade
                    ? dragCascade.mode === 'anchor'
                      ? 'cursor-grabbing'
                      : 'cursor-ns-resize'
                    : hoverTarget === 'anchor'
                    ? 'cursor-grab'
                    : hoverTarget === 'line'
                    ? 'cursor-ns-resize'
                    : hoverTarget === 'auto'
                    ? 'cursor-pointer'
                    : isZoomed
                    ? 'cursor-grab'
                    : 'cursor-default'
                }
                onMouseDown={handleOverlayMouseDown}
                onMouseMove={handleOverlayMouseMove}
                onMouseUp={handleOverlayMouseUp}
                onDoubleClick={resetZoom}
              />
            </svg>
          )}
        </div>
      )}
    </section>
  );
}
