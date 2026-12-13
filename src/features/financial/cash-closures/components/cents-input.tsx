"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { displayCentsInput, editCentsInput } from "../cents-input-edit";

type CentsInputProps = {
  value: number | null;
  onChange: (value: number | null) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
};

export function CentsInput({ value, onChange, disabled, className, ariaLabel }: CentsInputProps) {
  const [text, setText] = useState(() => displayCentsInput(value));
  const justFocused = useRef(false);

  useEffect(() => setText(displayCentsInput(value)), [value]);

  function commitEdit(input: HTMLInputElement, raw: string, caret: number, inputType = "") {
    const edit = editCentsInput(raw, caret, text, inputType);
    if (!edit.accepted) { input.value = text; return; }
    setText(edit.text);
    input.value = edit.text;
    input.setSelectionRange(edit.caret, edit.caret);
    onChange(edit.cents);
  }

  function prepareCharacter(input: HTMLInputElement, character: string | null) {
    if (character === ",") {
      const current = input.value || "0,00";
      if (!input.value) { setText(current); onChange(0); input.value = current; }
      input.setSelectionRange(current.indexOf(",") + 1, current.length);
      return true;
    }
    const start = input.selectionStart ?? 0;
    const comma = input.value.indexOf(",");
    if (character && /^\d$/.test(character) && comma >= 0 && start === input.selectionEnd && start > comma) {
      if (start >= input.value.length) return true;
      input.setSelectionRange(start, start + 1);
    }
    return false;
  }

  return (
    <div className="relative min-w-[140px]">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
        R$
      </span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        disabled={disabled}
        value={text}
        placeholder="0,00"
        onFocus={(event) => { justFocused.current = true; event.currentTarget.select(); }}
        onPointerUp={(event) => {
          if (justFocused.current) event.currentTarget.select();
          justFocused.current = false;
        }}
        onBlur={() => { justFocused.current = false; }}
        onKeyDown={(event) => {
          justFocused.current = false;
          if (!event.ctrlKey && !event.metaKey && !event.altKey && prepareCharacter(event.currentTarget, event.key)) event.preventDefault();
        }}
        onBeforeInput={(event) => {
          const character = (event.nativeEvent as InputEvent).data ?? (event as unknown as { data?: string }).data ?? null;
          if (prepareCharacter(event.currentTarget, character)) event.preventDefault();
        }}
        onPaste={(event) => {
          event.preventDefault();
          justFocused.current = false;
          const input = event.currentTarget;
          const inserted = event.clipboardData.getData("text");
          const start = input.selectionStart ?? 0, end = input.selectionEnd ?? input.value.length;
          commitEdit(input, input.value.slice(0, start) + inserted + input.value.slice(end), start + inserted.length);
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          commitEdit(input, input.value, input.selectionStart ?? input.value.length, (event.nativeEvent as InputEvent).inputType);
        }}
        className={cn(
          "h-10 w-full rounded-md border border-input bg-background py-2 pl-9 pr-3 text-right text-sm tabular-nums ring-offset-background focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
      />
    </div>
  );
}
