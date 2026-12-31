import { CLEANUP_BATCH_SIZE, CLEANUP_RUN_CAP, CLEANUP_SCAN_CAP, plural, type CleanupAction } from "@app/core";
import type { CleanupRunStatus } from "@app/db";
import type { Tone } from "@/components/ui";

/** Words shared by the cleanup screens. Plain functions: usable in server and client components. */

export const count = (value: number) => value.toLocaleString("en-US");
export const conversations = (value: number) => plural(value, "conversation");

/** "Archive 1,204 conversations" */
export function actionSentence(action: CleanupAction, total: number): string {
  const what = conversations(total);
  return action.kind === "archive" ? `Archive ${what}` : action.kind === "mark_read" ? `Mark ${what} as read` : `Archive ${what} and label them “${action.label}”`;
}

export const RUN_STATUS: Record<CleanupRunStatus["status"], { label: string; tone: Tone }> = {
  preparing: { label: "Previewing", tone: "info" },
  queued: { label: "Starting", tone: "info" },
  running: { label: "Running", tone: "info" },
  paused: { label: "Paused", tone: "warn" },
  done: { label: "Finished", tone: "good" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  held: { label: "Held, nothing changed", tone: "warn" },
  undoing: { label: "Putting back", tone: "info" },
  undone: { label: "Undone", tone: "neutral" },
  failed: { label: "Did not run", tone: "bad" },
};

export const isRunActive = (status: CleanupRunStatus["status"]) => ["preparing", "queued", "running", "undoing"].includes(status);

/** One line of counts for a run: only the parts that are not zero. */
export function runCounts(run: Pick<CleanupRunStatus, "done" | "unchanged" | "skipped" | "failed" | "notRun" | "undone" | "undoFailed" | "action">): string {
  const verb = run.action.kind === "mark_read" ? "marked as read" : "archived";
  const parts = [
    run.done > 0 && `${count(run.done)} ${verb}`,
    run.undone > 0 && `${count(run.undone)} put back`,
    run.unchanged > 0 && `${count(run.unchanged)} already ${run.action.kind === "mark_read" ? "read" : "archived"}`,
    run.skipped > 0 && `${count(run.skipped)} skipped because they changed`,
    run.failed > 0 && `${count(run.failed)} failed`,
    run.undoFailed > 0 && `${count(run.undoFailed)} not put back`,
    run.notRun > 0 && `${count(run.notRun)} not reached`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Nothing changed";
}

export const periodWords = (period: string | null) => {
  if (!period) return "";
  const week = /^(\d{4})-W(\d{2})$/.exec(period);
  if (week) return `week ${Number(week[2])} of ${week[1]}`;
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  return month ? new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : period;
};

/** The limits, stated once and reused wherever they matter. */
export const LIMITS = {
  scan: `A preview looks at no more than your ${count(CLEANUP_SCAN_CAP)} most recent conversations. Older ones beyond that are not seen.`,
  run: `One run changes at most ${count(CLEANUP_RUN_CAP)} conversations, oldest first, ${CLEANUP_BATCH_SIZE} at a time. Preview again for the rest.`,
};
