import type { Tone } from "@/components/ui";

const whole = new Intl.NumberFormat("en-US");
export const count = (value: number) => whole.format(value);
export const plural = (value: number, single: string, many = `${single}s`) => `${count(value)} ${value === 1 ? single : many}`;
/** US dollars, with more digits for small amounts. */
export const dollars = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value >= 1 || value === 0 ? 2 : 5 })}`;
export const cost = (part: { cost: number | null; complete: boolean }) => (part.cost === null ? "Unknown" : `${dollars(part.cost)}${part.complete ? "" : "+"}`);
export function howLong(seconds: number | null): string {
  if (seconds === null) return "Not known";
  if (seconds < 1) return "under 1 s";
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} days`;
}
export function size(bytes: number): string {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) { bytes /= 1024; index++; }
  return `${index === 0 || bytes >= 100 ? Math.round(bytes) : bytes.toFixed(1)} ${units[index]}`;
}
/** "2026-06-09" → "Jun 9". */
export const shortDay = (day: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
/** "auto_reversible" → "Auto reversible". For fixed words from our own code. */
export const words = (value: string) => { const text = value.replace(/[_-]+/g, " "); return text.charAt(0).toUpperCase() + text.slice(1); };
export const query = (values: Record<string, string | number | undefined>) => {
  const text = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)])).toString();
  return text ? `?${text}` : "";
};

export const JOB_STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Waiting", tone: "neutral" }, running: { label: "Running", tone: "info" }, done: { label: "Done", tone: "good" }, dead: { label: "Gave up", tone: "bad" }, held: { label: "Held", tone: "warn" },
};
export const ACTIONS: Record<string, string> = {
  customer_opened: "Asked to look at a customer", customer_viewed: "Looked at a customer", mailbox_paused: "Paused a mailbox", mailbox_resumed: "Resumed a mailbox", job_retried: "Ran a job again",
  flag_changed: "Changed a flag", announcement_made: "Made an announcement", announcement_changed: "Changed an announcement", announcement_ended: "Ended an announcement",
  incident_opened: "Opened an incident", incident_noted: "Added an incident note", price_set: "Set a price", price_removed: "Removed a price", log_exported: "Downloaded the log", sample_filled: "Added sample data",
};
export const TONES = [{ value: "info", label: "For information" }, { value: "warn", label: "Warning" }, { value: "bad", label: "Problem" }];
export const TONE_LABEL: Record<string, string> = Object.fromEntries(TONES.map((tone) => [tone.value, tone.label]));
export const INCIDENT_STATUS: Record<string, { label: string; tone: Tone }> = { open: { label: "Open", tone: "bad" }, watching: { label: "Watching", tone: "warn" }, resolved: { label: "Resolved", tone: "good" } };
/** Long ids and addresses break anywhere instead of pushing the page wide. */
export const WRAP = { overflowWrap: "anywhere" } as const;
/** The same in a table, where a column would otherwise shrink to one letter on a phone. */
export const CELL = { overflowWrap: "anywhere", display: "inline-block", minWidth: "11rem" } as const;
export const LINES = { overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;
