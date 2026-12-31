import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { BybitApiView } from './components/BybitApiView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PositionsView } from './components/PositionsView';
import { StrategyView } from './components/StrategyView';
import { TerminalView } from './components/TerminalView';
import { TopBar } from './components/TopBar';
import { useAuth } from './hooks/useAuth';
import { useBotAndScreener } from './hooks/useBotAndScreener';
import { useNotifications } from './hooks/useNotifications';
import { playTradeCloseSound } from './utils/sound';
import type { NavTab } from './types/market';

const UI_TAB_KEY = 'eros_ui_tab';
const UI_SYM_KEY = 'eros_ui_symbol';

function readStoredTab(): NavTab {
  try {
    const v = localStorage.getItem(UI_TAB_KEY);
    if (v === 'terminal' || v === 'strategy' || v === 'positions' || v === 'api') return v;
  } catch {
    // ignore storage error
  }
  return 'terminal';
}

function readStoredSymbol(): string {
  try {
    const v = localStorage.getItem(UI_SYM_KEY);
    if (v && /^[A-Z0-9]{1,14}$/.test(v)) return v;
  } catch {
    // ignore storage error
  }
  return '';
}

export default function App() {
  const auth = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>(readStoredTab);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(readStoredSymbol);

  useEffect(() => {
    try {
      localStorage.setItem(UI_TAB_KEY, activeTab);
    } catch {
      // ignore storage error
    }
  }, [activeTab]);

  useEffect(() => {
    if (!selectedSymbol) return;
    try {
      localStorage.setItem(UI_SYM_KEY, selectedSymbol);
    } catch {
      // ignore storage error
    }
  }, [selectedSymbol]);

  const {
    botStatus,
    accountCheck,
    accountLoading,
    top10Refreshing,
    actionError,
    actionMessage,
    clearNotice,
    updateBotConfig,
    startBot,
    stopBot,
    closePosition,
    closeAllPositions,
    resetDemo,
    refreshTop10,
    checkAccountBalances,
    resetCircuitBreaker,
    analyzeVolatility,
    applyVolatilityProposal,
    dismissVolatilityProposal,
  } = useBotAndScreener(60, auth.token, auth.handleUnauthorized, auth.authenticated);

  const notifications = useNotifications(botStatus, null);

  // Auto-select #1 most volatile Bybit coin as soon as the live Top-10 arrives
  useEffect(() => {
    if (!selectedSymbol && botStatus?.volatileTop10?.length) {
      setSelectedSymbol(botStatus.volatileTop10[0].symbol);
    }
  }, [selectedSymbol, botStatus?.volatileTop10]);

  if (auth.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#080C12] text-sm text-slate-400">
        Проверяем доступ…
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <AuthGate
        setupRequired={auth.setupRequired}
        configuredSource={auth.configuredSource}
        submitting={auth.submitting}
        error={auth.error}
        onSetup={auth.setupOwner}
        onLogin={auth.login}
      />
    );
  }

  const isRunning = Boolean(botStatus?.config.running);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#080C12] text-[#E5ECF5]">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        botRunning={isRunning}
        openPositionsCount={botStatus?.openPositions.length ?? 0}
        soundEnabled={notifications.prefs.soundEnabled}
        onToggleSound={() => {
          const next = !notifications.prefs.soundEnabled;
          notifications.updatePrefs({ soundEnabled: next });
          if (next) playTradeCloseSound(true);
        }}
        onToggleBot={() => {
          if (isRunning) void stopBot();
          else void startBot();
        }}
      />

      <main className="mx-auto max-w-[1440px] px-2.5 pt-3 pb-24 sm:px-6 sm:py-5 md:pb-6">
        {botStatus?.circuitBreakerError && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F43F5E]/60 bg-[#2A1018] px-4 py-3 text-[13px] text-[#FECDD3]">
            <div className="min-w-0 flex-1">
              <div className="font-bold text-[#FDA4AF]">
                {botStatus.circuitBreakerError.message}
              </div>
              {botStatus.circuitBreakerError.hint && (
                <div className="mt-0.5 text-[12px] text-slate-300">
                  {botStatus.circuitBreakerError.hint}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void resetCircuitBreaker()}
              className="h-8 shrink-0 whitespace-nowrap rounded-lg border border-[#F43F5E]/50 bg-[#F43F5E]/20 px-3 text-[12.5px] font-bold text-white transition-colors hover:bg-[#F43F5E]/35"
            >
              Сбросить
            </button>
          </div>
        )}

        {actionError && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#F43F5E]/40 bg-[#231016] px-4 py-2.5 text-[12.5px] font-medium text-[#FDA4AF]">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={clearNotice}
              className="shrink-0 text-slate-400 transition-colors hover:text-white"
              aria-label="Скрыть уведомление"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {!actionError && actionMessage && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#10B981]/35 bg-[#0D211A] px-4 py-2.5 text-[12.5px] font-medium text-[#6EE7B7]">
            <span>{actionMessage}</span>
            <button
              type="button"
              onClick={clearNotice}
              className="shrink-0 text-slate-400 transition-colors hover:text-white"
              aria-label="Скрыть уведомление"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {!botStatus ? (
          <div className="flex h-64 items-center justify-center rounded-xl border border-[#1C2635] bg-[#0E141D] text-[13.5px] text-slate-400">
            Подключаемся к Bybit Futures и загружаем данные терминала...
          </div>
        ) : (
          <>
            {activeTab === 'terminal' && (
              <TerminalView
                status={botStatus}
                accountCheck={accountCheck}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSelectedSymbol}
                onUpdateConfig={(patch) => void updateBotConfig(patch)}
                onRefreshTop10={() => void refreshTop10()}
                top10Refreshing={top10Refreshing}
              />
            )}

            {activeTab === 'strategy' && (
              <StrategyView
                status={botStatus}
                selectedSymbol={selectedSymbol}
                onUpdateConfig={(patch) => void updateBotConfig(patch)}
                onAnalyzeVolatility={analyzeVolatility}
                onApplyVolatilityProposal={applyVolatilityProposal}
                onDismissVolatilityProposal={dismissVolatilityProposal}
              />
            )}

            {activeTab === 'positions' && (
              <PositionsView
                status={botStatus}
                onClosePosition={(id, forceLocal) => void closePosition(id, forceLocal)}
                onCloseAll={(forceLocal) => void closeAllPositions(forceLocal)}
                onResetDemo={(bal) => void resetDemo(bal)}
                onOpenChart={(sym) => {
                  setSelectedSymbol(sym);
                  setActiveTab('terminal');
                }}
              />
            )}

            {activeTab === 'api' && (
              <BybitApiView
                status={botStatus}
                accountCheck={accountCheck}
                accountLoading={accountLoading}
                onUpdateConfig={(patch) => void updateBotConfig(patch)}
                onCheckConnection={() => void checkAccountBalances()}
                username={auth.username ?? ''}
                onLogout={() => void auth.logout()}
              />
            )}
          </>
        )}
      </main>

      {/* Sound-paired live toast notifications */}
      {notifications.toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-3 bottom-[72px] z-50 flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[340px]">
          {notifications.toasts.map((t) => {
            const isCloseProfit = t.kind === 'trade_close' && t.title.includes('плюс');
            const isRisk = t.kind === 'risk' || (t.kind === 'trade_close' && !isCloseProfit);
            return (
              <div
                key={t.id}
                className={`pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border bg-[#0E141D]/95 p-3 shadow-2xl backdrop-blur-md ${
                  isCloseProfit
                    ? 'border-[#10B981]/60'
                    : isRisk
                    ? 'border-[#F43F5E]/60'
                    : 'border-[#2563EB]/55'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[12.5px] font-bold ${
                      isCloseProfit
                        ? 'text-[#34D399]'
                        : isRisk
                        ? 'text-[#FDA4AF]'
                        : 'text-[#60A5FA]'
                    }`}
                  >
                    {t.title}
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-snug text-slate-200">
                    {t.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => notifications.dismissToast(t.id)}
                  className="shrink-0 text-slate-500 transition-colors hover:text-white"
                  aria-label="Закрыть"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
