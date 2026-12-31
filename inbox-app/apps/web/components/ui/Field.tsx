"use client";

import { createContext, useContext, useId, type HTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";

type FieldWiring = { id: string; describedBy?: string; invalid: boolean; required: boolean };
const FieldContext = createContext<FieldWiring | null>(null);

/** Used by the kit's inputs to pick up the id and aria attributes from the surrounding Field. */
export function useFieldProps(own: { id?: string; "aria-describedby"?: string; "aria-invalid"?: unknown; required?: boolean }) {
  const field = useContext(FieldContext);
  return {
    id: own.id ?? field?.id,
    "aria-describedby": own["aria-describedby"] ?? field?.describedBy,
    "aria-invalid": (own["aria-invalid"] as boolean | undefined) ?? (field?.invalid || undefined),
    required: own.required ?? (field?.required || undefined),
  };
}

export type FieldProps = {
  label: ReactNode;
  /** Help text under the control. */
  hint?: ReactNode;
  /** Error text. When set, the control is marked invalid and the message is announced. */
  error?: ReactNode;
  /** Marks the control required and shows it in the label. */
  required?: boolean;
  /** Shows "(optional)" after the label. */
  optional?: boolean;
  /** One kit control: Input, Textarea, Select, NumberInput, TagInput or SearchInput. */
  children: ReactNode;
  className?: string;
};

/** Label, hint and error for one control. The control inside is wired up automatically (id, aria-describedby, aria-invalid). */
export function Field({ label, hint, error, required = false, optional, children, className }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("ui-field", className)}>
      <label className="ui-label" htmlFor={id}>
        {label}
        {required && <span className="ui-required" aria-hidden="true"> *</span>}
        {optional && <span className="ui-optional"> (optional)</span>}
      </label>
      <FieldContext.Provider value={{ id, describedBy, invalid: !!error, required }}>{children}</FieldContext.Provider>
      {hint && (
        <p id={hintId} className="ui-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The row of buttons at the end of a form. Put the primary button first; `error` shows a form-level message. */
export function FormActions({ error, children, className, ...rest }: HTMLAttributes<HTMLDivElement> & { error?: ReactNode }) {
  return (
    <div className={cx("ui-form-actions", className)} {...rest}>
      {children}
      {error && (
        <span className="ui-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
