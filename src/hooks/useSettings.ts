import { useCallback, useEffect, useState } from 'react';
import { ALL_EXCHANGE_IDS, DEFAULT_FEES, DEFAULT_SETTINGS } from '../constants/exchanges';
import type { ExchangeId, UserSettings, WorkspacePreset } from '../types/market';

const SETTINGS_KEY = 'spreaddesk_settings_v2';
const PRESETS_KEY = 'spreaddesk_presets_v2';

function mergeSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
  const input = raw as Partial<UserSettings>;

  const validOrder = Array.isArray(input.exchangeOrder)
    ? input.exchangeOrder.filter((id): id is ExchangeId => ALL_EXCHANGE_IDS.includes(id))
    : [];
  const mergedOrder = [...new Set([...validOrder, ...ALL_EXCHANGE_IDS])];

  const validEnabled = Array.isArray(input.enabledExchanges)
    ? input.enabledExchanges.filter((id): id is ExchangeId => ALL_EXCHANGE_IDS.includes(id))
    : DEFAULT_SETTINGS.enabledExchanges;

  const mergedFees: Record<ExchangeId, number> = { ...DEFAULT_FEES };
  if (input.exchangeFees && typeof input.exchangeFees === 'object') {
    for (const id of ALL_EXCHANGE_IDS) {
      const val = Number(input.exchangeFees[id]);
      if (Number.isFinite(val) && val >= 0 && val <= 5) {
        mergedFees[id] = val;
      }
    }
  }

  return {
    ...DEFAULT_SETTINGS,
    ...input,
    activeExchange: input.activeExchange === 'binance' ? 'binance' : 'bybit',
    market: input.market === 'spot' ? 'spot' : 'futures',
    symbol:
      typeof input.symbol === 'string' && /^[A-Z0-9]{1,12}$/.test(input.symbol.toUpperCase())
        ? input.symbol.toUpperCase()
        : DEFAULT_SETTINGS.symbol,
    enabledExchanges: validEnabled.length ? validEnabled : DEFAULT_SETTINGS.enabledExchanges,
    exchangeOrder: mergedOrder,
    exchangeFees: mergedFees,
    favorites:
      Array.isArray(input.favorites) && input.favorites.length
        ? Array.from(
            new Set(
              input.favorites
                .filter(
                  (s) => typeof s === 'string' && /^[A-Z0-9]{1,12}$/.test(s.toUpperCase())
                )
                .map((s) => s.toUpperCase())
            )
          )
        : DEFAULT_SETTINGS.favorites,
    customSymbols: Array.isArray(input.customSymbols)
      ? Array.from(
          new Set(
            input.customSymbols
              .filter((s) => typeof s === 'string' && /^[A-Z0-9]{1,12}$/.test(s.toUpperCase()))
              .map((s) => s.toUpperCase())
          )
        )
      : [],
    widgets: {
      ...DEFAULT_SETTINGS.widgets,
      ...(input.widgets && typeof input.widgets === 'object' ? input.widgets : {}),
    },
    columns: {
      ...DEFAULT_SETTINGS.columns,
      ...(input.columns && typeof input.columns === 'object' ? input.columns : {}),
    },
  };
}

