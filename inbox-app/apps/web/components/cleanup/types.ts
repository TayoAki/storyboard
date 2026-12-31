import type { CleanupAction, CleanupCriteria } from "@app/core";
import type { CleanupBreakdown, CleanupMatch, CleanupPreset, CleanupRunItem, CleanupRunStatus, CleanupScanStatus } from "@app/db";

/** What the cleanup API returns, as it arrives in the browser: dates are text. */
type Wire<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] };

export type ScanView = Wire<CleanupScanStatus>;
export type BreakdownView = Wire<CleanupBreakdown>;
export type MatchView = Wire<CleanupMatch>;
export type RunView = Wire<CleanupRunStatus>;
export type RunItemView = CleanupRunItem;
export type PresetView = Wire<CleanupPreset>;
export type Starter = { id: string; name: string; description?: string; criteria: CleanupCriteria; action: CleanupAction; saved: boolean };

/** Server components pass rows through this so client components get plain data. */
export const toWire = <T,>(value: T): Wire<T> => JSON.parse(JSON.stringify(value));
