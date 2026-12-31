import {
  CandlestickChart,
  KeyRound,
  Layers,
  Play,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { NavTab } from '../types/market';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  botRunning: boolean;
  onToggleBot: () => void;
  openPositionsCount?: number;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
}

const TABS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof CandlestickChart }> = [
  { id: 'terminal', label: 'Терминал', shortLabel: 'Терминал', icon: CandlestickChart },
  { id: 'strategy', label: 'Стратегия', shortLabel: 'Стратегия', icon: SlidersHorizontal },
  { id: 'positions', label: 'Позиции', shortLabel: 'Позиции', icon: Layers },
  { id: 'api', label: 'Bybit API', shortLabel: 'API', icon: KeyRound },
];

export function TopBar({
  activeTab,
  onTabChange,
  botRunning,
  onToggleBot,
  openPositionsCount = 0,
  soundEnabled = true,
  onToggleSound,
}: TopBarProps) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#1C2635] bg-[#080C12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-13 max-w-[1440px] items-center justify-between gap-2 px-3 sm:h-14 sm:gap-4 sm:px-6">
          {/* Left: Brand wordmark */}
          <button
            type="button"
            onClick={() => onTabChange('terminal')}
            className="shrink-0 whitespace-nowrap text-[16px] font-extrabold tracking-tight text-white transition-opacity hover:opacity-90 sm:text-[17px]"
          >
            ErosTrading
          </button>

          {/* Center (desktop/tablet): 4 tabs with clean bottom underline + live open positions count */}
          <nav
            className="hidden h-full items-center gap-1 md:flex md:gap-2"
            aria-label="Разделы"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              const showCount = tab.id === 'positions' && openPositionsCount > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 text-[13.5px] font-semibold transition-colors lg:px-4 ${
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  {showCount && (
                    <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#10B981] px-1.5 font-mono text-[11px] font-extrabold leading-none text-[#04130D] tabular-nums">
                      {openPositionsCount}
                    </span>
                  )}
                  {active && (
                    <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-[#2563EB]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Install app + Sound toggle + Primary Bot action */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <PWAInstallButton />
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                title={soundEnabled ? 'Выключить звук уведомлений' : 'Включить звук уведомлений'}
                aria-label={soundEnabled ? 'Выключить звук уведомлений' : 'Включить звук уведомлений'}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  soundEnabled
                    ? 'border-[#1C2635] bg-[#131B26] text-[#34D399] hover:bg-[#1B2635]'
                    : 'border-[#1C2635] bg-[#0D131C] text-slate-500 hover:text-slate-300'
                }`}
              >
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onToggleBot}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[12.5px] font-bold text-white transition-colors sm:gap-2 sm:px-4 sm:text-[13px] ${
                botRunning
                  ? 'bg-[#E11D48] hover:bg-[#BE123C]'
                  : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
              }`}
            >
              {botRunning ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="sm:hidden">Стоп</span>
                  <span className="hidden sm:inline">Остановить бота</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span className="sm:hidden">Старт</span>
                  <span className="hidden sm:inline">Запустить бота</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile bottom app navigation bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#1C2635] bg-[#0A0F17]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] md:hidden"
        aria-label="Мобильная навигация"
      >
        <div className="grid h-15 grid-cols-4">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const showCount = tab.id === 'positions' && openPositionsCount > 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10.5px] font-semibold transition-colors ${
                  active ? 'text-[#60A5FA]' : 'text-slate-400 active:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute inset-x-4 top-0 h-[2px] rounded-b-full bg-[#2563EB]" />
                )}
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {showCount && (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#10B981] px-1 font-mono text-[9.5px] font-extrabold leading-none text-[#04130D] tabular-nums">
                      {openPositionsCount}
                    </span>
                  )}
                </div>
                <span className="leading-none">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
