/**
 * Feature flags. To add one, add a line to FLAGS; then ask
 * `flagOn(db, "the-key", mailboxId)` from @app/db, in the web app or the worker.
 * An operator changes it under /admin/flags. Remove the line when the feature
 * has settled.
 *
 * `fallback` is what everyone gets while nobody has changed the flag, and
 * whenever the database cannot be read. Choose the answer that is safe then.
 */
export const FLAGS = {
  "service-announcements": { label: "Announcements in the app", description: "Shows the announcements written in the admin area at the top of every screen.", fallback: true },
} as const satisfies Record<string, FlagDefinition>;

export type FlagDefinition = { label: string; description: string; fallback: boolean };
export type FlagKey = keyof typeof FLAGS;
export const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[];
export const isFlagKey = (key: string): key is FlagKey => Object.hasOwn(FLAGS, key);

/** What an operator set. `target` is the answer chosen for this one mailbox, if any. */
export type FlagSetting = { enabled: boolean; rollout: number; target?: boolean | null };

/**
 * Where a mailbox stands in a flag's rollout: a fixed number from 0 to 99.99.
 * It depends on the flag and the mailbox only, so a mailbox keeps its answer,
 * raising the percentage only ever adds mailboxes, and two flags at 10% do not
 * pick the same ones.
 */
export function rolloutPosition(key: string, mailboxId: string): number {
  let hash = 0x811c9dc5;
  for (const char of `${key}:${mailboxId}`) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  // Final mixing: without it, ids that differ only in the last character land close together.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) % 10_000 / 100;
}

/** Off beats everything; then the choice for this mailbox; then the rollout. */
export function decideFlag(key: string, mailboxId: string, setting: FlagSetting): boolean {
  if (!setting.enabled) return false;
  if (typeof setting.target === "boolean") return setting.target;
  return rolloutPosition(key, mailboxId) < setting.rollout;
}
