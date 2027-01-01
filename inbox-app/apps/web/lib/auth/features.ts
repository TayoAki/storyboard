import type { FeatureKey } from "@app/core";
import { isStateChanging } from "./policy";

/**
 * Which addresses belong to a feature that a plan can leave out. Only what
 * starts or changes something is refused: looking at what is there and
 * deleting it always work, so nobody is locked out of their own things.
 * What the worker does by itself asks the same question (packages/db/src/billing/limits.ts).
 */
const FEATURES: [RegExp, FeatureKey][] = [
  [/^\/api\/voice(\/|$)/, "voice"],
  [/^\/api\/digest(\/|$)/, "digests"],
  [/^\/api\/(channels|slack-connect)(\/|$)/, "chat"],
  [/^\/api\/projects\/(setup|scan|settings)(\/|$)/, "filing"],
  // Finishing a recording that is running is let through: what was said is not thrown away.
  [/^\/api\/meetings\/(recordings|[^/]+\/record)\/?$/, "recorder"],
];
export function featureUsed(method: string, pathname: string): FeatureKey | null {
  if (!isStateChanging(method) || method.toUpperCase() === "DELETE") return null;
  return FEATURES.find(([path]) => path.test(pathname))?.[1] ?? null;
}