export function useSettings() {
  const [settings, setSettings] = useState<UserSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) return mergeSettings(JSON.parse(saved));
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  const [customPresets, setCustomPresets] = useState<WorkspacePreset[]>(() => {
    try {
      const saved = localStorage.getItem(PRESETS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [settings.theme]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore
    }
  }, [customPresets]);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleExchange = useCallback((id: ExchangeId) => {
    setSettings((prev) => {
      const exists = prev.enabledExchanges.includes(id);
      if (exists && prev.enabledExchanges.length <= 1) return prev;
      return {
        ...prev,
        enabledExchanges: exists
          ? prev.enabledExchanges.filter((e) => e !== id)
          : [...prev.enabledExchanges, id],
      };
    });
  }, []);

  const moveExchange = useCallback((id: ExchangeId, direction: 'left' | 'right') => {
    setSettings((prev) => {
      const activeOrder = prev.exchangeOrder.filter((e) => prev.enabledExchanges.includes(e));
      const idxInActive = activeOrder.indexOf(id);
      if (idxInActive === -1) return prev;
      const targetIdx = direction === 'left' ? idxInActive - 1 : idxInActive + 1;
      if (targetIdx < 0 || targetIdx >= activeOrder.length) return prev;

      const swapId = activeOrder[targetIdx];
      const nextOrder = [...prev.exchangeOrder];
      const a = nextOrder.indexOf(id);
      const b = nextOrder.indexOf(swapId);
      [nextOrder[a], nextOrder[b]] = [nextOrder[b], nextOrder[a]];
      return { ...prev, exchangeOrder: nextOrder };
    });
  }, []);

  const toggleFavorite = useCallback((symbol: string) => {
    const clean = symbol.toUpperCase();
    setSettings((prev) => {
      const exists = prev.favorites.includes(clean);
      return {
        ...prev,
        favorites: exists
          ? prev.favorites.filter((s) => s !== clean)
          : [...prev.favorites, clean],
      };
    });
  }, []);

  const selectSymbol = useCallback((symbol: string) => {
    const clean = symbol.trim().toUpperCase().replace(/\/?USDT$/, '');
    if (!/^[A-Z0-9]{1,12}$/.test(clean)) return false;
    setSettings((prev) => ({
      ...prev,
      symbol: clean,
      tickStep: 0,
      customSymbols: prev.customSymbols.includes(clean)
        ? prev.customSymbols
        : [...prev.customSymbols, clean],
    }));
    return true;
  }, []);

  const updateExchangeFee = useCallback((id: ExchangeId, feePct: number) => {
    if (!Number.isFinite(feePct) || feePct < 0 || feePct > 5) return;
    setSettings((prev) => ({
      ...prev,
      exchangeFees: { ...prev.exchangeFees, [id]: feePct },
    }));
  }, []);

  const applyPreset = useCallback((preset: WorkspacePreset) => {
    setSettings((prev) => ({
      ...prev,
      ...preset.patch,
      widgets: { ...prev.widgets, ...(preset.patch.widgets ?? {}) },
      columns: { ...prev.columns, ...(preset.patch.columns ?? {}) },
    }));
  }, []);

  const saveCustomPreset = useCallback(
    (name: string, description: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const preset: WorkspacePreset = {
        id: `custom-${Date.now()}`,
        name: trimmed,
        description: description.trim() || 'Пользовательская конфигурация',
        patch: {
          market: settings.market,
          enabledExchanges: settings.enabledExchanges,
          exchangeOrder: settings.exchangeOrder,
          exchangeFees: settings.exchangeFees,
          depth: settings.depth,
          refreshIntervalMs: settings.refreshIntervalMs,
          bookLayout: settings.bookLayout,
          depthMode: settings.depthMode,
          sizeUnit: settings.sizeUnit,
          density: settings.density,
          fontScale: settings.fontScale,
          gridColumns: settings.gridColumns,
          theme: settings.theme,
          colorScheme: settings.colorScheme,
          wallThresholdUsd: settings.wallThresholdUsd,
          highlightWalls: settings.highlightWalls,
          showImbalanceBar: settings.showImbalanceBar,
          chartShowNet: settings.chartShowNet,
          alertEnabled: settings.alertEnabled,
          alertThresholdPct: settings.alertThresholdPct,
          alertUseNet: settings.alertUseNet,
          widgets: settings.widgets,
          columns: settings.columns,
        },
      };
      setCustomPresets((prev) => [preset, ...prev]);
    },
    [settings]
  );

  const deleteCustomPreset = useCallback((id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const resetDefaults = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const exportConfigJson = useCallback(() => {
    return JSON.stringify({ version: 2, settings, customPresets }, null, 2);
  }, [settings, customPresets]);

  const importConfigJson = useCallback((jsonText: string): { ok: boolean; message: string } => {
    try {
      const parsed = JSON.parse(jsonText) as {
        settings?: unknown;
        customPresets?: unknown;
      };
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, message: 'Неверный формат JSON.' };
      }
      setSettings(mergeSettings(parsed.settings ?? parsed));
      if (Array.isArray(parsed.customPresets)) {
        setCustomPresets(parsed.customPresets as WorkspacePreset[]);
      }
      return { ok: true, message: 'Конфигурация успешно импортирована.' };
    } catch {
      return { ok: false, message: 'Не удалось прочитать JSON-файл.' };
    }
  }, []);

  return {
    settings,
    customPresets,
    updateSettings,
    toggleExchange,
    moveExchange,
    toggleFavorite,
    selectSymbol,
    updateExchangeFee,
    applyPreset,
    saveCustomPreset,
    deleteCustomPreset,
    resetDefaults,
    exportConfigJson,
    importConfigJson,
  };
}
