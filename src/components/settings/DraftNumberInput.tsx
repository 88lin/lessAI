import { useEffect, useRef, useState } from "react";

interface DraftNumberInputProps {
  value: number;
  min?: number;
  step?: number;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

export function DraftNumberInput({
  value,
  min,
  step,
  onChange,
  onBlur
}: DraftNumberInputProps) {
  const [text, setText] = useState(() =>
    Number.isFinite(value) ? String(value) : ""
  );
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setText(Number.isFinite(value) ? String(value) : "");
    }
  }, [value]);

  return (
    <input
      type="number"
      min={min}
      step={step}
      value={text}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(event) => {
        setText(event.target.value);
        onChange(event);
      }}
      onBlur={(event) => {
        focusedRef.current = false;
        onBlur?.(event);
        const next = Number.parseFloat(event.target.value);
        const fallback = Number.isFinite(value) ? value : (min ?? 0);
        const normalized = Number.isFinite(next) ? next : fallback;
        setText(String(Math.max(min ?? -Infinity, normalized)));
      }}
    />
  );
}
