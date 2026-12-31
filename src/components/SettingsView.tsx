import { useState } from 'react';
import { Download, RotateCcw, Save, Trash2, Upload, Volume2 } from 'lucide-react';
import { BUILTIN_PRESETS, EXCHANGES } from '../constants/exchanges';
import type { ExchangeId, UserSettings, WorkspacePreset } from '../types/market';
import { playSpreadAlertSound } from '../utils/sound';

interface SettingsViewProps {
  settings: UserSettings;
  customPresets: WorkspacePreset[];
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUpdateExchangeFee: (id: ExchangeId, fee: number) => void;
  onApplyPreset: (preset: WorkspacePreset) => void;
  onSavePreset: (name: string, description: string) => void;
  onDeletePreset: (id: string) => void;
  onExportJson: () => string;
  onImportJson: (jsonText: string) => { ok: boolean; message: string };
  onResetDefaults: () => void;
}

export function SettingsView({
  settings,
  customPresets,
  onUpdateSettings,
  onUpdateExchangeFee,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onExportJson,
  onImportJson,
  onResetDefaults,
}: SettingsViewProps) {
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [jsonBuffer, setJsonBuffer] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSavePreset = () => {
    if (!presetName.trim()) return;
    onSavePreset(presetName, presetDesc);
    setPresetName('');
    setPresetDesc('');
    setFeedback({ type: 'ok', text: 'Пресет сохранён в браузере.' });
  };

  const handleExportDownload = () => {
    const json = onExportJson();
    setJsonBuffer(json);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `erostrading-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'ok', text: 'Файл конфигурации выгружен.' });
  };

  const handleImport = () => {
    if (!jsonBuffer.trim()) {
      setFeedback({ type: 'err', text: 'Вставьте JSON-конфигурацию в поле выше.' });
      return;
    }
    const result = onImportJson(jsonBuffer);
    setFeedback({ type: result.ok ? 'ok' : 'err', text: result.message });
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* Exchange Fees */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Комиссии бирж (тейкер, %)
        </h2>
        <p className="mt-0.5 mb-4 text-xs text-slate-500 dark:text-slate-400">
          Используются в чистом спреде, матрице, графике и калькуляторе VWAP. Укажите ваши реальные VIP-ставки.
        </p>

        <div className="divide-y divide-slate-100 dark:divide-[#1A2230]">
          {EXCHANGES.map((ex) => (
            <div key={ex.id} className="flex items-center justify-between py-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: ex.accentHex }}
                />
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {ex.name}
                </span>
                <span className="text-xs text-slate-400">{ex.quote}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.01}
                  value={settings.exchangeFees[ex.id] ?? ex.defaultFeePct}
                  onChange={(e) => onUpdateExchangeFee(ex.id, Number(e.target.value))}
                  className="w-20 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                />
                <span className="font-mono text-xs text-slate-400">%</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Alerts Rules */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Сигналы и уведомления по спреду
        </h2>
        <p className="mt-0.5 mb-4 text-xs text-slate-500 dark:text-slate-400">
          Настройте порог срабатывания, тип спреда, задержку между повторами и звуковой сигнал.
        </p>

        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Порог спреда (%)</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.01}
                value={settings.alertThresholdPct}
                onChange={(e) =>
                  onUpdateSettings({ alertThresholdPct: Math.max(0, Number(e.target.value) || 0) })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-500 dark:text-slate-400">Пауза между сигналами (сек)</span>
              <input
                type="number"
                min={3}
                max={300}
                step={1}
                value={settings.alertCooldownSec}
                onChange={(e) =>
                  onUpdateSettings({
                    alertCooldownSec: Math.min(300, Math.max(3, Number(e.target.value) || 15)),
                  })
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
              />
            </label>
          </div>

          <div className="flex items-center gap-2 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
            <button
              type="button"
              onClick={() => onUpdateSettings({ alertUseNet: false })}
              className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                !settings.alertUseNet
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              По грязному спреду
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ alertUseNet: true })}
              className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                settings.alertUseNet
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              По чистому (после комиссий)
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={settings.alertSound}
                onChange={(e) => onUpdateSettings({ alertSound: e.target.checked })}
                className="h-4 w-4 accent-blue-600"
              />
              <span>Звуковой сигнал при срабатывании</span>
            </label>
            <button
              type="button"
              onClick={playSpreadAlertSound}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#243044] dark:text-slate-200 dark:hover:bg-[#1C2636]"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              Проверить звук
            </button>
          </div>
        </div>
      </section>

      {/* Presets */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Пресеты рабочего пространства
        </h2>
        <p className="mt-0.5 mb-4 text-xs text-slate-500 dark:text-slate-400">
          Сохраняйте свои раскладки (например, отдельно для скальпинга BTC и арбитража альткоинов).
        </p>

        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Название пресета"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
          />
          <input
            type="text"
            value={presetDesc}
            onChange={(e) => setPresetDesc(e.target.value)}
            placeholder="Короткое описание"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
          />
          <button
            type="button"
            onClick={handleSavePreset}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Сохранить
          </button>
        </div>

        <div className="space-y-2">
          {[...customPresets, ...BUILTIN_PRESETS].map((preset) => (
            <div
              key={preset.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2.5 dark:border-[#243044]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {preset.name}
                  </span>
                  {!preset.builtin && (
                    <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      мой пресет
                    </span>
                  )}
                </div>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {preset.description}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onApplyPreset(preset);
                    setFeedback({ type: 'ok', text: `Применён пресет «${preset.name}».` });
                  }}
                  className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-200 dark:bg-[#1C2636] dark:text-slate-100 dark:hover:bg-[#27354A]"
                >
                  Применить
                </button>
                {!preset.builtin && (
                  <button
                    type="button"
                    onClick={() => onDeletePreset(preset.id)}
                    aria-label={`Удалить пресет ${preset.name}`}
                    className="rounded-md p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Export / Import */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2736] dark:bg-[#121821]">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Экспорт, импорт и сброс
        </h2>
        <p className="mt-0.5 mb-4 text-xs text-slate-500 dark:text-slate-400">
          Переносите свою конфигурацию между браузерами или сохраните резервную копию настроек.
        </p>

        <textarea
          value={jsonBuffer}
          onChange={(e) => setJsonBuffer(e.target.value)}
          rows={6}
          placeholder='Нажмите «Экспорт», чтобы получить JSON, или вставьте ранее сохранённую конфигурацию…'
          className="mb-3 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#141B26] dark:text-slate-200"
        />

        {feedback && (
          <p
            className={`mb-3 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {feedback.text}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportDownload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Экспорт JSON
          </button>
          <button
            type="button"
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#243044] dark:bg-[#171F2C] dark:text-slate-200 dark:hover:bg-[#1F2A3B]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Импортировать
          </button>
          <button
            type="button"
            onClick={() => {
              onResetDefaults();
              setFeedback({ type: 'ok', text: 'Настройки сброшены к значениям по умолчанию.' });
            }}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Сбросить всё
          </button>
        </div>
      </section>
    </div>
  );
}
