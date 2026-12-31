"use client";

import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { Button, IconButton, type ButtonProps } from "./Button";
import { cx } from "./cx";
import type { Tone } from "./Feedback";
import { Icon, type IconName } from "./Icon";
import { comboKeys } from "./keys";
import { safeFilename } from "./list-logic";

const BANNER_ICON: Record<Tone, IconName> = { neutral: "info", info: "info", accent: "info", good: "check-circle", warn: "alert", bad: "x-circle" };

export type BannerProps = Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  tone?: Tone;
  title: ReactNode;
  /** One or two buttons or links: "Reconnect", "See what changed". */
  actions?: ReactNode;
  /** Shows a close button; called when it is pressed (hide the banner and remember it if it should stay gone). */
  onDismiss?: () => void;
  /** Stays at the top of the page while it scrolls. For states that block work (offline, mailbox disconnected). */
  sticky?: boolean;
};

/**
 * A full-width strip for the state of the whole page or account: mailbox
 * disconnected, read-only, offline, a trial ending. Put it first on the page,
 * above the PageHeader. For a problem with one part of a page use Alert; for
 * the result of an action use a toast.
 */
export function Banner({ tone = "info", title, actions, onDismiss, sticky, className, children, ...rest }: BannerProps) {
  return (
    <div className={cx("ui-banner", `ui-tone-${tone}`, sticky && "ui-banner-sticky", className)} role={tone === "bad" || tone === "warn" ? "alert" : "status"} {...rest}>
      <Icon name={BANNER_ICON[tone]} />
      <div className="ui-banner-text">
        <strong>{title}</strong>
        {children && <span> {children}</span>}
      </div>
      {actions && <div className="ui-banner-actions">{actions}</div>}
      {onDismiss && <IconButton icon="close" label="Dismiss" size="sm" onClick={onDismiss} />}
    </div>
  );
}

/** True on Apple devices, where the main shortcut key is ⌘. False on the server and before the page has loaded. */
function useIsMac(): boolean {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)), []);
  return mac;
}

export type ShortcutHintProps = {
  /** The same spelling useHotkeys takes: "j", "?", "mod+k", "shift+a", "Escape". Several alternatives: ["j", "ArrowDown"]. */
  keys: string | string[];
  /** What the shortcut does, shown after the keys. */
  children?: ReactNode;
  className?: string;
};

/**
 * Shows a keyboard shortcut as key caps, with ⌘ on a Mac and Ctrl elsewhere,
 * so hints and the actual shortcut never drift apart. Hidden on touch-only
 * devices, where there is no keyboard to press.
 */
export function ShortcutHint({ keys, children, className }: ShortcutHintProps) {
  const mac = useIsMac();
  const combos = Array.isArray(keys) ? keys : [keys];
  return (
    <span className={cx("ui-shortcut", className)}>
      {combos.map((combo, index) => (
        <span key={combo} className="ui-shortcut-combo">
          {index > 0 && <span className="ui-shortcut-or"> or </span>}
          {comboKeys(combo, mac).map((cap, at) => (
            <kbd key={at} className="ui-kbd">
              {cap}
            </kbd>
          ))}
        </span>
      ))}
      {children && <span className="ui-shortcut-text">{children}</span>}
    </span>
  );
}

export type DownloadContent = string | Blob | ArrayBuffer | Uint8Array;

/**
 * Saves text or bytes made in the browser as a file. The name is cleaned
 * first (no slashes, no reserved characters), so text from an email subject
 * or a rule name is safe to use in it. Returns the name that was used.
 */
export function downloadFile(name: string, content: DownloadContent, type = "text/plain;charset=utf-8"): string {
  const filename = safeFilename(name);
  const blob = content instanceof Blob ? content : new Blob([content as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the data is released.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return filename;
}

export type DownloadButtonProps = Omit<ButtonProps, "onClick" | "type" | "content"> & {
  /** Suggested file name. Cleaned before use. */
  filename: string;
  /** Either a same-site address to fetch the file from (an export route)… */
  href?: string;
  /** …or a function that makes the content now: `() => JSON.stringify(rows)`. May be async. */
  content?: () => DownloadContent | Promise<DownloadContent>;
  /** MIME type for `content`. Default text/plain. */
  type?: string;
  /** Called with the saved file's name, or with the error text. */
  onDone?: (result: { ok: true; filename: string } | { ok: false; error: string }) => void;
};

/**
 * A button that saves a file: from an export route (`href`) or from data
 * already on the page (`content`). Shows progress, reports failure in place,
 * and never opens another origin: `href` must start with "/".
 */
export function DownloadButton({ filename, href, content, type, onDone, icon = "download", children = "Download", disabled, ...rest }: DownloadButtonProps) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  useEffect(() => {
    if (state !== "failed") return;
    const timer = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(timer);
  }, [state]);
  const run = async () => {
    setState("busy");
    try {
      let data: DownloadContent;
      if (content) data = await content();
      else if (href && href.startsWith("/") && !href.startsWith("//")) {
        const response = await fetch(href);
        if (!response.ok) throw new Error(`The file could not be made (${response.status}).`);
        data = await response.blob();
      } else throw new Error("Nothing to download.");
      const used = downloadFile(filename, data, type);
      setState("idle");
      onDone?.({ ok: true, filename: used });
    } catch (error) {
      setState("failed");
      onDone?.({ ok: false, error: error instanceof Error ? error.message : "The download failed." });
    }
  };
  return (
    <Button icon={state === "failed" ? "alert" : icon} loading={state === "busy"} disabled={disabled} onClick={run} {...rest}>
      <span aria-live="polite">{state === "failed" ? "Could not download" : children}</span>
    </Button>
  );
}
