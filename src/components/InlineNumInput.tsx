import { useEffect, useState } from 'react';

interface InlineNumInputProps {
  value: number;
  min?: number;
  max?: number;
  title?: string;
  className?: string;
  allowZero?: boolean;
  onCommit: (next: number) => void;
}

export function InlineNumInput({
  value,
  min = 0,
  max,
  title,
  className = '',
  allowZero = false,
  onCommit,
}: InlineNumInputProps) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  // Sync external updates only while not actively typing so polling never overwrites draft
  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = () => {
    const normalized = draft.replace(',', '.').trim();
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    if (!allowZero && parsed <= 0) {
      setDraft(String(value));
      return;
    }
    let next = Math.max(min, parsed);
    if (max !== undefined) next = Math.min(max, next);
    if (Math.abs(next - value) < 1e-12) {
      setDraft(String(value));
      return;
    }
    onCommit(next);
    setDraft(String(next));
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      title={title}
      value={draft}
      onFocus={(e) => {
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(String(value));
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}
