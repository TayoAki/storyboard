"use client";

import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { cx } from "./cx";
import { useFieldProps } from "./Field";
import { Icon } from "./Icon";

export type TagInputProps = {
  /** The current list. Omit (with defaultValue) to let the component keep it. */
  value?: string[];
  defaultValue?: string[];
  onChange?: (value: string[]) => void;
  /** With a name, the list is also submitted with the form as one comma-separated value. */
  name?: string;
  placeholder?: string;
  /** Return an error message to refuse an entry, or null to accept it. */
  validate?: (entry: string) => string | null;
  /** Most entries allowed. */
  max?: number;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  className?: string;
};

/**
 * A list of short values shown as chips: sender addresses, labels, keywords.
 * Enter, comma or leaving the field adds what was typed; pasting a
 * comma-separated list adds each part; Backspace on an empty field removes the last chip.
 */
export function TagInput({ value, defaultValue, onChange, name, placeholder, validate, max, disabled, className, ...rest }: TagInputProps) {
  const [inner, setInner] = useState(defaultValue ?? []);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const field = useFieldProps(rest);
  const tags = value ?? inner;

  const set = (next: string[]) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  /** Adds each comma-separated part. Returns false if any part was refused. */
  const add = (text: string): boolean => {
    const next = [...tags];
    let refused: string | null = null;
    for (const part of text.split(/[,\n]/).map((entry) => entry.trim()).filter(Boolean)) {
      if (next.includes(part)) continue;
      if (max !== undefined && next.length >= max) refused = `No more than ${max}.`;
      else if (validate?.(part)) refused = validate(part);
      else next.push(part);
    }
    if (next.length !== tags.length) set(next);
    setProblem(refused);
    return !refused;
  };

  const commit = () => {
    if (!draft.trim()) return;
    if (add(draft)) setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      if (draft.trim() || event.key === ",") event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && tags.length) {
      set(tags.slice(0, -1));
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!/[,\n]/.test(text)) return;
    event.preventDefault();
    add(text);
  };

  return (
    <div className={cx("ui-tags", disabled && "ui-tags-disabled", className)} onClick={(event) => event.target === event.currentTarget && input.current?.focus()}>
      {name && <input type="hidden" name={name} value={tags.join(",")} />}
      {tags.map((tag) => (
        <span key={tag} className="ui-tag">
          {tag}
          <button type="button" aria-label={`Remove ${tag}`} disabled={disabled} onClick={() => { set(tags.filter((entry) => entry !== tag)); input.current?.focus(); }}>
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      <input
        ref={input}
        type="text"
        className="ui-tags-input"
        value={draft}
        placeholder={tags.length ? undefined : placeholder}
        disabled={disabled}
        autoComplete="off"
        onChange={(event) => { setDraft(event.target.value); setProblem(null); }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={commit}
        {...field}
        required={undefined}
        aria-required={field.required}
        aria-label={rest["aria-label"]}
        aria-invalid={field["aria-invalid"] || !!problem || undefined}
      />
      {problem && (
        <span className="ui-error ui-tags-problem" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}
