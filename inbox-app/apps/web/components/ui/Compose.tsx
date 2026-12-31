"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";
import { useFieldProps } from "./Field";
import { Icon } from "./Icon";
import { addRecipients, formatRecipient, isEmail, type Recipient } from "./recipients";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type ComposeFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "defaultValue" | "onChange" | "onSubmit" | "rows"> & {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Ctrl+Enter (Cmd+Enter on a Mac): send. */
  onSubmit?: (value: string) => void;
  /** Fewest and most lines shown before the field scrolls. Defaults 6 and 24. */
  minRows?: number;
  maxRows?: number;
  /** With maxLength, the counter turns red when it is passed; typing is not cut off, so a paste is never lost. */
  maxLength?: number;
  /** Controls under the text at the left: for example a "Use a template" button. */
  toolbar?: ReactNode;
  ref?: Ref<HTMLTextAreaElement>;
};

/**
 * The body of an email: plain text that grows with what is written, keeps
 * line breaks as typed, and counts characters. No formatting, no HTML.
 * Put it in a Field for the label.
 */
export function ComposeField({ value, defaultValue, onChange, onSubmit, minRows = 6, maxRows = 24, maxLength, toolbar, className, ref, onKeyDown, ...rest }: ComposeFieldProps) {
  const [inner, setInner] = useState(defaultValue ?? "");
  const text = value ?? inner;
  const area = useRef<HTMLTextAreaElement | null>(null);
  const field = useFieldProps(rest);

  // Grow to fit the text, between minRows and maxRows.
  useIsoLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const styles = getComputedStyle(element);
    const line = parseFloat(styles.lineHeight) || 22;
    const chrome = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom) + parseFloat(styles.borderTopWidth) + parseFloat(styles.borderBottomWidth);
    element.style.height = "auto";
    const wanted = Math.max(minRows * line, Math.min(maxRows * line, element.scrollHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom)));
    element.style.height = `${Math.ceil(wanted + chrome)}px`;
    element.style.overflowY = element.scrollHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom) > maxRows * line ? "auto" : "hidden";
  }, [text, minRows, maxRows]);

  const over = maxLength !== undefined && text.length > maxLength;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <div className={cx("ui-compose", className)}>
      <textarea
        {...rest}
        {...field}
        ref={(node) => {
          area.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        className="ui-input ui-compose-text"
        rows={minRows}
        value={text}
        spellCheck={rest.spellCheck ?? true}
        aria-invalid={field["aria-invalid"] || over || undefined}
        onChange={(event) => {
          if (value === undefined) setInner(event.target.value);
          onChange?.(event.target.value);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && onSubmit && !event.defaultPrevented) {
            event.preventDefault();
            onSubmit(text);
          }
        }}
      />
      <div className="ui-compose-foot">
        <div className="ui-compose-tools">{toolbar}</div>
        <span className={cx("ui-compose-count", over && "ui-compose-over")} aria-live={over ? "polite" : "off"}>
          {over ? `${(text.length - maxLength).toLocaleString("en")} over the limit of ${maxLength.toLocaleString("en")}` : maxLength !== undefined ? `${text.length.toLocaleString("en")} / ${maxLength.toLocaleString("en")}` : `${words.toLocaleString("en")} ${words === 1 ? "word" : "words"} · ${text.length.toLocaleString("en")} characters`}
        </span>
      </div>
    </div>
  );
}

export type RecipientInputProps = {
  value?: Recipient[];
  defaultValue?: Recipient[];
  onChange?: (value: Recipient[]) => void;
  /** With a name, the addresses are also submitted with the form as one comma-separated value. */
  name?: string;
  placeholder?: string;
  /** Most recipients allowed. */
  max?: number;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  className?: string;
};

/**
 * Email recipients as chips. Type an address and press Enter, comma,
 * semicolon, Tab or Space to add it; paste a whole list (commas, semicolons,
 * new lines, or "Name <address>") and each valid address becomes a chip while
 * the rest stays in the box to fix. Left/Right move onto the chips;
 * Backspace or Delete removes the chip in focus; Enter on a chip edits it.
 */
