import { useCallback, useEffect, useState } from 'react';
import type {
  BotAccountPayload,
  BotConfig,
  BotStatusPayload,
  ExchangeId,
  PositionSide,
  ScreenerPayload,
} from '../types/market';

export function useBotAndScreener(
  screenerWindowSec?: number,
  authToken?: string | null,
  onUnauthorized?: () => void,
  isAuthenticated?: boolean
) {
  const isAuthed = Boolean(isAuthenticated ?? authToken);
  const [screener, setScreener] = useState<ScreenerPayload | null>(null);
  const [botStatus, setBotStatus] = useState<BotStatusPayload | null>(null);
  const [accountCheck, setAccountCheck] = useState<BotAccountPayload | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [top10Refreshing, setTop10Refreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const authHeaders = useCallback(
    (extra?: Record<string, string>): Record<string, string> => {
      const h: Record<string, string> = { ...(extra ?? {}) };
      if (authToken) h.Authorization = `Bearer ${authToken}`;
      return h;
    },
    [authToken]
  );

  // Clear cached sensitive data whenever user logs out
  useEffect(() => {
    if (!isAuthed) {
      setScreener(null);
      setBotStatus(null);
      setAccountCheck(null);
      setActionError(null);
      setActionMessage(null);
    }
  }, [isAuthed]);

  const fetchAll = useCallback(async () => {
    if (!isAuthed) return;
    const winParam = screenerWindowSec ? `?window=${screenerWindowSec}` : '';
    try {
      const headers = authHeaders();
      const [scrRes, botRes] = await Promise.all([
        fetch(`/api/screener${winParam}`, { cache: 'no-store', credentials: 'same-origin', headers }),
        fetch('/api/bot/status', { cache: 'no-store', credentials: 'same-origin', headers }),
      ]);
      if (scrRes.status === 401 || botRes.status === 401) {
        onUnauthorized?.();
        return;
      }
      if (scrRes.ok) {
        setScreener((await scrRes.json()) as ScreenerPayload);
      }
      if (botRes.ok) {
        setBotStatus((await botRes.json()) as BotStatusPayload);
      }
    } catch {
      // Transient polling glitch
    }
  }, [isAuthed, authHeaders, screenerWindowSec, onUnauthorized]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchAll();
    const id = setInterval(() => void fetchAll(), 500);
    return () => clearInterval(id);
  }, [isAuthed, fetchAll]);

  const updateBotConfig = useCallback(
    async (patch: Partial<BotConfig>) => {
      if (!isAuthed) return false;
      setActionError(null);
      try {
        const res = await fetch('/api/bot/config', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(patch),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (!res.ok) {
          setActionError(data?.error || 'Не удалось сохранить параметры бота.');
          return false;
        }
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (patch.mode === 'live') {
          const nextStatus = data?.status as BotStatusPayload | undefined;
          if (nextStatus?.config.mode === 'live') {
            const exLabel = nextStatus.config.exchange === 'bybit' ? 'Bybit' : 'Binance';
            const netLabel = nextStatus.apiEnv.useTestnet ? 'Testnet' : 'Mainnet';
            setActionMessage(`Включён режим РЕАЛЬНОЙ торговли на ${exLabel} (${netLabel}).`);
          } else if (nextStatus) {
            const curEx = nextStatus.config.exchange;
            const otherEx = curEx === 'bybit' ? 'binance' : 'bybit';
            const otherReady =
              otherEx === 'bybit'
                ? nextStatus.apiEnv.bybitConfigured
                : nextStatus.apiEnv.binanceConfigured;
            if (otherReady) {
              setActionError(
                `Сейчас выбрана биржа ${curEx === 'bybit' ? 'Bybit' : 'Binance'}, а ключи заданы для ${otherEx === 'bybit' ? 'Bybit' : 'Binance'}. Переключите биржу вверху экрана.`
              );
            } else {
              const keyNames =
                curEx === 'bybit'
                  ? 'BYBIT_API_KEY и BYBIT_API_SECRET'
                  : 'BINANCE_API_KEY и BINANCE_API_SECRET';
              setActionError(
                `Сервер пока не видит ${keyNames}. Задайте их в переменных окружения сервера и обновите публикацию.`
              );
            }
          } else {
            setActionError('Ключи Bybit не найдены на сервере.');
          }
        } else if (patch.mode === 'demo') {
          setActionMessage('Переключено на демо-режим по живым ценам.');
        }
        void fetchAll();
        return true;
      } catch {
        setActionError('Ошибка связи с сервером.');
        return false;
      }
    },
    [isAuthed, authHeaders, fetchAll, onUnauthorized]
  );

  const startBot = useCallback(async () => {
    if (!isAuthed) return;
    setActionError(null);
    try {
      const res = await fetch('/api/bot/start', { method: 'POST', headers: authHeaders() });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const data = await res.json();
      if (data?.status) setBotStatus(data.status as BotStatusPayload);
      setActionMessage('Бот запущен и отслеживает скачки в реальном времени.');
    } catch {
      setActionError('Не удалось запустить бота.');
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const stopBot = useCallback(async () => {
    if (!isAuthed) return;
    setActionError(null);
    try {
      const res = await fetch('/api/bot/stop', { method: 'POST', headers: authHeaders() });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const data = await res.json();
      const nextStatus = data?.status as BotStatusPayload | undefined;
      if (nextStatus) setBotStatus(nextStatus);
      setActionMessage(
        nextStatus && nextStatus.openPositions.length > 0
          ? `Бот остановлен. Активные сделки (${nextStatus.openPositions.length}) можно закрыть или снять вручную.`
          : 'Бот остановлен.'
      );
    } catch {
      setActionError('Не удалось остановить бота.');
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const closePosition = useCallback(
    async (id: string, forceLocal = false) => {
      if (!isAuthed) return false;
      setActionError(null);
      setActionMessage(null);
      try {
        const res = await fetch('/api/bot/close-position', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id, forceLocal }),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (!res.ok) {
          setActionError(
            `${data?.error || 'Не удалось закрыть позицию.'} Если сделка уже закрыта на бирже — нажмите «Снять».`
          );
          return false;
        }
        if (data?.forcedLocal) {
          setActionMessage('Сделка снята из списка (без отправки ордера на биржу).');
        } else if (data?.alreadyClosedOnExchange) {
          setActionMessage('Позиция уже закрыта на бирже — убрана из активных сделок.');
        } else {
          setActionMessage('Позиция закрыта.');
        }
        return true;
      } catch {
        setActionError('Ошибка связи при закрытии позиции.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const closeAllPositions = useCallback(
    async (forceLocal = false) => {
      if (!isAuthed) return false;
      setActionError(null);
      setActionMessage(null);
      try {
        const res = await fetch('/api/bot/close-all', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ forceLocal }),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (data?.errors?.length) {
          setActionError(
            `Закрыто: ${data.closedCount ?? 0}. Ошибка: ${data.errors[0]}. Для уже закрытых на бирже сделок нажмите «Снять все».`
          );
          return false;
        }
        setActionMessage(
          forceLocal
            ? `Сняты все сделки из списка (${data.closedCount ?? 0}).`
            : `Закрыты все открытые сделки (${data.closedCount ?? 0}).`
        );
        return true;
      } catch {
        setActionError('Ошибка связи при закрытии сделок.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const manualTrade = useCallback(
    async (params: { exchange: ExchangeId; symbol: string; side: PositionSide }) => {
      if (!isAuthed) return false;
      setActionError(null);
      setActionMessage(null);
      try {
        const res = await fetch('/api/bot/manual-trade', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(params),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (!res.ok) {
          setActionError(data?.error || 'Не удалось открыть сделку.');
          return false;
        }
        setActionMessage(
          `Открыта ${params.side} позиция по ${params.symbol} на ${params.exchange === 'binance' ? 'Binance' : 'Bybit'}.`
        );
        return true;
      } catch {
        setActionError('Ошибка связи с сервером.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const resetDemo = useCallback(
    async (startBalance = 10000) => {
      if (!isAuthed) return;
      setActionError(null);
      try {
        const res = await fetch('/api/bot/reset-demo', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ startBalance }),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        setActionMessage(`Демо-счёт сброшен на $${startBalance.toLocaleString('en-US')}.`);
      } catch {
        setActionError('Ошибка сброса демо-счёта.');
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const refreshTop10 = useCallback(async () => {
    if (!isAuthed) return;
    setTop10Refreshing(true);
    try {
      const res = await fetch('/api/bot/refresh-top10', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
      }
    } catch {
      // ignore transient error
    } finally {
      setTop10Refreshing(false);
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const checkAccountBalances = useCallback(async () => {
    if (!isAuthed) return;
    setAccountLoading(true);
    setActionError(null);
    try {
      const headers = authHeaders();
      const accRes = await fetch('/api/bot/account', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers,
      });
      if (accRes.status === 401) {
        onUnauthorized?.();
        return;
      }
      if (accRes.ok) {
        const payload = (await accRes.json()) as BotAccountPayload & {
          synced?: { imported: number; updated: number; closed: number };
          status?: BotStatusPayload;
        };
        setAccountCheck({
          market: payload.market,
          binance: payload.binance,
          bybit: payload.bybit,
        });
        if (payload.status) {
          setBotStatus(payload.status);
        }
        const imported = payload.synced?.imported ?? 0;
        const closed = payload.synced?.closed ?? 0;
        if (imported > 0) {
          setActionMessage(
            `Подключено к Bybit — подтянуто активных сделок: ${imported} (автоусреднение по ним выключено для безопасности).`
          );
        } else if (closed > 0) {
          setActionMessage(`Синхронизация с Bybit завершена (закрыто на бирже: ${closed}).`);
        }
      }
    } catch {
      setActionError('Не удалось проверить подключение API.');
    } finally {
      setAccountLoading(false);
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const anyApiConfigured = Boolean(
    isAuthed && (botStatus?.apiEnv.bybitConfigured || botStatus?.apiEnv.binanceConfigured)
  );
  const activeExchange = botStatus?.config.exchange;
  const activeMarket = botStatus?.config.market;
  const activeMode = botStatus?.config.mode;
  const activeBybitEnv = botStatus?.config.bybitEnv;

  // Automatically load real exchange balance whenever keys are present
  useEffect(() => {
    if (!anyApiConfigured) return;
    void checkAccountBalances();
  }, [anyApiConfigured, activeExchange, activeMarket, activeMode, activeBybitEnv, checkAccountBalances]);

  // Periodically refresh real exchange balance in live mode
  useEffect(() => {
    if (!anyApiConfigured || activeMode !== 'live') return;
    const id = setInterval(() => void checkAccountBalances(), 5000);
    return () => clearInterval(id);
  }, [anyApiConfigured, activeMode, checkAccountBalances]);

  const addManualCascade = useCallback(
    async (params: {
      exchange: ExchangeId;
      market: 'futures' | 'spot';
      symbol: string;
      side: PositionSide;
      price: number;
      anchorTime?: number;
      triggerPct: number;
      takeProfitPct: number;
      stopLossPct?: number;
    }) => {
      if (!isAuthed) return false;
      setActionError(null);
      setActionMessage(null);
      try {
        const res = await fetch('/api/bot/manual-cascades', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(params),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (!res.ok) {
          setActionError(data?.error || 'Не удалось добавить каскад.');
          return false;
        }
        const tradeDir = params.side === 'LONG' ? 'SHORT' : 'LONG';
        setActionMessage(
          `Поставлен ручной ${params.side === 'LONG' ? 'ЛОНГ' : 'ШОРТ'}-каскад ${params.symbol} по ${params.price} (пробой ${params.triggerPct}% → ${tradeDir}, TP +${params.takeProfitPct}%).`
        );
        return true;
      } catch {
        setActionError('Ошибка связи при добавлении каскада.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const updateManualCascade = useCallback(
    async (
      id: string,
      patch: Partial<{
        price: number;
        anchorTime: number;
        triggerPct: number;
        takeProfitPct: number;
        stopLossPct: number;
        status: 'armed' | 'paused' | 'triggered';
      }>
    ) => {
      if (!isAuthed) return false;
      setActionError(null);
      try {
        const res = await fetch(`/api/bot/manual-cascades/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(patch),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (!res.ok) {
          setActionError(data?.error || 'Не удалось обновить каскад.');
          return false;
        }
        return true;
      } catch {
        setActionError('Ошибка связи при обновлении каскада.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const deleteManualCascade = useCallback(
    async (id: string) => {
      if (!isAuthed) return false;
      setActionError(null);
      try {
        const res = await fetch(`/api/bot/manual-cascades/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        if (res.status === 401) {
          onUnauthorized?.();
          return false;
        }
        const data = await res.json();
        if (data?.status) setBotStatus(data.status as BotStatusPayload);
        if (!res.ok) {
          setActionError(data?.error || 'Не удалось удалить каскад.');
          return false;
        }
        return true;
      } catch {
        setActionError('Ошибка связи при удалении каскада.');
        return false;
      }
    },
    [isAuthed, authHeaders, onUnauthorized]
  );

  const resetCircuitBreaker = useCallback(async () => {
    if (!isAuthed) return;
    setActionError(null);
    try {
      const res = await fetch('/api/bot/reset-error', { method: 'POST', headers: authHeaders() });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const data = await res.json();
      if (data?.status) setBotStatus(data.status as BotStatusPayload);
    } catch {
      setActionError('Не удалось сбросить ошибку бота.');
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const analyzeVolatility = useCallback(async () => {
    if (!isAuthed) return false;
    setActionError(null);
    try {
      const res = await fetch('/api/bot/volatility/analyze', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return false;
      }
      const data = await res.json();
      if (data?.status) setBotStatus(data.status as BotStatusPayload);
      return res.ok;
    } catch {
      setActionError('Не удалось обновить анализ волатильности.');
      return false;
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const applyVolatilityProposal = useCallback(async () => {
    if (!isAuthed) return false;
    setActionError(null);
    try {
      const res = await fetch('/api/bot/volatility/apply', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return false;
      }
      const data = await res.json();
      if (data?.status) setBotStatus(data.status as BotStatusPayload);
      if (!res.ok) {
        setActionError(data?.error || 'Не удалось применить предложение.');
        return false;
      }
      setActionMessage('Предложенные настройки по волатильности применены.');
      return true;
    } catch {
      setActionError('Ошибка связи при применении предложения.');
      return false;
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  const dismissVolatilityProposal = useCallback(async () => {
    if (!isAuthed) return false;
    try {
      const res = await fetch('/api/bot/volatility/dismiss', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return false;
      }
      const data = await res.json();
      if (data?.status) setBotStatus(data.status as BotStatusPayload);
      return res.ok;
    } catch {
      return false;
    }
  }, [isAuthed, authHeaders, onUnauthorized]);

  return {
    screener,
    botStatus,
    accountCheck,
    accountLoading,
    top10Refreshing,
    actionError,
    actionMessage,
    clearNotice: useCallback(() => {
      setActionError(null);
      setActionMessage(null);
    }, []),
    updateBotConfig,
    startBot,
    stopBot,
    closePosition,
    closeAllPositions,
    manualTrade,
    resetDemo,
    refreshTop10,
    checkAccountBalances,
    addManualCascade,
    updateManualCascade,
    deleteManualCascade,
    resetCircuitBreaker,
    analyzeVolatility,
    applyVolatilityProposal,
    dismissVolatilityProposal,
    refreshNow: fetchAll,
  };
}
