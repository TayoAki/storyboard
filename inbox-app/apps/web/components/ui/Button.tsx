import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type Look = {
  /** primary: the main action. secondary (default): everything else. ghost: low emphasis. danger: destructive. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon shown before the label. */
  icon?: IconName;
  /** Icon shown after the label. */
  iconEnd?: IconName;
  /** Stretch to the container's width. */
  block?: boolean;
  /** Keep the label on one line. By default a label that is wider than its container wraps inside the button. */
  nowrap?: boolean;
};

function look({ variant = "secondary", size = "md", block, nowrap }: Look, className?: string) {
  return cx("ui-btn", `ui-btn-${variant}`, size !== "md" && `ui-btn-${size}`, block && "ui-btn-block", nowrap && "ui-btn-nowrap", className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  Look & {
    /** Shows a spinner, sets aria-busy and blocks clicks. */
    loading?: boolean;
    ref?: Ref<HTMLButtonElement>;
  };

/** A button. Defaults to type="button", so it never submits a form by accident: pass type="submit" for that. */
export function Button({ variant, size, icon, iconEnd, block, nowrap, loading, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} className={look({ variant, size, block, nowrap }, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="ui-spinner ui-spinner-sm" aria-hidden="true" /> : icon && <Icon name={icon} size={size === "sm" ? 14 : 16} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={size === "sm" ? 14 : 16} />}
    </button>
  );
}

export type IconButtonProps = Omit<ButtonProps, "icon" | "iconEnd" | "children" | "block" | "nowrap"> & {
  icon: IconName;
  /** Required: what the button does, for screen readers and the hover title. */
  label: string;
};

/** A square button holding only an icon. Default variant is ghost. */
export function IconButton({ icon, label, variant = "ghost", size, loading, className, disabled, type = "button", ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      className={cx(look({ variant, size }), "ui-btn-icon", className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={label}
      title={label}
      {...rest}
    >
      {loading ? <span className="ui-spinner ui-spinner-sm" aria-hidden="true" /> : <Icon name={icon} size={size === "sm" ? 16 : 18} />}
    </button>
  );
}

export type LinkButtonProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & Look & { href: string; children?: ReactNode };

/** A link that looks like a button. Uses next/link for in-app paths and a plain anchor for external URLs. */
export function LinkButton({ variant, size, icon, iconEnd, block, nowrap, className, children, href, ...rest }: LinkButtonProps) {
  const content = (
    <>
      {icon && <Icon name={icon} size={size === "sm" ? 14 : 16} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={size === "sm" ? 14 : 16} />}
    </>
  );
  const classes = look({ variant, size, block, nowrap }, className);
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return (
      <a className={classes} href={href} {...rest}>
        {content}
      </a>
    );
  }
  return (
    <Link className={classes} href={href} {...rest}>
      {content}
    </Link>
  );
}

/** Joins buttons into one segmented control. Give it a label when the group has a shared meaning. */
export function ButtonGroup({ className, label, children, ...rest }: HTMLAttributes<HTMLDivElement> & { label?: string }) {
  return (
    <div className={cx("ui-btn-group", className)} role="group" aria-label={label} {...rest}>
      {children}
    </div>
  );
}
