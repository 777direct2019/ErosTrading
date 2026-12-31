import { useCallback, useEffect, useRef, useState } from 'react';
import type { BotStatusPayload, CloseReason, ScreenerPayload } from '../types/market';
import {
  playRiskAlertSound,
  playSpikeAlertSound,
  playTradeCloseSound,
  playTradeOpenSound,
} from '../utils/sound';

export type NoticeKind = 'trade_open' | 'trade_close' | 'spike' | 'risk' | 'info';

export interface AppNotice {
  id: string;
  time: number;
  kind: NoticeKind;
  title: string;
  message: string;
}

export interface NotificationPrefs {
  soundEnabled: boolean;
  desktopEnabled: boolean;
  spikeAlertsEnabled: boolean;
}

const PREFS_KEY = 'spreaddesk_notif_prefs_v1';

const DEFAULT_PREFS: NotificationPrefs = {
  soundEnabled: true,
  desktopEnabled: false,
  spikeAlertsEnabled: true,
};

const CLOSE_REASON_RU: Record<CloseReason, string> = {
  take_profit: 'TP',
  trailing_tp: 'Трейлинг TP',
  partial_tp: 'Часть TP',
  stop_loss: 'Стоп-лосс',
  manual: 'Вручную',
  timeout: 'Таймаут',
  external: 'На бирже',
};

function loadPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<NotificationPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function useNotifications(
  botStatus: BotStatusPayload | null,
  screener: ScreenerPayload | null
) {
  const [prefs, setPrefs] = useState<NotificationPrefs>(loadPrefs);
  const [history, setHistory] = useState<AppNotice[]>([]);
  const [toasts, setToasts] = useState<AppNotice[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const initializedEventsRef = useRef(false);
  const seenOpenIdsRef = useRef<Set<string>>(new Set());
  const initializedOpensRef = useRef(false);
  const seenTradeIdsRef = useRef<Set<string>>(new Set());
  const initializedTradesRef = useRef(false);
  const seenProposalIdRef = useRef<string | null>(null);
  const initializedProposalRef = useRef(false);
  const spikeCooldownRef = useRef<Map<string, number>>(new Map());

  const updatePrefs = useCallback((patch: Partial<NotificationPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const requestDesktopPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      updatePrefs({ desktopEnabled: !prefs.desktopEnabled });
      return;
    }
    if (Notification.permission === 'denied') return;
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      updatePrefs({ desktopEnabled: true });
    }
  }, [prefs.desktopEnabled, updatePrefs]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const markAllRead = useCallback(() => setUnreadCount(0), []);
  const clearHistory = useCallback(() => {
    setHistory([]);
    setUnreadCount(0);
  }, []);

  const pushNotice = useCallback(
    (kind: NoticeKind, title: string, message: string, isProfit?: boolean) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item: AppNotice = { id, time: Date.now(), kind, title, message };

      setHistory((prev) => [item, ...prev].slice(0, 60));
      setToasts((prev) => [item, ...prev].slice(0, 6));
      setUnreadCount((c) => c + 1);

      const ttlMs = kind === 'trade_open' || kind === 'trade_close' ? 15000 : 7000;
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, ttlMs);

      if (prefs.soundEnabled) {
        if (kind === 'trade_open') playTradeOpenSound();
        else if (kind === 'trade_close') playTradeCloseSound(Boolean(isProfit));
        else if (kind === 'spike') playSpikeAlertSound();
        else if (kind === 'risk') playRiskAlertSound();
      }

      if (
        prefs.desktopEnabled &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(title, { body: message, tag: `${kind}-${id}` });
        } catch {
          // ignore notification error in sandboxed frames
        }
      }
    },
    [prefs.soundEnabled, prefs.desktopEnabled]
  );

  // 1. GUARANTEED open-trade toast + sound directly from openPositions (never missed)
  useEffect(() => {
    const openPositions = botStatus?.openPositions;
    if (!openPositions) return;

    if (!initializedOpensRef.current) {
      for (const p of openPositions) seenOpenIdsRef.current.add(p.id);
      initializedOpensRef.current = true;
      return;
    }

    const freshOpens = openPositions.filter((p) => !seenOpenIdsRef.current.has(p.id)).reverse();
    for (const p of freshOpens) {
      seenOpenIdsRef.current.add(p.id);
      const sideRu = p.side === 'LONG' ? 'ЛОНГ' : 'ШОРТ';
      const modeTag = p.mode === 'live' ? '[LIVE]' : '[ДЕМО]';
      const moveLabel =
        Number.isFinite(p.triggerSpikePct) && p.triggerSpikePct !== 0
          ? ` · импульс ${p.triggerSpikePct >= 0 ? '+' : ''}${p.triggerSpikePct.toFixed(2)}%`
          : '';
      const tpLabel = p.trailingTpEnabled
        ? ` · трейл TP (откат ${p.trailingCallbackPct}%)`
        : ` · TP +${p.takeProfitPct}%`;
      pushNotice(
        'trade_open',
        `Открыта ${p.baseAsset} (${sideRu})`,
        `${modeTag} Вход ${p.entryPrice} · $${p.marginUsdt.toFixed(2)}${moveLabel}${tpLabel}`
      );
    }
  }, [botStatus?.openPositions, pushNotice]);

  // 2. GUARANTEED close-trade toast + sound directly from tradeHistory (catches even ultra-fast scalps & exchange closes!)
  useEffect(() => {
    const tradeHistory = botStatus?.tradeHistory;
    if (!tradeHistory) return;

    if (!initializedTradesRef.current) {
      for (const tr of tradeHistory) seenTradeIdsRef.current.add(tr.id);
      initializedTradesRef.current = true;
      return;
    }

    const freshClosed = tradeHistory.filter((tr) => !seenTradeIdsRef.current.has(tr.id)).reverse();
    for (const tr of freshClosed) {
      seenTradeIdsRef.current.add(tr.id);
      const isProfit = tr.netPnlUsd >= 0;
      const sideRu = tr.side === 'LONG' ? 'ЛОНГ' : 'ШОРТ';
      const modeTag = tr.mode === 'live' ? '[LIVE]' : '[ДЕМО]';
      const pnlSign = isProfit ? '+' : '−';
      const pctSign = tr.priceMovePct >= 0 ? '+' : '';
      const reason = CLOSE_REASON_RU[tr.closeReason] ?? tr.closeReason;
      const holdSec = Math.max(0, Math.round((tr.closedAt - tr.openedAt) / 1000));

      pushNotice(
        'trade_close',
        isProfit
          ? `Сделка закрыта в плюс · ${pnlSign}$${Math.abs(tr.netPnlUsd).toFixed(2)} (${pctSign}${tr.priceMovePct.toFixed(2)}%)`
          : `Сделка закрыта в минус · ${pnlSign}$${Math.abs(tr.netPnlUsd).toFixed(2)} (${pctSign}${tr.priceMovePct.toFixed(2)}%)`,
        `${modeTag} ${tr.baseAsset} (${sideRu}) · ${reason} · ${tr.entryPrice} → ${tr.exitPrice} (${holdSec}с)`,
        isProfit
      );
    }
  }, [botStatus?.tradeHistory, pushNotice]);

  // 3. Watch secondary events (DCA, trailing activation, risk alerts) — deduped from open/close above
  useEffect(() => {
    const events = botStatus?.events;
    if (!events || !events.length) return;

    if (!initializedEventsRef.current) {
      for (const ev of events) seenEventIdsRef.current.add(ev.id);
      initializedEventsRef.current = true;
      return;
    }

    const fresh = events.filter((ev) => !seenEventIdsRef.current.has(ev.id)).reverse();
    for (const ev of fresh) {
      seenEventIdsRef.current.add(ev.id);
      const msg = ev.message;
      if (ev.level === 'trade' && msg.includes('Усреднение #')) {
        pushNotice('trade_open', 'Авто-усреднение (DCA)', msg);
      } else if (ev.level === 'error' && msg.includes('Аварийный стоп')) {
        pushNotice('risk', 'Аварийный стоп', msg);
      } else if (ev.level === 'warn' && msg.includes('Дневной лимит убытка')) {
        pushNotice('risk', 'Сработал лимит убытка', msg);
      } else if (msg.includes('Трейлинг прибыли активирован') || msg.includes('Трейлинг TP активирован')) {
        pushNotice('info', 'Трейлинг прибыли активен', msg);
      } else if (msg.includes('SL-страховка прибыли установлена')) {
        pushNotice('info', 'Прибыль застрахована (SL)', msg);
      } else if (
        msg.includes('Пропуск ') ||
        msg.includes('Отмена трейлинга входа') ||
        msg.includes('IOC-ордер')
      ) {
        pushNotice('info', 'Вход пропущен сервером', msg);
      }
    }
  }, [botStatus?.events, pushNotice]);

  // 4. Notify when a new cycle-based volatility proposal is generated (never auto-applied!)
  useEffect(() => {
    const proposal = botStatus?.volatilityAnalysis?.proposal ?? null;
    if (!botStatus) return;
    if (!initializedProposalRef.current) {
      seenProposalIdRef.current = proposal?.id ?? null;
      initializedProposalRef.current = true;
      return;
    }
    if (!proposal || proposal.id === seenProposalIdRef.current) return;
    seenProposalIdRef.current = proposal.id;
    const winLabel = proposal.windowMin === 60 ? '1ч' : `${proposal.windowMin}м`;
    pushNotice(
      'info',
      `Предложение по волатильности (${winLabel})`,
      `${proposal.summary}. Откройте «Стратегия», чтобы применить или отклонить.`
    );
  }, [botStatus, pushNotice]);

  // Watch live screener spikes >= threshold with 90s per-coin cooldown
  useEffect(() => {
    if (!prefs.spikeAlertsEnabled || !screener?.coins?.length || !botStatus?.config) return;
    const threshold = botStatus.config.spikeThresholdPct;
    const now = Date.now();
    for (const coin of screener.coins) {
      if (coin.historyPoints < 3) continue;
      if (Math.abs(coin.spikePct) < threshold) continue;
      const key = `${coin.exchange}:${coin.symbol}`;
      if ((spikeCooldownRef.current.get(key) ?? 0) > now) continue;
      spikeCooldownRef.current.set(key, now + 90_000);
      const dir = coin.spikePct > 0 ? 'Памп' : 'Просадка';
      pushNotice(
        'spike',
        `${dir} по ${coin.baseAsset}`,
        `${coin.spikePct > 0 ? '+' : ''}${coin.spikePct.toFixed(2)}% за ${screener.windowSec}с · цена ${coin.price}`
      );
      break;
    }
  }, [screener, botStatus?.config, prefs.spikeAlertsEnabled, pushNotice]);

  return {
    prefs,
    history,
    toasts,
    unreadCount,
    updatePrefs,
    requestDesktopPermission,
    dismissToast,
    markAllRead,
    clearHistory,
  };
}
