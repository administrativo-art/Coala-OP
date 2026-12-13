"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { displayCentsInput, editCentsInput, type CentsInputSelection } from "../cents-input-edit";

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
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingEdit = useRef<{ previous: string; inputType: string; selection: CentsInputSelection } | null>(null);

  useEffect(() => setText(displayCentsInput(value)), [value]);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const capture = (event: InputEvent) => {
      pendingEdit.current = { previous: input.value, inputType: event.inputType ?? "",
        selection: { start: input.selectionStart ?? 0, end: input.selectionEnd ?? input.value.length, data: event.data ?? null } };
    };
    input.addEventListener("beforeinput", capture);
    return () => input.removeEventListener("beforeinput", capture);
  }, []);

  function commitEdit(input: HTMLInputElement, raw: string, caret: number, inputType = "", context = pendingEdit.current) {
    pendingEdit.current = null;
    const edit = editCentsInput(raw, caret, context?.previous ?? text, inputType || context?.inputType, context?.selection);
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
        ref={inputRef}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        disabled={disabled}
        value={text}
        placeholder="0,00"
        onFocus={(event) => { pendingEdit.current = null; justFocused.current = true; event.currentTarget.select(); }}
        onPointerUp={(event) => {
          if (justFocused.current) event.currentTarget.select();
          justFocused.current = false;
        }}
        onBlur={() => { pendingEdit.current = null; justFocused.current = false; }}
        onKeyDown={(event) => {
          justFocused.current = false;
          pendingEdit.current = null;
          if (!event.ctrlKey && !event.metaKey && !event.altKey) {
            if (prepareCharacter(event.currentTarget, event.key)) event.preventDefault();
            else if (event.key.length === 1) {
              const input = event.currentTarget;
              pendingEdit.current = { previous: input.value, inputType: "insertText",
                selection: { start: input.selectionStart ?? 0, end: input.selectionEnd ?? input.value.length, data: event.key } };
            }
          }
        }}
        onBeforeInput={(event) => {
          const character = (event.nativeEvent as InputEvent).data ?? (event as unknown as { data?: string }).data ?? null;
          if (prepareCharacter(event.currentTarget, character)) { pendingEdit.current = null; event.preventDefault(); }
        }}
        onPaste={(event) => {
          event.preventDefault();
          justFocused.current = false;
          const input = event.currentTarget;
          const inserted = event.clipboardData.getData("text");
          const start = input.selectionStart ?? 0, end = input.selectionEnd ?? input.value.length;
          commitEdit(input, input.value.slice(0, start) + inserted + input.value.slice(end), start + inserted.length, "insertFromPaste",
            { previous: input.value, inputType: "insertFromPaste", selection: { start, end, data: inserted } });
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
