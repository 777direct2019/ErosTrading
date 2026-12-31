import { AlertTriangle, TrendingDown, TrendingUp, X, Zap } from 'lucide-react';
import type { AppNotice } from '../hooks/useNotifications';

interface ToastStackProps {
  toasts: AppNotice[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (!toasts.length) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const icon =
          toast.kind === 'trade_open' ? (
            <TrendingUp className="h-4 w-4 shrink-0 text-blue-500" aria-hidden="true" />
          ) : toast.kind === 'trade_close' ? (
            toast.title.includes('плюс') ? (
              <TrendingUp className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
            ) : (
              <TrendingDown className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
            )
          ) : toast.kind === 'risk' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
          ) : (
            <Zap className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          );

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-lg backdrop-blur dark:border-[#243044] dark:bg-[#121821]/95"
          >
            <div className="mt-0.5">{icon}</div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white">{toast.title}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                {toast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Закрыть уведомление"
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
