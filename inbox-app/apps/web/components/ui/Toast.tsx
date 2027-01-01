"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import { Portal } from "./layers";

export type ToastTone = "neutral" | "good" | "bad" | "warn";
export type ToastOptions = {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** Milliseconds before it disappears. Default 5000 (8000 for errors). 0 keeps it until dismissed. */
  duration?: number;
  /** One optional action, for example Undo. */
  action?: { label: string; onClick: () => void; /** The key that does the same, drawn beside the label. */ hint?: string };
};
type Item = ToastOptions & { id: number };

export type ToastApi = {
  (options: ToastOptions): number;
  /** Shorthand for a green confirmation. */
  success: (title: ReactNode, description?: ReactNode) => number;
  /** Shorthand for an error message. */
  error: (title: ReactNode, description?: ReactNode) => number;
  dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastApi | null>(null);
const ICONS: Record<ToastTone, IconName> = { neutral: "info", good: "check-circle", bad: "x-circle", warn: "alert" };

/** Mounted once in the app shell. Provides `useToast()` and draws the stack of messages. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const api = useMemo<ToastApi>(() => {
    const show = (options: ToastOptions) => {
      const id = nextId.current++;
      setItems((current) => [...current.slice(-3), { ...options, id }]);
      const duration = options.duration ?? (options.tone === "bad" ? 8000 : 5000);
      if (duration > 0) timers.current.set(id, setTimeout(() => dismiss(id), duration));
      return id;
    };
    return Object.assign(show, {
      success: (title: ReactNode, description?: ReactNode) => show({ title, description, tone: "good" }),
      error: (title: ReactNode, description?: ReactNode) => show({ title, description, tone: "bad" }),
      dismiss,
    });
  }, [dismiss]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Portal>
        {/* Two live regions that always exist, so screen readers announce what is added to them. */}
        <div className="ui-toasts" aria-label="Notifications" role="region">
          <div role="status" aria-live="polite" className="ui-toast-list">
            {items.filter((item) => item.tone !== "bad").map((item) => <ToastCard key={item.id} item={item} dismiss={dismiss} />)}
          </div>
          <div role="alert" aria-live="assertive" className="ui-toast-list">
            {items.filter((item) => item.tone === "bad").map((item) => <ToastCard key={item.id} item={item} dismiss={dismiss} />)}
          </div>
        </div>
      </Portal>
    </ToastContext.Provider>
  );
}

function ToastCard({ item, dismiss }: { item: Item; dismiss: (id: number) => void }) {
  const tone = item.tone ?? "neutral";
  return (
    <div className={cx("ui-toast", `ui-toast-${tone}`)}>
      <Icon name={ICONS[tone]} className="ui-toast-icon" />
      <div className="ui-toast-text">
        <div className="ui-toast-title">{item.title}</div>
        {item.description && <div className="ui-muted">{item.description}</div>}
      </div>
      {item.action && (
        <button
          type="button"
          className="ui-btn ui-btn-ghost ui-btn-sm"
          onClick={() => {
            item.action?.onClick();
            dismiss(item.id);
          }}
        >
          {item.action.label}{item.action.hint && <kbd className="ui-kbd">{item.action.hint}</kbd>}
        </button>
      )}
      <IconButton icon="close" label="Dismiss" size="sm" onClick={() => dismiss(item.id)} />
    </div>
  );
}

/** `const toast = useToast(); toast.success("Rule saved")`. Client components only. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast needs <ToastProvider> (the app shell provides it).");
  return api;
}
