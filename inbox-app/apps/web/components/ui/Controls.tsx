"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, type ButtonProps, type ButtonVariant } from "./Button";
import { cx } from "./cx";
import { DropdownMenu, type MenuItem } from "./Floating";
import { Icon, type IconName } from "./Icon";

export type SegmentOption<Value extends string> = { value: Value; label: ReactNode; icon?: IconName; disabled?: boolean };
export type SegmentedControlProps<Value extends string> = {
  options: SegmentOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  /** Names the choice for screen readers: "View", "Period". */
  label: string;
  size?: "sm" | "md";
  /** Stretch to the container's width, with equal segments. */
  block?: boolean;
  className?: string;
};

/**
 * One choice from two to five, always visible (a view switch, a period). It
 * is a radio group: one tab stop, Left/Right (or Up/Down) move and choose.
 * For actions that are not a choice, use ButtonGroup.
 */
export function SegmentedControl<Value extends string>({ options, value, onChange, label, size = "md", block, className }: SegmentedControlProps<Value>) {
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const enabled = options.filter((option) => !option.disabled);
    const index = enabled.findIndex((option) => option.value === value);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled[enabled.length - 1] : step ? enabled[(index + step + enabled.length) % enabled.length] : undefined;
    if (!next) return;
    event.preventDefault();
    onChange(next.value);
    root.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  };
  return (
    <div ref={root} className={cx("ui-segmented", size === "sm" && "ui-segmented-sm", block && "ui-segmented-block", className)} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" data-value={option.value} aria-checked={option.value === value} tabIndex={option.value === value ? 0 : -1} disabled={option.disabled} className="ui-segment" onClick={() => onChange(option.value)}>
          {option.icon && <Icon name={option.icon} size={size === "sm" ? 14 : 16} />}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

export type Step = { id: string; label: string; description?: string };
export type StepperProps = {
  steps: Step[];
  /** The id of the step the user is on. Steps before it are drawn as done. */
  current: string;
  /** Makes finished steps buttons, for going back. Never called for the current or later steps. */
  onStepClick?: (id: string) => void;
  /** Names the process: "Set up your mailbox". */
  label: string;
  className?: string;
};

/**
 * The header of a multi-step flow: where you are, what is done, what is
 * left. On narrow screens the labels of the other steps fold away and
 * "Step 2 of 4" is shown instead.
 */
export function Stepper({ steps, current, onStepClick, label, className }: StepperProps) {
  const at = Math.max(0, steps.findIndex((step) => step.id === current));
  return (
    <nav className={cx("ui-stepper", className)} aria-label={label}>
      <p className="ui-stepper-short" aria-hidden="true">
        Step {at + 1} of {steps.length}
      </p>
      <ol>
        {steps.map((step, index) => {
          const state = index < at ? "done" : index === at ? "current" : "todo";
          const body = (
            <>
              <span className="ui-step-mark" aria-hidden="true">
                {state === "done" ? <Icon name="check" size={14} /> : index + 1}
              </span>
              <span className="ui-step-text">
                <span className="ui-step-label">{step.label}</span>
                {step.description && <span className="ui-hint">{step.description}</span>}
              </span>
              <span className="ui-sr-only">{state === "done" ? " (done)" : state === "current" ? " (current step)" : " (not started)"}</span>
            </>
          );
          return (
            <li key={step.id} className={`ui-step ui-step-${state}`} aria-current={state === "current" ? "step" : undefined}>
              {state === "done" && onStepClick ? (
                <button type="button" className="ui-step-body" onClick={() => onStepClick(step.id)}>
                  {body}
                </button>
              ) : (
                <span className="ui-step-body">{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export type SplitButtonProps = Omit<ButtonProps, "iconEnd" | "block"> & {
  /** The other ways to do the same thing: "Send later", "Save as draft". */
  items: MenuItem[];
  /** Names the arrow button: "More ways to send". */
  menuLabel: string;
};

/** A main action with a small arrow that opens related actions (Send ▾ Send later). The two halves are separate buttons. */
export function SplitButton({ items, menuLabel, variant = "secondary", size, disabled, loading, className, children, ...rest }: SplitButtonProps) {
  const arrow: ButtonVariant = variant;
  return (
    <span className={cx("ui-split", className)}>
      <Button variant={variant} size={size} disabled={disabled} loading={loading} {...rest}>
        {children}
      </Button>
      <DropdownMenu
        label={menuLabel}
        items={items}
        trigger={
          <button type="button" className={cx("ui-btn", `ui-btn-${arrow}`, size && size !== "md" && `ui-btn-${size}`, "ui-btn-icon ui-split-arrow")} aria-label={menuLabel} title={menuLabel} disabled={disabled || loading}>
            <Icon name="chevron-down" size={size === "sm" ? 14 : 16} />
          </button>
        }
      />
    </span>
  );
}

export type InlineEditProps = {
  value: string;
  /** Save the new text. Return (or resolve to) an error message to keep the box open and show it; anything else closes it. */
  onSave: (value: string) => void | string | null | Promise<void | string | null>;
  /** What is being edited, for screen readers and the button's title: "Rule name". */
  label: string;
  /** Shown, greyed, when the value is empty. */
  placeholder?: string;
  maxLength?: number;
  /** Refuse an empty value. Default true. */
  required?: boolean;
  disabled?: boolean;
  className?: string;
};

/**
 * Text that turns into a text box when pressed, for renaming things in place.
 * Enter or leaving the box saves; Escape puts the old text back. The text
 * keeps the look of whatever it is inside (a heading, a table cell).
 */
export function InlineEdit({ value, onSave, label, placeholder = "Add…", maxLength, required = true, disabled, className }: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // Set once the box is closing, so the blur that follows does not save a cancelled edit.
  const closing = useRef(false);
  const id = useId();

  useEffect(() => {
    if (editing) input.current?.select();
    else if (refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);

  const stop = (focusBack: boolean) => {
    closing.current = true;
    refocus.current = focusBack;
    setEditing(false);
    setProblem(null);
  };
  const save = async (focusBack: boolean) => {
    if (busy || closing.current) return;
    const next = draft.trim();
    if (next === value.trim()) return stop(focusBack);
    if (required && !next) return setProblem("This cannot be empty.");
    setBusy(true);
    let failure: void | string | null;
    try {
      failure = await onSave(next);
    } catch {
      failure = "Could not save. Try again.";
    }
    setBusy(false);
    if (typeof failure === "string" && failure) {
      setProblem(failure);
      input.current?.focus();
    } else stop(focusBack);
  };

  if (!editing) {
    return (
      <button
        ref={button}
        type="button"
        className={cx("ui-inline-edit", !value && "ui-inline-edit-empty", className)}
        disabled={disabled}
        aria-label={`${label}: ${value || "empty"}. Edit`}
        title={`Edit ${label.toLowerCase()}`}
        onClick={() => {
          closing.current = false;
          setDraft(value);
          setEditing(true);
        }}
      >
        <span className="ui-inline-edit-text">{value || placeholder}</span>
        <Icon name="edit" size={14} className="ui-inline-edit-icon" />
      </button>
    );
  }
  return (
    <span className={cx("ui-inline-edit-box", className)}>
      <input
        ref={input}
        type="text"
        className="ui-input"
        aria-label={label}
        aria-invalid={!!problem || undefined}
        aria-describedby={problem ? id : undefined}
        aria-busy={busy || undefined}
        value={draft}
        maxLength={maxLength}
        readOnly={busy}
        onChange={(event) => {
          setDraft(event.target.value);
          setProblem(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void save(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.nativeEvent.stopImmediatePropagation(); // do not also close a dialog around it
            stop(true);
          }
        }}
        onBlur={() => void save(false)}
      />
      {busy && <span className="ui-spinner ui-spinner-sm" aria-hidden="true" />}
      {problem && (
        <span id={id} className="ui-error" role="alert">
          {problem}
        </span>
      )}
    </span>
  );
}
