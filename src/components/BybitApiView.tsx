import { CheckCircle2, KeyRound, LogOut, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import type { BotAccountPayload, BotConfig, BotStatusPayload, BybitEnv } from '../types/market';

interface BybitApiViewProps {
  status: BotStatusPayload;
  accountCheck: BotAccountPayload | null;
  accountLoading: boolean;
  onUpdateConfig: (patch: Partial<BotConfig>) => void;
  onCheckConnection: () => void;
  username: string;
  onLogout: () => void;
}

const BYBIT_ENVS: Array<{ id: BybitEnv; label: string; shortLabel: string; host: string }> = [
  { id: 'demo', label: 'Demo Trading', shortLabel: 'Demo', host: 'api-demo.bybit.com' },
  { id: 'testnet', label: 'Testnet', shortLabel: 'Testnet', host: 'api-testnet.bybit.com' },
  { id: 'mainnet', label: 'Mainnet (Реал)', shortLabel: 'Mainnet', host: 'api.bybit.com' },
];

export function BybitApiView({
  status,
  accountCheck,
  accountLoading,
  onUpdateConfig,
  onCheckConnection,
  username,
  onLogout,
}: BybitApiViewProps) {
  const { config, apiEnv } = status;
  const bybitCheck = accountCheck?.bybit;
  const activeHost =
    BYBIT_ENVS.find((e) => e.id === config.bybitEnv)?.host ?? 'api-demo.bybit.com';

  return (
    <div className="max-w-[680px] space-y-4">
      {/* Main Bybit API Card (no key input fields for security — keys live strictly on server) */}
      <section className="rounded-xl border border-[#1C2635] bg-[#0E141D] p-4 sm:p-6">
        <div className="mb-4 flex items-start gap-3 sm:mb-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#2563EB]/40 bg-[#132036] text-[#3B82F6]">
            <KeyRound className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] font-extrabold text-white sm:text-[16px]">
              Подключение Bybit API (USDT Futures)
            </h1>
            <p className="mt-0.5 text-[12px] text-slate-400 sm:text-[12.5px]">
              Только Bybit v5 Linear Perpetual · ключи хранятся только на стороне сервера
            </p>
          </div>
        </div>

        {/* Environment selector */}
        <div className="mb-4 sm:mb-5">
          <div className="mb-2 text-[12.5px] font-semibold text-slate-300">Среда Bybit</div>
          <div className="grid grid-cols-3 rounded-lg border border-[#1C2635] bg-[#090E15] p-0.5">
            {BYBIT_ENVS.map((env) => {
              const active = config.bybitEnv === env.id;
              return (
                <button
                  key={env.id}
                  type="button"
                  onClick={() => onUpdateConfig({ bybitEnv: env.id })}
                  className={`h-9 truncate rounded-md px-1.5 text-[12px] font-bold transition-colors sm:px-2 sm:text-[12.5px] ${
                    active ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="sm:hidden">{env.shortLabel}</span>
                  <span className="hidden sm:inline">{env.label}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 truncate font-mono text-[11px] text-slate-500">
            Адрес подключения: {activeHost}
          </div>
        </div>

        {/* Server-side key status (read-only indicators, never input fields) */}
        <div className="mb-4 space-y-2.5 rounded-xl border border-[#1C2635] bg-[#0A1018] p-3.5 sm:mb-5 sm:p-4">
          <div className="text-[12px] font-semibold text-slate-300">
            Состояние ключей на сервере
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] sm:text-[13px]">
            <span className="font-mono text-slate-300">BYBIT_API_KEY</span>
            {apiEnv.bybitKeyPresent ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#10B981]">
                <CheckCircle2 className="h-4 w-4" /> Задан
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#F43F5E]">
                <XCircle className="h-4 w-4" /> Не задан
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] sm:text-[13px]">
            <span className="font-mono text-slate-300">BYBIT_API_SECRET</span>
            {apiEnv.bybitSecretPresent ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#10B981]">
                <CheckCircle2 className="h-4 w-4" /> Задан
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#F43F5E]">
                <XCircle className="h-4 w-4" /> Не задан
              </span>
            )}
          </div>
        </div>

        {/* Check connection button */}
        <button
          type="button"
          onClick={onCheckConnection}
          disabled={accountLoading}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 text-[13.5px] font-bold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60 sm:w-auto"
        >
          <RefreshCw className={`h-4 w-4 ${accountLoading ? 'animate-spin' : ''}`} />
          <span>Проверить и подключить Bybit</span>
        </button>

        {/* Connection check result */}
        {bybitCheck && (
          <div
            className={`mt-4 rounded-xl border px-4 py-3 text-[12.5px] ${
              bybitCheck.ok
                ? 'border-[#10B981]/35 bg-[#0D211A] text-[#6EE7B7]'
                : 'border-[#F43F5E]/35 bg-[#231016] text-[#FDA4AF]'
            }`}
          >
            {bybitCheck.ok ? (
              <div className="space-y-1">
                <div className="font-bold text-[#34D399]">
                  Подключено к Bybit ({config.bybitEnv})
                </div>
                <div className="font-mono text-[12px] tabular-nums text-slate-200">
                  Доступно: ${(bybitCheck.availableUsdt ?? 0).toFixed(2)} · Кошелёк: $
                  {(bybitCheck.walletUsdt ?? 0).toFixed(2)}
                </div>
                <div className="pt-0.5 text-[11.5px] text-slate-300">
                  Прогресс, настройки и открытые сделки сохраняются на сервере — после закрытия браузера или перезагрузки всё подтянется автоматически.
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="font-semibold">
                  {bybitCheck.error || 'Не удалось подключиться к Bybit.'}
                </div>
                {String(bybitCheck.error ?? '').includes('10003') && (
                  <p className="text-[12px] leading-relaxed text-slate-300">
                    Код 10003 почти всегда означает несовпадение среды: ключ от обычного аккаунта
                    Bybit работает только в <span className="font-semibold text-white">Mainnet (Реал)</span>,
                    ключ тестовой сети — только в <span className="font-semibold text-white">Testnet</span>,
                    а ключ Demo Trading — только в <span className="font-semibold text-white">Demo Trading</span>.
                    Переключите среду выше и нажмите «Проверить и подключить Bybit».
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Security & setup notice */}
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-[#1C2635] bg-[#0A1018] p-4 text-[12px] leading-relaxed text-slate-400">
          <ShieldCheck className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#10B981]" />
          <div className="space-y-1.5">
            <p>
              В настройках ключа Bybit включите только права{' '}
              <span className="font-semibold text-slate-200">Contract → Orders & Positions</span>{' '}
              (чтение и запись). Право на вывод средств не требуется.
            </p>
            <p>
              Секретный ключ никогда не отправляется в браузер и не сохраняется в памяти вкладки.
              Для подключения задайте <span className="font-mono text-slate-200">BYBIT_API_KEY</span>{' '}
              и <span className="font-mono text-slate-200">BYBIT_API_SECRET</span> (и при желании{' '}
              <span className="font-mono text-slate-200">BYBIT_ENV</span>: demo, testnet или mainnet)
              в переменных окружения сервера.
            </p>
          </div>
        </div>
      </section>

      {/* Owner Session Card */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1C2635] bg-[#0E141D] px-5 py-4">
        <div>
          <div className="text-[13.5px] font-bold text-white">
            Сессия владельца:{' '}
            <span className="font-mono text-slate-200">{username || 'owner'}</span>
          </div>
          <p className="mt-0.5 text-[12px] text-slate-400">
            Выход закроет доступ к управлению ботом и реальными ордерами в текущей вкладке.
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#1C2635] bg-[#131B26] px-3.5 text-[12.5px] font-semibold text-slate-200 transition-colors hover:bg-[#1B2635]"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Выйти</span>
        </button>
      </section>
    </div>
  );
}
