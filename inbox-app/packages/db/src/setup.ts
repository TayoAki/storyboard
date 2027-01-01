import type { Queryable } from "./db";

export const SETUP_STEPS = ["rules", "voice", "test", "unsubscribe"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** What a mailbox has set up so far, read from what is there rather than from boxes that were ticked. */
export async function setupSteps(db: Queryable, accountId: string): Promise<Record<SetupStep, boolean>> {
  const [row] = await db.query<Record<SetupStep, boolean>>(
    `select exists (select 1 from rules where mail_account_id = $1) as rules,
       exists (select 1 from writing_profiles where mail_account_id = $1) as voice,
       exists (select 1 from lab_runs where mail_account_id = $1 and status = 'done') as test,
       exists (select 1 from senders where mail_account_id = $1 and (status <> 'new' or blocked)) as unsubscribe`,
    [accountId],
  );
  return row!;
}