export function RecipientInput({ value, defaultValue, onChange, name, placeholder, max, disabled, className, ...rest }: RecipientInputProps) {
  const [inner, setInner] = useState(defaultValue ?? []);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const field = useFieldProps(rest);
  const list = value ?? inner;

  const set = (next: Recipient[]) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  /** Adds everything valid in `text`; what is not an address stays in the box. Returns true when nothing was left over. */
  const add = (text: string): boolean => {
    if (!text.trim()) return true;
    const result = addRecipients(list, text, max);
    const added = result.recipients.length - list.length;
    if (added) set(result.recipients);
    setDraft(result.rejected.join(", "));
    const full = max !== undefined && result.recipients.length >= max && result.rejected.length > 0;
    setProblem(result.rejected.length === 0 ? null : full ? `No more than ${max} recipients.` : result.rejected.length === 1 ? `“${result.rejected[0]}” is not an email address.` : `${result.rejected.length} entries are not email addresses. Fix or remove them.`);
    setNote(`${added ? `Added ${added}. ` : ""}${result.duplicates ? `${result.duplicates} already in the list. ` : ""}`);
    return result.rejected.length === 0;
  };

  const focusChip = (index: number) => chips.current?.querySelectorAll<HTMLElement>("[data-chip]")[index]?.focus();
  const remove = (index: number, focusNext = true) => {
    const gone = list[index];
    set(list.filter((_, at) => at !== index));
    if (gone) setNote(`Removed ${gone.email}.`);
    if (!focusNext) return;
    // After the list re-renders, focus the chip now in that place, or the text box when it was the last.
    requestAnimationFrame(() => (index < list.length - 1 ? focusChip(index) : input.current?.focus()));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const atStart = event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0;
    if (["Enter", ",", ";"].includes(event.key) || (event.key === " " && isEmail(draft))) {
      if (draft.trim() || event.key !== "Enter") event.preventDefault();
      add(draft);
    } else if (event.key === "Tab" && draft.trim() && !event.shiftKey) {
      // Tab adds the address and moves on only when it was valid.
      if (!add(draft)) event.preventDefault();
    } else if ((event.key === "Backspace" || event.key === "ArrowLeft") && atStart && list.length) {
      event.preventDefault();
      focusChip(list.length - 1);
    }
  };

  const onChipKey = (event: KeyboardEvent<HTMLSpanElement>, index: number) => {
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      remove(index);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusChip(Math.max(0, index - 1));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (index === list.length - 1) input.current?.focus();
      else focusChip(index + 1);
    } else if (event.key === "Enter" || event.key === "F2") {
      // Edit: the chip's text goes back into the box.
      event.preventDefault();
      const entry = list[index]!;
      remove(index, false);
      setDraft(formatRecipient(entry));
      setProblem(null);
      input.current?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      focusChip(0);
    } else if (event.key === "End") {
      event.preventDefault();
      input.current?.focus();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!/[,;\n\t<]/.test(text) && !/\S\s+\S/.test(text.trim())) return; // a single address: let it paste as text
    event.preventDefault();
    add(draft ? `${draft}, ${text}` : text);
  };

  return (
    <div className={cx("ui-tags ui-recipients", disabled && "ui-tags-disabled", className)} ref={chips} onClick={(event) => event.target === event.currentTarget && input.current?.focus()}>
      {name && <input type="hidden" name={name} value={list.map((entry) => entry.email).join(",")} />}
      {list.map((entry, index) => (
        <span
          key={entry.email}
          className="ui-tag ui-recipient"
          data-chip
          tabIndex={disabled ? undefined : -1}
          // A group, not a button: it holds the real remove button, and is itself only a place for the arrow keys to land.
          role="group"
          aria-label={formatRecipient(entry)}
          aria-keyshortcuts="Delete Enter"
          title={entry.name ? entry.email : undefined}
          onKeyDown={(event) => onChipKey(event, index)}
        >
          <span aria-hidden="true">{entry.name ?? entry.email}</span>
          <button type="button" tabIndex={-1} aria-label={`Remove ${entry.email}`} disabled={disabled} onClick={() => { remove(index, false); input.current?.focus(); }}>
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      <input
        ref={input}
        type="text"
        inputMode="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="off"
        className="ui-tags-input"
        value={draft}
        placeholder={list.length ? undefined : placeholder}
        disabled={disabled}
        onChange={(event) => { setDraft(event.target.value); setProblem(null); }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => add(draft)}
        {...field}
        required={undefined}
        aria-required={field.required}
        aria-label={rest["aria-label"]}
        aria-invalid={field["aria-invalid"] || !!problem || undefined}
      />
      <span className="ui-sr-only" role="status">{note}</span>
      {problem && (
        <span className="ui-error ui-tags-problem" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}
