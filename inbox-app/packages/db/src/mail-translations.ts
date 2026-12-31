import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/** Translations a person asked for. The worker makes them; the text is kept so that asking twice costs once. */
export const TRANSLATE_JOB = "mail-translate";
export const TRANSLATE_LANGUAGES = ["English", "Arabic", "Chinese (Simplified)", "Chinese (Traditional)", "Czech", "Danish", "Dutch", "Finnish", "French", "German", "Greek", "Hebrew", "Hindi", "Hungarian", "Indonesian", "Italian", "Japanese", "Korean", "Norwegian", "Polish", "Portuguese", "Romanian", "Russian", "Spanish", "Swedish", "Thai", "Turkish", "Ukrainian", "Vietnamese"] as const;
/** The most text of one email that is translated. */
export const TRANSLATE_MAX_CHARS = 12_000;

export type Translation = {
  id: string; messageId: string; subject: string; language: string; status: "working" | "done" | "failed"; detected: string | null; text: string | null; cut: boolean; error: string | null; createdAt: Date; finishedAt: Date | null;
};
const toTranslation = (row: any): Translation => ({
  id: row.id, messageId: row.message_id, subject: row.subject, language: row.language, status: row.status, detected: row.detected, text: row.text, cut: row.cut, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
});

/** Ask for one. An earlier answer is given back as it is; one that failed is tried again. */
export async function requestTranslation(db: Db, input: { accountId: string; messageId: string; subject: string; language: string }): Promise<Translation | null> {
  if (!(TRANSLATE_LANGUAGES as readonly string[]).includes(input.language)) return null;
  return db.tx(async (tx) => {
    const [row] = await tx.query(
      `insert into mail_translations (id, mail_account_id, message_id, subject, language) values ($1, $2, $3, $4, $5)
       on conflict (mail_account_id, message_id, lower(language)) do update set status = 'working', error = null, created_at = now(), finished_at = null where mail_translations.status = 'failed' returning *`,
      [`trl_${randomUUID()}`, input.accountId, input.messageId, input.subject.slice(0, 300), input.language],
    );
    if (row) {
      // One try: a person is waiting, and can press again.
      await enqueue(tx, { type: TRANSLATE_JOB, key: `${TRANSLATE_JOB}:${row.id}:${randomUUID()}`, payload: { accountId: input.accountId, translationId: row.id }, maxAttempts: 1 });
      return toTranslation(row);
    }
    const [known] = await tx.query("select * from mail_translations where mail_account_id = $1 and message_id = $2 and lower(language) = lower($3)", [input.accountId, input.messageId, input.language]);
    return known ? toTranslation(known) : null;
  });
}
export async function getTranslation(db: Queryable, accountId: string, id: string): Promise<Translation | null> {
  const [row] = await db.query("select * from mail_translations where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toTranslation(row) : null;
}
export async function listTranslations(db: Queryable, accountId: string, messageId?: string): Promise<Translation[]> {
  return (await db.query("select * from mail_translations where mail_account_id = $1 and ($2::text is null or message_id = $2) and error is distinct from 'removed' order by created_at desc limit 50", [accountId, messageId ?? null])).map(toTranslation);
}
/** Throw the text away. The row stays, because its tokens count towards the day's AI budget; asking again starts it over. */
export const removeTranslation = async (db: Queryable, accountId: string, id: string): Promise<boolean> =>
  (await db.query("update mail_translations set status = 'failed', text = null, detected = null, error = 'removed' where mail_account_id = $1 and id = $2 and status <> 'working' and error is distinct from 'removed' returning id", [accountId, id])).length > 0;

type Outcome = { text: string; detected: string | null; cut: boolean; usage?: { model: string; tokensIn: number; tokensOut: number } } | { error: string };
export async function finishTranslation(db: Queryable, id: string, outcome: Outcome): Promise<void> {
  if ("error" in outcome) return void (await db.query("update mail_translations set status = 'failed', error = $2, finished_at = now() where id = $1 and status = 'working'", [id, outcome.error.slice(0, 300)]));
  await db.query(
    "update mail_translations set status = 'done', text = $2, detected = $3, cut = $4, model = $5, tokens_in = tokens_in + $6, tokens_out = tokens_out + $7, finished_at = now() where id = $1",
    [id, outcome.text, outcome.detected, outcome.cut, outcome.usage?.model ?? null, outcome.usage?.tokensIn ?? 0, outcome.usage?.tokensOut ?? 0],
  );
}
