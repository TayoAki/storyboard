import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";

export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: Tone;
  icon?: IconName;
  /** Draws a small dot before the text, for live statuses. */
  dot?: boolean;
};

/** A small status label. `Pill` is the same component under its old name. */
export function Badge({ tone = "neutral", icon, dot, className, children, ...rest }: BadgeProps) {
  return (
    <span className={cx("ui-badge", `ui-tone-${tone}`, className)} {...rest}>
      {dot && <span className="ui-badge-dot" aria-hidden="true" />}
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}
export const Pill = Badge;

const ALERT_ICON: Record<Tone, IconName> = { neutral: "info", info: "info", accent: "info", good: "check-circle", warn: "alert", bad: "x-circle" };

export type AlertProps = Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  tone?: Tone;
  title?: ReactNode;
  /** Buttons or links shown at the end. */
  actions?: ReactNode;
};

/** A message in the page flow: a warning, an error, a tip. `Notice` is the same component. Errors and warnings are announced. */
export function Alert({ tone = "info", title, actions, className, children, ...rest }: AlertProps) {
  return (
    <div className={cx("ui-alert", `ui-tone-${tone}`, className)} role={tone === "bad" || tone === "warn" ? "alert" : "status"} {...rest}>
      <Icon name={ALERT_ICON[tone]} />
      <div className="ui-alert-text">
        {title && <div className="ui-alert-title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {actions && <div className="ui-alert-actions">{actions}</div>}
    </div>
  );
}
export const Notice = Alert;

/** A spinning ring. With a label it is announced; without one it is decorative. */
export function Spinner({ size = "md", label, className }: { size?: "sm" | "md" | "lg"; label?: string; className?: string }) {
  return (
    <span className={cx("ui-spinner-wrap", className)} role={label ? "status" : undefined}>
      <span className={cx("ui-spinner", `ui-spinner-${size}`)} aria-hidden="true" />
      {label && <span className="ui-sr-only">{label}</span>}
    </span>
  );
}

export type SkeletonProps = {
  /** Number of text lines to draw. Ignored when height is set. */
  lines?: number;
  width?: number | string;
  /** A fixed-height block instead of text lines. */
  height?: number | string;
  circle?: boolean;
  className?: string;
};

/** A grey placeholder shaped like the content that is loading. Hidden from screen readers: pair it with a label elsewhere. */
export function Skeleton({ lines = 1, width, height, circle, className }: SkeletonProps) {
  if (height !== undefined || circle) {
    const size = height ?? 36;
    return <span className={cx("ui-skeleton", circle && "ui-skeleton-circle", className)} style={{ width: circle ? size : (width ?? "100%"), height: size }} aria-hidden="true" />;
  }
  return (
    <span className={cx("ui-skeleton-lines", className)} style={{ width }} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="ui-skeleton" style={{ width: lines > 1 && index === lines - 1 ? "60%" : "100%" }} />
      ))}
    </span>
  );
}

export type ProgressBarProps = {
  /** Current value. Omit for an indeterminate bar. */
  value?: number;
  max?: number;
  /** What is progressing, for example "Messages checked". */
  label: string;
  /** Show the label and percentage above the bar. Default true. */
  showLabel?: boolean;
  tone?: "accent" | "warn" | "bad";
  className?: string;
};

export function ProgressBar({ value, max = 100, label, showLabel = true, tone = "accent", className }: ProgressBarProps) {
  const percent = value === undefined ? undefined : Math.max(0, Math.min(100, Math.round((value / max) * 100)));
  return (
    <div className={cx("ui-progress", `ui-progress-${tone}`, className)}>
      {showLabel && (
        <div className="ui-progress-head">
          <span>{label}</span>
          {percent !== undefined && <span className="ui-muted">{percent}%</span>}
        </div>
      )}
      <div className="ui-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className={cx("ui-progress-bar", percent === undefined && "ui-progress-indeterminate")} style={percent === undefined ? undefined : { width: `${percent}%` }} />
      </div>
    </div>
  );
}

export type EmptyStateProps = {
  title: ReactNode;
  /** What the user can do next. */
  description?: ReactNode;
  icon?: IconName;
  /** A button or link that starts the next step. */
  action?: ReactNode;
  /** Less padding, for use inside cards and tables. */
  compact?: boolean;
  className?: string;
};

/** Shown where a list would be when there is nothing in it yet. */
export function EmptyState({ title, description, icon = "inbox", action, compact, className }: EmptyStateProps) {
  return (
    <div className={cx("ui-empty", compact && "ui-empty-compact", className)}>
      <Icon name={icon} size={compact ? 20 : 28} />
      <div className="ui-empty-title">{title}</div>
      {description && <div className="ui-muted">{description}</div>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}

export type ErrorStateProps = {
  title?: ReactNode;
  /** The error in plain words. */
  message?: ReactNode;
  /** Usually a "Try again" button. */
  action?: ReactNode;
  compact?: boolean;
  className?: string;
};

/** Shown where content would be when loading it failed. */
export function ErrorState({ title = "Something went wrong", message, action, compact, className }: ErrorStateProps) {
  return (
    <div className={cx("ui-empty ui-empty-error", compact && "ui-empty-compact", className)} role="alert">
      <Icon name="alert" size={compact ? 20 : 28} />
      <div className="ui-empty-title">{title}</div>
      {message && <div className="ui-muted">{message}</div>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}
