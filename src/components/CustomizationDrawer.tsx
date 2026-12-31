import { X, RotateCcw } from 'lucide-react';
import { COLOR_PALETTES } from '../constants/exchanges';
import type {
  BookLayout,
  ColorScheme,
  Density,
  DepthMode,
  ExchangeId,
  FontScale,
  SizeUnit,
  UserSettings,
  VisibleColumns,
  WorkspacePreset,
} from '../types/market';

interface CustomizationDrawerProps {
  open: boolean;
  settings: UserSettings;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToggleExchange: (id: ExchangeId) => void;
  onApplyPreset: (preset: WorkspacePreset) => void;
  onResetDefaults: () => void;
}

const COLUMN_LABELS: Array<{ key: keyof VisibleColumns; label: string }> = [
  { key: 'size', label: 'Объём уровня' },
  { key: 'notional', label: 'Сумма в USD' },
  { key: 'cumulative', label: 'Накопительный объём' },
  { key: 'depthBar', label: 'Полоса глубины' },
];

function SegmentedButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
        active
          ? 'bg-white text-slate-900 shadow-sm dark:bg-[#263246] dark:text-white'
          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5">
      <span className="min-w-0">
        <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
          {label}
        </span>
        {hint && <span className="block text-[11px] text-slate-400">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-[#273245]'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </label>
  );
}

export function CustomizationDrawer({
  open,
  settings,
  onClose,
  onUpdateSettings,
  onResetDefaults,
}: CustomizationDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Закрыть панель настроек"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[1px]"
      />

      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-[#1E2736] dark:bg-[#0F141C]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-[#1E2736]">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Настройка вида
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Только актуальные параметры терминала и стакана
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* Theme & Colors */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              Тема и цветовая схема
            </h3>
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
              <SegmentedButton
                active={settings.theme === 'dark'}
                onClick={() => onUpdateSettings({ theme: 'dark' })}
              >
                Тёмная
              </SegmentedButton>
              <SegmentedButton
                active={settings.theme === 'light'}
                onClick={() => onUpdateSettings({ theme: 'light' })}
              >
                Светлая
              </SegmentedButton>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {(Object.keys(COLOR_PALETTES) as ColorScheme[]).map((scheme) => {
                const pal = COLOR_PALETTES[scheme];
                const active = settings.colorScheme === scheme;
                return (
                  <button
                    key={scheme}
                    type="button"
                    onClick={() => onUpdateSettings({ colorScheme: scheme })}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-50/40 text-slate-900 dark:bg-blue-500/10 dark:text-white'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-[#243044] dark:text-slate-300 dark:hover:bg-[#171F2C]'
                    }`}
                  >
                    <span>{pal.label}</span>
                    <span className="flex items-center gap-1.5">
                      <span className={`h-3 w-3 rounded-full ${pal.bidSolid}`} />
                      <span className={`h-3 w-3 rounded-full ${pal.askSolid}`} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Order Book Options */}
          <div className="space-y-4 border-t border-slate-200 pt-5 dark:border-[#1E2736]">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              Оформление стакана
            </h3>

            <div>
              <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                Расположение стакана
              </span>
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                {(
                  [
                    ['split', 'Вертикально'],
                    ['side-by-side', 'Бок-о-бок'],
                  ] as Array<[BookLayout, string]>
                ).map(([val, lbl]) => (
                  <SegmentedButton
                    key={val}
                    active={settings.bookLayout === val}
                    onClick={() => onUpdateSettings({ bookLayout: val })}
                  >
                    {lbl}
                  </SegmentedButton>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                Глубина (уровней на сторону)
              </span>
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                {([5, 10, 15, 20] as Array<5 | 10 | 15 | 20>).map((d) => (
                  <SegmentedButton
                    key={d}
                    active={settings.depth === d}
                    onClick={() => onUpdateSettings({ depth: d })}
                  >
                    {d}
                  </SegmentedButton>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  Полоса глубины
                </span>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                  {(
                    [
                      ['level', 'Уров.'],
                      ['cumulative', 'Накоп.'],
                    ] as Array<[DepthMode, string]>
                  ).map(([val, lbl]) => (
                    <SegmentedButton
                      key={val}
                      active={settings.depthMode === val}
                      onClick={() => onUpdateSettings({ depthMode: val })}
                    >
                      {lbl}
                    </SegmentedButton>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  Единица объёма
                </span>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                  {(
                    [
                      ['base', settings.symbol],
                      ['quote', 'USD'],
                    ] as Array<[SizeUnit, string]>
                  ).map(([val, lbl]) => (
                    <SegmentedButton
                      key={val}
                      active={settings.sizeUnit === val}
                      onClick={() => onUpdateSettings({ sizeUnit: val })}
                    >
                      {lbl}
                    </SegmentedButton>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  Плотность строк
                </span>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                  {(
                    [
                      ['compact', 'Комп.'],
                      ['normal', 'Норм.'],
                      ['comfortable', 'Своб.'],
                    ] as Array<[Density, string]>
                  ).map(([val, lbl]) => (
                    <SegmentedButton
                      key={val}
                      active={settings.density === val}
                      onClick={() => onUpdateSettings({ density: val })}
                    >
                      {lbl}
                    </SegmentedButton>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  Шрифт цифр
                </span>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#171F2C]">
                  {(['xs', 'sm', 'md', 'lg'] as FontScale[]).map((fs) => (
                    <SegmentedButton
                      key={fs}
                      active={settings.fontScale === fs}
                      onClick={() => onUpdateSettings({ fontScale: fs })}
                    >
                      {fs.toUpperCase()}
                    </SegmentedButton>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                Столбцы (вертикальный режим)
              </span>
              <div className="space-y-0.5">
                {COLUMN_LABELS.map((col) => (
                  <ToggleRow
                    key={col.key}
                    label={col.label}
                    checked={settings.columns[col.key]}
                    onChange={(next) =>
                      onUpdateSettings({
                        columns: { ...settings.columns, [col.key]: next },
                      })
                    }
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <ToggleRow
                label="Подсвечивать крупные стенки"
                checked={settings.highlightWalls}
                onChange={(v) => onUpdateSettings({ highlightWalls: v })}
              />
              {settings.highlightWalls && (
                <label className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Порог стенки ($)</span>
                  <input
                    type="number"
                    min={1000}
                    step={5000}
                    value={settings.wallThresholdUsd}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 0) {
                        onUpdateSettings({ wallThresholdUsd: val });
                      }
                    }}
                    className="w-28 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-right font-mono text-xs text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-[#243044] dark:bg-[#171F2C] dark:text-white"
                  />
                </label>
              )}
              <ToggleRow
                label="Шкала дисбаланса (Bid / Ask)"
                checked={settings.showImbalanceBar}
                onChange={(v) => onUpdateSettings({ showImbalanceBar: v })}
              />
              <ToggleRow
                label="Показывать задержку ответа биржи"
                checked={settings.showLatency}
                onChange={(v) => onUpdateSettings({ showLatency: v })}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-[#1E2736]">
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Сбросить
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            Готово
          </button>
        </div>
      </aside>
    </div>
  );
}
