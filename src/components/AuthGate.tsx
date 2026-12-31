import { useState } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';

interface AuthGateProps {
  setupRequired: boolean;
  configuredSource: 'env' | 'claimed' | 'none';
  submitting: boolean;
  error: string | null;
  onSetup: (username: string, password: string) => Promise<boolean>;
  onLogin: (username: string, password: string) => Promise<boolean>;
}

export function AuthGate({
  setupRequired,
  configuredSource,
  submitting,
  error,
  onSetup,
  onLogin,
}: AuthGateProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (setupRequired) {
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim())) {
        setLocalError('Ник: 3–32 символа (латиница, цифры, _ . -).');
        return;
      }
      if (password.length < 8) {
        setLocalError('Пароль должен быть не короче 8 символов.');
        return;
      }
      if (password !== confirm) {
        setLocalError('Пароли не совпадают.');
        return;
      }
      await onSetup(username.trim(), password);
    } else {
      if (!username.trim() || !password) {
        setLocalError('Введите ник и пароль.');
        return;
      }
      await onLogin(username.trim(), password);
    }
  };

  const displayError = localError || error;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#080C12] px-4 py-10 text-[#E5ECF5]">
      <div className="w-full max-w-md rounded-2xl border border-[#1C2635] bg-[#0E141D] p-7 shadow-lg">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
            {setupRequired ? (
              <UserPlus className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
              ErosTrading
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {setupRequired
                ? 'Первая настройка доступа владельца'
                : 'Защищённый вход в торговый терминал'}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
              Ник (логин)
            </span>
            <input
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={setupRequired ? 'Например: trader777' : 'Ваш ник'}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
              Пароль
            </span>
            <input
              type="password"
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired ? 'Минимум 8 символов' : 'Ваш пароль'}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
            />
          </label>

          {setupRequired && (
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                Повторите пароль
              </span>
              <input
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Повторите пароль"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>
          )}

          {displayError && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300">
              {displayError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            {submitting
              ? 'Проверяем…'
              : setupRequired
              ? 'Создать доступ владельца'
              : 'Войти в терминал'}
          </button>
        </form>

        <div className="mt-5 flex items-start gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-[11px] text-slate-500 dark:border-[#1E2736] dark:bg-[#171F2C]/60 dark:text-slate-400">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
          <p>
            {setupRequired || configuredSource === 'claimed'
              ? 'После первого создания доступ закрывается от всех посторонних. Чтобы пароль сохранялся после перезапуска сервера, задайте OWNER_USERNAME и OWNER_PASSWORD в Settings → Secrets.'
              : 'Все операции с балансом, ботом и реальными ордерами защищены проверкой входа на сервере.'}
          </p>
        </div>
      </div>
    </div>
  );
}
