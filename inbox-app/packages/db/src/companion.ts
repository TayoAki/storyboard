import { randomUUID } from "node:crypto";
import { RECORDING_LIMITS } from "@app/core";
import type { Queryable } from "./db";

/** AI answers one mailbox may use per day from the assistant beside the screens. */
export const COMPANION_DAILY_LIMIT = 300;

/** Recordings and the short texts that go with them, per mailbox and day. Each is far cheaper than an answer. */
export const VOICE_DAILY_LIMIT = 1500;
export type CompanionUse = "chat" | "hear" | "tidy" | "reply" | "rewrite" | "gist" | "meeting" | "say";

/** Take one answer from today's allowance. Null when it is used up. */
export async function startCompanionTurn(db: Queryable, accountId: string, userId: string, kind: CompanionUse = "chat", seconds = 0): Promise<string | null> {
  const id = `turn_${randomUUID()}`;
  if (kind === "meeting") {
    // A meeting is hundreds of short pieces, so what counts is how long they are together.
    const rows = await db.query(
      `insert into companion_turns (id, mail_account_id, user_id, kind, audio_seconds)
       select $1, $2, $3, 'meeting', $4 where (select coalesce(sum(audio_seconds), 0) from companion_turns where mail_account_id = $2 and kind = 'meeting' and created_at > now() - interval '1 day') < $5 returning id`,
      [id, accountId, userId, Math.min(600, Math.max(0, seconds)), RECORDING_LIMITS.hoursPerDay * 3_600],
    );
    return rows.length ? id : null;
  }
  const rows = await db.query(
    `insert into companion_turns (id, mail_account_id, user_id, kind, audio_seconds)
     select $1, $2, $3, $5, $6 where (select count(*) from companion_turns where mail_account_id = $2 and kind <> 'meeting' and (kind = 'chat') = ($5 = 'chat') and created_at > now() - interval '1 day') < $4 returning id`,
    [id, accountId, userId, kind === "chat" ? COMPANION_DAILY_LIMIT : VOICE_DAILY_LIMIT, kind, Math.min(600, Math.max(0, seconds))],
  );
  return rows.length ? id : null;
}

/** One answer can take several calls to the model, so the numbers add up. */
export async function countCompanionUse(db: Queryable, id: string, use: { model: string; tokensIn: number; tokensOut: number }): Promise<void> {
  await db.query("update companion_turns set model = $2, tokens_in = tokens_in + $3, tokens_out = tokens_out + $4 where id = $1", [id, use.model, Math.round(use.tokensIn) || 0, Math.round(use.tokensOut) || 0]);
}
export async function failCompanionTurn(db: Queryable, id: string, error: string): Promise<void> {
  await db.query("update companion_turns set error = $2 where id = $1", [id, error.slice(0, 500)]);
}
