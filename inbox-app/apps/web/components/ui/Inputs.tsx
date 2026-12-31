"use client";

import { useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";
import { useFieldProps } from "./Field";
import { Icon } from "./Icon";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

/** A text input. Put it inside a Field for a label; on its own it needs aria-label. */
export function Input({ className, type = "text", ...rest }: InputProps) {
  return <input type={type} className={cx("ui-input", className)} {...rest} {...useFieldProps(rest)} />;
}

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> };

export function Textarea({ className, rows = 4, ...rest }: TextareaProps) {
  return <textarea rows={rows} className={cx("ui-input ui-textarea", className)} {...rest} {...useFieldProps(rest)} />;
}

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** Either pass options here or <option> children. */
  options?: SelectOption[];
  /** A first, empty choice such as "Any status". */
  placeholder?: string;
  ref?: Ref<HTMLSelectElement>;
};

/** The browser's own select, styled. Works with keyboards, phones and screen readers as is. */
export function Select({ className, options, placeholder, children, ...rest }: SelectProps) {
  return (
    <span className={cx("ui-select", className)}>
      <select className="ui-input" {...rest} {...useFieldProps(rest)}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <Icon name="chevron-down" size={16} />
    </span>
  );
}

export type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { ref?: Ref<HTMLInputElement> };

/** A number field with minus and plus buttons. Takes min, max and step like a native number input. */
export function NumberInput({ className, ref, disabled, ...rest }: NumberInputProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  const bump = (direction: 1 | -1) => {
    const input = inner.current;
    if (!input) return;
    if (direction === 1) input.stepUp();
    else input.stepDown();
    input.dispatchEvent(new Event("input", { bubbles: true })); // lets React's onChange see the new value
  };
  return (
    <span className={cx("ui-number", className)}>
      <button type="button" className="ui-number-step" aria-label="Decrease" tabIndex={-1} disabled={disabled} onClick={() => bump(-1)}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        className="ui-input"
        disabled={disabled}
        ref={(node) => {
          inner.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        {...rest}
        {...useFieldProps(rest)}
      />
      <button type="button" className="ui-number-step" aria-label="Increase" tabIndex={-1} disabled={disabled} onClick={() => bump(1)}>
        +
      </button>
    </span>
  );
}

export type SearchInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "value" | "defaultValue"> & {
  value?: string;
  defaultValue?: string;
  /** Called on every keystroke with the text. */
  onChange?: (value: string) => void;
  /** Called when the user presses Enter or clears the field. */
  onSearch?: (value: string) => void;
};

/** A search box with a magnifier and a clear button. Give it aria-label (or a Field) to say what it searches. */
export function SearchInput({ className, value, defaultValue, onChange, onSearch, placeholder = "Search", ...rest }: SearchInputProps) {
  const [inner, setInner] = useState(defaultValue ?? "");
  const text = value ?? inner;
  const input = useRef<HTMLInputElement>(null);
  const set = (next: string) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };
  return (
    <span className={cx("ui-search", className)}>
      <Icon name="search" size={16} />
      <input
        ref={input}
        type="search"
        className="ui-input"
        placeholder={placeholder}
        value={text}
        onChange={(event) => set(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onSearch) {
            event.preventDefault();
            onSearch(text);
          }
        }}
        {...rest}
        {...useFieldProps(rest)}
      />
      {text && (
        <button
          type="button"
          className="ui-search-clear"
          aria-label="Clear search"
          onClick={() => {
            set("");
            onSearch?.("");
            input.current?.focus();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </span>
  );
}

type ChoiceProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** The text next to the control. */
  label: ReactNode;
  /** Smaller help text under the label. */
  hint?: ReactNode;
  ref?: Ref<HTMLInputElement>;
};

function Choice({ kind, label, hint, className, ...rest }: ChoiceProps & { kind: "checkbox" | "radio" | "switch" }) {
  return (
    <label className={cx("ui-choice", `ui-choice-${kind}`, rest.disabled && "ui-choice-disabled", className)}>
      <input type={kind === "radio" ? "radio" : "checkbox"} role={kind === "switch" ? "switch" : undefined} {...rest} />
      <span className="ui-choice-text">
        {label}
        {hint && <span className="ui-hint">{hint}</span>}
      </span>
    </label>
  );
}

/** A checkbox with its label. Takes every native checkbox prop (name, checked, defaultChecked, onChange). */
export function Checkbox(props: ChoiceProps) {
  return <Choice kind="checkbox" {...props} />;
}

/** One radio button. Usually you want RadioGroup instead. */
export function Radio(props: ChoiceProps) {
  return <Choice kind="radio" {...props} />;
}

/** An on/off switch for settings that apply at once. It is a checkbox underneath, so it works in forms. */
export function Switch(props: ChoiceProps) {
  return <Choice kind="switch" {...props} />;
}

export type RadioGroupProps = {
  /** The question the group answers. */
  label: ReactNode;
  name: string;
  options: { value: string; label: ReactNode; hint?: ReactNode; disabled?: boolean }[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  hint?: ReactNode;
  error?: ReactNode;
  /** Lay the options out in a row. */
  inline?: boolean;
  className?: string;
};

/** A set of radio buttons with a shared question. Arrow keys move between options (native behaviour). */
export function RadioGroup({ label, name, options, value, defaultValue, onChange, hint, error, inline, className }: RadioGroupProps) {
  return (
    <fieldset className={cx("ui-fieldset", className)} aria-invalid={error ? true : undefined}>
      <legend className="ui-label">{label}</legend>
      {hint && <p className="ui-hint">{hint}</p>}
      <div className={cx("ui-choices", inline && "ui-choices-inline")}>
        {options.map((option) => (
          <Radio
            key={option.value}
            name={name}
            value={option.value}
            label={option.label}
            hint={option.hint}
            disabled={option.disabled}
            checked={value !== undefined ? value === option.value : undefined}
            defaultChecked={value === undefined ? defaultValue === option.value : undefined}
            onChange={() => onChange?.(option.value)}
          />
        ))}
      </div>
      {error && (
        <p className="ui-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
