"use client";

import { useEffect, useState } from "react";
import { Button, type ButtonProps } from "./Button";

export type CopyButtonProps = Omit<ButtonProps, "onClick" | "children"> & {
  /** The text put on the clipboard. */
  text: string;
  /** Button label. Default "Copy". */
  label?: string;
};

/** Copies text to the clipboard and says so for two seconds. */
export function CopyButton({ text, label = "Copy", size = "sm", ...rest }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      size={size}
      icon={state === "copied" ? "check" : "copy"}
      onClick={() => navigator.clipboard.writeText(text).then(() => setState("copied"), () => setState("failed"))}
      {...rest}
    >
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : label}</span>
    </Button>
  );
}

type TimeValue = Date | string | number;
const FULL: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

/**
 * A date and time in the reader's own time zone. The server renders it in UTC
 * and the browser corrects it after loading, so a server component can pass a Date straight in.
 */
export function DateTime({ value, dateOnly, className }: { value: TimeValue; dateOnly?: boolean; className?: string }) {
  const date = new Date(value);
  const options: Intl.DateTimeFormatOptions = dateOnly ? { dateStyle: "medium" } : FULL;
  const [text, setText] = useState(() => new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(date));
  const time = date.getTime();
  useEffect(() => setText(new Intl.DateTimeFormat("en", dateOnly ? { dateStyle: "medium" } : FULL).format(new Date(time))), [time, dateOnly]);
  return (
    <time className={className} dateTime={date.toISOString()}>
      {text}
    </time>
  );
}

const STEPS: [number, Intl.RelativeTimeFormatUnit][] = [[60, "second"], [60, "minute"], [24, "hour"], [7, "day"], [4.35, "week"], [12, "month"], [Infinity, "year"]];

function relative(time: number, now: number): string {
  let amount = (time - now) / 1000;
  if (Math.abs(amount) < 45) return "just now";
  for (const [size, unit] of STEPS) {
    if (Math.abs(amount) < size) return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(Math.round(amount), unit);
    amount /= size;
  }
  return "";
}

/** "5 minutes ago", kept up to date. Hover or focus shows the full date. Shows the full UTC date until the browser takes over. */
export function RelativeTime({ value, className }: { value: TimeValue; className?: string }) {
  const date = new Date(value);
  const time = date.getTime();
  const full = new Intl.DateTimeFormat("en", { ...FULL, timeZone: "UTC" }).format(date);
  const [text, setText] = useState<string | null>(null);
  const [title, setTitle] = useState(full);
  useEffect(() => {
    const update = () => setText(relative(time, Date.now()));
    update();
    setTitle(new Intl.DateTimeFormat("en", FULL).format(new Date(time)));
    const timer = setInterval(update, 30_000);
    return () => clearInterval(timer);
  }, [time]);
  return (
    <time className={className} dateTime={date.toISOString()} title={title}>
      {text ?? full}
    </time>
  );
}
