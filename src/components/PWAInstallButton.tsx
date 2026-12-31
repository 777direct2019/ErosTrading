import { useState } from 'react';
import { Download, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="Установить ErosTrading как приложение на ПК или телефон"
        aria-label="Установить приложение"
        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#1C2635] bg-[#131B26] px-2.5 text-[12.5px] font-semibold text-slate-200 transition-colors hover:border-[#2563EB]/60 hover:bg-[#1B2635] hover:text-white lg:px-3"
      >
        <Download className="h-4 w-4 text-[#60A5FA]" />
        <span className="hidden lg:inline">Установить</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Установка ErosTrading"
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#1C2635] bg-[#0E141D] p-5 text-[#E5ECF5] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="ErosTrading"
                  className="h-11 w-11 rounded-xl border border-[#1E2D45]"
                />
                <div>
                  <h2 className="text-[16px] font-extrabold text-white">
                    Установить ErosTrading
                  </h2>
                  <p className="text-[12px] text-slate-400">
                    Отдельное окно и ярлык на рабочем столе
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-[#1B2635] hover:text-white"
                aria-label="Закрыть"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-4 rounded-xl border border-[#F59E0B]/40 bg-[#231B0E] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#FCD34D]">
                Сейчас сайт открыт внутри окна предпросмотра. Чтобы браузер показал кнопку установки, откройте ссылку приложения в обычной вкладке <strong>Chrome</strong> или <strong>Edge</strong>.
              </div>
            )}

            <div className="mt-4 space-y-3">
              {isIOS ? (
                <div className="rounded-xl border border-[#1C2635] bg-[#0B1018] p-3.5">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-white">
                    <Smartphone className="h-4 w-4 text-[#60A5FA]" />
                    <span>На iPhone / iPad (Safari)</span>
                  </div>
                  <ol className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-slate-300">
                    <li className="flex items-center gap-1.5">
                      <span>1. Нажмите кнопку «Поделиться»</span>
                      <Share className="inline h-3.5 w-3.5 text-[#60A5FA]" />
                      <span>внизу экрана.</span>
                    </li>
                    <li>2. Выберите пункт «На экран „Домой“».</li>
                    <li>3. Нажмите «Добавить» — иконка появится рядом с приложениями.</li>
                  </ol>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-[#1C2635] bg-[#0B1018] p-3.5">
                    <div className="flex items-center gap-2 text-[13px] font-bold text-white">
                      <Monitor className="h-4 w-4 text-[#60A5FA]" />
                      <span>На ПК (Chrome или Edge)</span>
                    </div>
                    <ol className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-slate-300">
                      <li>1. Откройте ErosTrading в отдельной вкладке браузера.</li>
                      <li>
                        2. Нажмите значок установки справа в адресной строке (или меню <strong>⋮ → Транслировать, сохранить и поделиться → Установить страницу как приложение</strong>).
                      </li>
                      <li>
                        3. Подтвердите «Установить» — появится отдельное окно и ярлык на рабочем столе / в панели задач.
                      </li>
                    </ol>
                  </div>

                  <div className="rounded-xl border border-[#1C2635] bg-[#0B1018] p-3.5">
                    <div className="flex items-center gap-2 text-[13px] font-bold text-white">
                      <Smartphone className="h-4 w-4 text-[#34D399]" />
                      <span>На телефоне (Android / iPhone)</span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-300">
                      В <strong>Android Chrome</strong> нажмите меню <strong>⋮ → Установить приложение</strong>. В <strong>iPhone Safari</strong> — кнопка «Поделиться» → <strong>На экран «Домой»</strong>.
                    </p>
                  </div>
                </>
              )}
            </div>

            <p className="mt-3.5 text-[11.5px] leading-snug text-slate-400">
              Бот продолжает работать на сервере 24/7, даже если закрыть окно приложения или выключить ПК.
            </p>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 inline-flex h-10 w-full items-center justify-center rounded-lg bg-[#2563EB] text-[13px] font-bold text-white transition-colors hover:bg-[#1D4ED8]"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </>
  );
}
