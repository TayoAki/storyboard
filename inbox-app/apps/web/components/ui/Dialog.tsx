"use client";

import { useId, useRef, type ReactNode } from "react";
import { IconButton } from "./Button";
import { cx } from "./cx";
import { Portal, useEscape, useFocusTrap, usePresence, useScrollLock } from "./layers";

type SurfaceProps = {
  open: boolean;
  /** Called on Escape, a press on the backdrop, or the close button. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Buttons shown in the footer, right-aligned. */
  footer?: ReactNode;
  children?: ReactNode;
  /** Set false for steps the user must finish: Escape and backdrop presses are then ignored. */
  dismissible?: boolean;
  className?: string;
};

function Surface(props: SurfaceProps & { kind: string }) {
  // Stays mounted briefly after closing so the exit animation can play.
  const { mounted, state, opening } = usePresence(props.open);
  // While closing, keep showing what was there when it was open, even if the caller already cleared it.
  const last = useRef(props);
  if (props.open) last.current = props;
  if (!mounted) return null;
  return (
    <Portal>
      <Panel key={opening} {...(props.open ? props : last.current)} state={state} />
    </Portal>
  );
}

function Panel({ onClose, title, description, footer, children, dismissible = true, className, kind, state }: SurfaceProps & { kind: string; state: "open" | "closing" }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const live = state === "open";
  useEscape(live, () => dismissible && onClose());
  // Focus goes back to the opener as soon as closing starts, not when the animation ends.
  useFocusTrap(panel, live);
  useScrollLock(live);
  return (
    <div className={cx("ui-overlay", kind)} data-state={state} aria-hidden={live ? undefined : true} onPointerDown={(event) => event.target === event.currentTarget && live && dismissible && onClose()}>
      <div ref={panel} className={cx("ui-dialog", className)} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} tabIndex={-1}>
        <header className="ui-dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && (
              <p id={descriptionId} className="ui-muted">
                {description}
              </p>
            )}
          </div>
          {dismissible && <IconButton icon="close" label="Close" size="sm" onClick={onClose} />}
        </header>
        {children != null && <div className="ui-dialog-body">{children}</div>}
        {footer && <footer className="ui-dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export type DialogProps = SurfaceProps & { size?: "sm" | "md" | "lg" };

/** A modal dialog: traps focus, closes on Escape, returns focus to the opener. On phones it sits at the bottom of the screen. */
export function Dialog({ size = "md", className, ...rest }: DialogProps) {
  return <Surface kind="ui-overlay-center" className={cx(`ui-dialog-${size}`, className)} {...rest} />;
}

export type DrawerProps = SurfaceProps & { side?: "right" | "left" | "bottom" };

/** A panel that slides in from an edge. Same behaviour as Dialog; use it for detail views and longer forms. */
export function Drawer({ side = "right", className, ...rest }: DrawerProps) {
  return <Surface kind={`ui-overlay-${side}`} className={cx("ui-drawer", `ui-drawer-${side}`, className)} {...rest} />;
}
