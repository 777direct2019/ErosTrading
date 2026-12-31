import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AlertLogEntry,
  MarketSnapshot,
  SpreadHistoryPoint,
  UserSettings,
} from '../types/market';
import { playSpreadAlertSound } from '../utils/sound';
import { computeSpreadOpportunities } from '../utils/spreadMath';

export type ConnectionState = 'connecting' | 'live' | 'paused' | 'error';

const MAX_HISTORY_POINTS = 260;
const MAX_ALERT_ENTRIES = 60;

export function useOrderBooks(settings: UserSettings) {
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [isPaused, setIsPaused] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<SpreadHistoryPoint[]>([]);
  const [alerts, setAlerts] = useState<AlertLogEntry[]>([]);
  const [activeToast, setActiveToast] = useState<AlertLogEntry | null>(null);

  const lastAlertAtRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const exchangesQuery = useMemo(
    () => settings.enabledExchanges.slice().sort().join(','),
    [settings.enabledExchanges]
  );

  const handleSnapshot = useCallback((next: MarketSnapshot) => {
    setSnapshot(next);
    setConnectionState('live');
    setErrorMessage(null);

    const s = settingsRef.current;
    const { best, opportunities } = computeSpreadOpportunities(next.books, s.exchangeFees, {
      normalizeUsdToUsdt: false,
      usdtUsdRate: 1.0,
      includeUsdExchanges: true,
    });

    if (best) {
      const pairPcts: Record<string, number> = {};
      for (const opp of opportunities) {
        pairPcts[`${opp.buyExchange}->${opp.sellExchange}`] = s.chartShowNet
          ? opp.netPct
          : opp.grossPct;
      }

      const point: SpreadHistoryPoint = {
        time: next.timestamp,
        grossPct: best.grossPct,
        netPct: best.netPct,
        buyExchange: best.buyExchange,
        sellExchange: best.sellExchange,
        buyPrice: best.buyPrice,
        sellPrice: best.sellPrice,
        pairPcts,
      };

      setHistory((prev) => {
        const updated = [...prev, point];
        return updated.length > MAX_HISTORY_POINTS
          ? updated.slice(updated.length - MAX_HISTORY_POINTS)
          : updated;
      });

      const metricValue = s.alertUseNet ? best.netPct : best.grossPct;
      const now = Date.now();
      if (
        s.alertEnabled &&
        metricValue >= s.alertThresholdPct &&
        now - lastAlertAtRef.current >= s.alertCooldownSec * 1000
      ) {
        lastAlertAtRef.current = now;
        const entry: AlertLogEntry = {
          id: `${now}-${best.buyExchange}-${best.sellExchange}`,
          time: now,
          symbol: next.symbol,
          buyExchange: best.buyExchange,
          sellExchange: best.sellExchange,
          buyPrice: best.buyPrice,
          sellPrice: best.sellPrice,
          grossPct: best.grossPct,
          netPct: best.netPct,
          thresholdPct: s.alertThresholdPct,
        };
        setAlerts((prev) => [entry, ...prev].slice(0, MAX_ALERT_ENTRIES));
        setActiveToast(entry);
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setActiveToast(null), 5000);
        if (s.alertSound) playSpreadAlertSound();
      }
    }
  }, []);

  useEffect(() => {
    setHistory([]);
    setSnapshot(null);
    lastAlertAtRef.current = 0;
  }, [settings.symbol, settings.market]);

  const fetchOnce = useCallback(async () => {
    const url = `/api/books?symbol=${encodeURIComponent(settings.symbol)}&market=${settings.market}&depth=${settings.depth}&exchanges=${encodeURIComponent(exchangesQuery)}`;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setConnectionState('error');
        setErrorMessage(data?.error || 'Ошибка загрузки стаканов');
        return;
      }
      handleSnapshot(data as MarketSnapshot);
    } catch {
      setConnectionState('error');
      setErrorMessage('Потеряно соединение с сервером данных');
    }
  }, [settings.symbol, settings.market, settings.depth, exchangesQuery, handleSnapshot]);

  useEffect(() => {
    if (isPaused) {
      setConnectionState('paused');
      return;
    }

    setConnectionState('connecting');
    const url = `/api/stream?symbol=${encodeURIComponent(settings.symbol)}&market=${settings.market}&depth=${settings.depth}&exchanges=${encodeURIComponent(exchangesQuery)}&interval=${settings.refreshIntervalMs}`;
    let closed = false;
    let source: EventSource | null = null;
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;

    const startPollingFallback = () => {
      if (fallbackInterval || closed) return;
      void fetchOnce();
      fallbackInterval = setInterval(() => void fetchOnce(), Math.max(1000, settings.refreshIntervalMs));
    };

    try {
      source = new EventSource(url);
      source.onmessage = (event) => {
        if (closed) return;
        try {
          handleSnapshot(JSON.parse(event.data) as MarketSnapshot);
        } catch {
          // ignore
        }
      };
      source.onerror = () => {
        if (closed) return;
        setConnectionState('error');
        setErrorMessage('Переподключение к потоку бирж...');
        source?.close();
        startPollingFallback();
      };
    } catch {
      startPollingFallback();
    }

    return () => {
      closed = true;
      source?.close();
      if (fallbackInterval) clearInterval(fallbackInterval);
    };
  }, [
    isPaused,
    settings.symbol,
    settings.market,
    settings.depth,
    exchangesQuery,
    settings.refreshIntervalMs,
    handleSnapshot,
    fetchOnce,
  ]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  return {
    snapshot,
    connectionState,
    isPaused,
    errorMessage,
    history,
    alerts,
    activeToast,
    togglePause: useCallback(() => setIsPaused((p) => !p), []),
    refreshNow: fetchOnce,
    clearHistory: useCallback(() => setHistory([]), []),
    clearAlerts: useCallback(() => setAlerts([]), []),
    dismissToast: useCallback(() => setActiveToast(null), []),
  };
}
