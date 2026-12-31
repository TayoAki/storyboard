import type { Queryable } from "./db";

export const ONBOARDING_STEPS = ["welcome", "mailbox", "rules", "sample", "done"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export type OnboardingProgress = {
  step: OnboardingStep;
  /** The test email sent in the "sample" step, so a reload keeps watching it. */
  sampleMessageId: string | null;
  completedAt: Date | null;
  skippedAt: Date | null;
};

export const isOnboardingStep = (value: unknown): value is OnboardingStep => ONBOARDING_STEPS.includes(value as OnboardingStep);

export async function getOnboarding(db: Queryable, accountId: string): Promise<OnboardingProgress> {
  const row = (await db.query("select * from onboarding_progress where mail_account_id = $1", [accountId]))[0];
  return {
    step: isOnboardingStep(row?.step) ? row.step : "welcome",
    sampleMessageId: row?.sample_message_id ?? null,
    completedAt: row?.completed_at ?? null,
    skippedAt: row?.skipped_at ?? null,
  };
}

export type OnboardingPatch = {
  step?: OnboardingStep;
  sampleMessageId?: string | null;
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
  const sample = patch.sampleMessageId === undefined ? current.sampleMessageId : patch.sampleMessageId;
  const completedAt = patch.completed === undefined ? current.completedAt : patch.completed ? (current.completedAt ?? new Date()) : null;
  const skippedAt = patch.skipped === undefined ? (patch.completed === false ? null : current.skippedAt) : patch.skipped ? (current.skippedAt ?? new Date()) : null;
  await db.query(
    `insert into onboarding_progress (mail_account_id, step, sample_message_id, completed_at, skipped_at)
     values ($1,$2,$3,$4,$5)
     on conflict (mail_account_id) do update set step = excluded.step, sample_message_id = excluded.sample_message_id,
       completed_at = excluded.completed_at, skipped_at = excluded.skipped_at, updated_at = now()`,
    [accountId, step, sample, completedAt, skippedAt],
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

export type SampleStatus = {
  /**
   * waiting: queued, a worker should pick it up shortly.
   * no_worker: queued for a while and nothing is taking jobs.
   * processing: a worker has it.
   * retrying: an attempt failed; it will be tried again.
   * failed: gave up after the last attempt.
   * done: there is a decision.
   * unknown: no such message for this account.
   */
  state: "waiting" | "no_worker" | "processing" | "retrying" | "failed" | "done" | "unknown";
  waitedSeconds: number;
  error: string | null;
  decision: null | {
    status: string;
    ruleName: string | null;
    source: string | null;
    reason: string;
    confidence: number | null;
    actions: { type: string; params: Record<string, string>; status: string; policyReason: string }[];
  };
};

/** Seconds a ready job may sit untouched before we say no worker is running (the worker polls twice a second). */
export const NO_WORKER_AFTER_SECONDS = 5;

/** What happened to one delivered message: used by onboarding to show the result, or to explain why there is none. */
export async function sampleStatus(db: Queryable, accountId: string, messageId: string): Promise<SampleStatus> {
  const job = (
    await db.query(
      `select status, attempts, last_error, extract(epoch from now() - created_at)::int as waited,
              (run_at <= now()) as ready
       from jobs where key = $1`,
      [`msg:${accountId}:${messageId}`],
    )
  )[0];
  const decisionRow = (await db.query("select * from decisions where mail_account_id = $1 and message_id = $2", [accountId, messageId]))[0];
  const waitedSeconds = Number(job?.waited ?? 0);

  if (decisionRow && decisionRow.status !== "planned") {
    const actions = await db.query("select type, params, status, policy_reason from actions_log where decision_id = $1 order by position", [decisionRow.id]);
    return {
      state: "done",
      waitedSeconds,
      error: null,
      decision: {
        status: decisionRow.status,
        ruleName: decisionRow.rule_name,
        source: decisionRow.source,
        reason: decisionRow.reason,
        confidence: decisionRow.confidence,
        actions: actions.map((a) => ({ type: a.type, params: a.params ?? {}, status: a.status, policyReason: a.policy_reason })),
      },
    };
  }
  if (!job) return { state: "unknown", waitedSeconds: 0, error: null, decision: null };
  if (job.status === "dead") return { state: "failed", waitedSeconds, error: job.last_error, decision: null };
  if (job.status === "done" && !decisionRow) return { state: "failed", waitedSeconds, error: "The email was processed but no result was recorded.", decision: null };
  if (job.status === "running" || decisionRow) return { state: "processing", waitedSeconds, error: null, decision: null };
  if (job.status === "queued" && job.attempts > 0) return { state: "retrying", waitedSeconds, error: job.last_error, decision: null };

  // Queued and never attempted. A live worker takes a ready job within a second, unless it is busy with others.
  const [activity] = await db.query<{ busy: boolean }>(
    `select exists (select 1 from jobs where (status = 'running' and locked_at > now() - interval '2 minutes')
                                          or (finished_at > now() - interval '10 seconds')) as busy`,
  );
  const stuck = job.ready && waitedSeconds >= NO_WORKER_AFTER_SECONDS && !activity?.busy;
  return { state: stuck ? "no_worker" : "waiting", waitedSeconds, error: null, decision: null };
}
