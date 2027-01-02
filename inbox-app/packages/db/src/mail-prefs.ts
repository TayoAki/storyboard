import type { Queryable } from "./db";

/** How a person wants to read and handle their mail. One row per person, for all their mailboxes; no row means the defaults. */
export type MailPreferences = {
  bodyFormat: "plain" | "formatted";
  pictures: "ask" | "never";
  textSize: 100 | 115 | 130;
  markRead: "opened" | "by_hand";
  afterDone: "list" | "next";
  translateTo: string;
  /** The inbox shows newsletters and automatic notices as one row. */
  oneRow: boolean;
  shortcutsOn: boolean;
  /** Only the keys the user changed, by action. Checked by the screen's own list (components/mail/shortcuts.ts). */
  shortcuts: Record<string, string>;
  voiceOn: boolean;
  voiceEngine: "best" | "browser" | "device";
  /** Say aloud what a spoken command did. */
  voiceAloud: boolean;
  /** Names and words that are often misheard. */
  voiceWords: string[];
};
export const VOICE_WORD_LIMITS = { words: 200, chars: 60 } as const;
export const DEFAULT_MAIL_PREFERENCES: MailPreferences = { bodyFormat: "plain", pictures: "ask", textSize: 100, markRead: "opened", afterDone: "next", translateTo: "English", oneRow: true, shortcutsOn: true, shortcuts: {}, voiceOn: true, voiceEngine: "best", voiceAloud: false, voiceWords: [] };

export async function getMailPreferences(db: Queryable, userId: string): Promise<MailPreferences> {
  const [row] = await db.query("select * from mail_preferences where user_id = $1", [userId]);
  if (!row) return { ...DEFAULT_MAIL_PREFERENCES };
  return {
    bodyFormat: row.body_format, pictures: row.pictures, textSize: row.text_size, markRead: row.mark_read, afterDone: row.after_done, translateTo: row.translate_to, oneRow: row.one_row,
    shortcutsOn: row.shortcuts_on, shortcuts: row.shortcuts ?? {},
    voiceOn: row.voice_on, voiceEngine: row.voice_engine, voiceAloud: row.voice_aloud, voiceWords: row.voice_words,
  };
}

/** Changes only what is given. The caller has checked the values; the table checks them again. */
export async function saveMailPreferences(db: Queryable, userId: string, patch: Partial<MailPreferences>): Promise<MailPreferences> {
  const next = { ...(await getMailPreferences(db, userId)), ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) } as MailPreferences;
  await db.query(
    `insert into mail_preferences (user_id, body_format, pictures, text_size, mark_read, after_done, translate_to, shortcuts_on, shortcuts, voice_on, voice_engine, voice_aloud, voice_words, one_row)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     on conflict (user_id) do update set body_format = excluded.body_format, pictures = excluded.pictures, text_size = excluded.text_size, mark_read = excluded.mark_read,
       after_done = excluded.after_done, translate_to = excluded.translate_to, shortcuts_on = excluded.shortcuts_on, shortcuts = excluded.shortcuts,
       voice_on = excluded.voice_on, voice_engine = excluded.voice_engine, voice_aloud = excluded.voice_aloud, voice_words = excluded.voice_words, one_row = excluded.one_row, updated_at = now()`,
    [userId, next.bodyFormat, next.pictures, next.textSize, next.markRead, next.afterDone, next.translateTo.slice(0, 40), next.shortcutsOn, JSON.stringify(next.shortcuts), next.voiceOn, next.voiceEngine, next.voiceAloud, next.voiceWords, next.oneRow],
  );
  return next;
}

export type PictureSender = { email: string; createdAt: Date };
export const MAX_PICTURE_SENDERS = 500;
const clean = (email: string) => email.trim().toLowerCase();

/** Senders whose outside pictures are shown without asking. */
export async function listPictureSenders(db: Queryable, accountId: string): Promise<PictureSender[]> {
  return (await db.query("select email, created_at from mail_picture_senders where mail_account_id = $1 order by email limit $2", [accountId, MAX_PICTURE_SENDERS])).map((row) => ({ email: row.email, createdAt: row.created_at }));
}
export async function showsPicturesFrom(db: Queryable, accountId: string, email: string): Promise<boolean> {
  return (await db.query("select 1 from mail_picture_senders where mail_account_id = $1 and email = $2", [accountId, clean(email)])).length > 0;
}
export async function setPictureSender(db: Queryable, accountId: string, email: string, show: boolean): Promise<void> {
  if (!show) return void (await db.query("delete from mail_picture_senders where mail_account_id = $1 and email = $2", [accountId, clean(email)]));
  await db.query(
    "insert into mail_picture_senders (mail_account_id, email) select $1, $2 where (select count(*) from mail_picture_senders where mail_account_id = $1) < $3 on conflict do nothing",
    [accountId, clean(email).slice(0, 254), MAX_PICTURE_SENDERS],
  );
}
