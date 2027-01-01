import { ONBOARDING_STEPS, type OnboardingStep } from "@app/core";
import type { Queryable } from "./db";

export { ONBOARDING_STEPS, type OnboardingStep };

/** Names of steps in an earlier version of the setup. */
const RENAMED: Record<string, OnboardingStep> = { mailbox: "welcome", rules: "categories" };

export type OnboardingProgress = {
  step: OnboardingStep;
  /** What the person said they do. */
  role: string | null;
  completedAt: Date | null;
  skippedAt: Date | null;
};

export const isOnboardingStep = (value: unknown): value is OnboardingStep => ONBOARDING_STEPS.includes(value as OnboardingStep);

export async function getOnboarding(db: Queryable, accountId: string): Promise<OnboardingProgress> {
  const row = (await db.query("select * from onboarding_progress where mail_account_id = $1", [accountId]))[0];
  return {
    step: isOnboardingStep(row?.step) ? row.step : (RENAMED[row?.step] ?? "welcome"),
    role: row?.role ?? null,
    completedAt: row?.completed_at ?? null,
    skippedAt: row?.skipped_at ?? null,
  };
}

export type OnboardingPatch = {
  step?: OnboardingStep;
  role?: string | null;
  /** true marks setup as finished; false reopens it (start again). */
  completed?: boolean;
  /** true records that the user chose to skip setup. */
  skipped?: boolean;
};

/** Save progress. Fields left out keep their value. */
export async function saveOnboarding(db: Queryable, accountId: string, patch: OnboardingPatch): Promise<OnboardingProgress> {
  if (patch.step !== undefined && !isOnboardingStep(patch.step)) throw new Error(`Unknown onboarding step: ${patch.step}`);
  const current = await getOnboarding(db, accountId);
  const step = patch.completed ? "done" : (patch.step ?? current.step);
  const completedAt = patch.completed === undefined ? current.completedAt : patch.completed ? (current.completedAt ?? new Date()) : null;
  const skippedAt = patch.skipped === undefined ? (patch.completed === false ? null : current.skippedAt) : patch.skipped ? (current.skippedAt ?? new Date()) : null;
  await db.query(
    `insert into onboarding_progress (mail_account_id, step, completed_at, skipped_at, role)
     values ($1,$2,$3,$4,$5)
     on conflict (mail_account_id) do update set step = excluded.step, completed_at = excluded.completed_at, skipped_at = excluded.skipped_at, role = excluded.role, updated_at = now()`,
    [accountId, step, completedAt, skippedAt, patch.role === undefined ? current.role : patch.role],
  );
  return getOnboarding(db, accountId);
}

/** First run: setup was neither finished nor skipped, and there are no rules yet. */
export async function needsOnboarding(db: Queryable, accountId: string): Promise<boolean> {
  const rows = await db.query<{ needed: boolean }>(
    `select not exists (select 1 from rules where mail_account_id = $1)
        and not exists (select 1 from onboarding_progress where mail_account_id = $1 and (completed_at is not null or skipped_at is not null)) as needed`,
    [accountId],
  );
  return rows[0]?.needed ?? false;
}
