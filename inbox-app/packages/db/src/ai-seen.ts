import type { Queryable } from "./db";

/**
 * What the AI has seen, from the records each feature keeps of its own calls.
 * One entry is one email (or pasted text) sent to a model for one purpose.
 * Nothing is estimated: a feature that does not record a model is not listed,
 * and AI_NOT_LISTED says which those are.
 */
export type AiUse = "rules" | "cold" | "followup" | "lab" | "tools" | "translate" | "tasks" | "playground" | "style" | "categories" | "projects" | "drive" | "assistant" | "authoring" | "meetings" | "recordings" | "companion" | "voice" | "browser";

/** What was sent, in plain words. Must stay true to packages/ai/src (emailBlock and the callers of it). */
export const AI_USES: Record<AiUse, { title: string; sent: string; perEmail: boolean }> = {
  rules: { title: "Choosing a rule", sent: "The sender’s name and address, the subject and the first 4,000 characters of the text. When a rule writes a reply or fills in a field, the same part of the email goes once more, with your own writing notes.", perEmail: true },
  cold: { title: "Cold email check", sent: "The sender’s name and address, the subject and the first 2,500 characters of the text.", perEmail: true },
  followup: { title: "Writing a follow-up", sent: "An email you sent that got no answer: its subject and the first 3,000 characters, and the recipient’s name.", perEmail: true },
  lab: { title: "Test lab", sent: "The sender’s name and address, the subject and the first 4,000 characters of the text.", perEmail: true },
  tools: { title: "Values for a connected tool", sent: "The sender’s name and address, the subject and the first 4,000 characters of the text, with your own words for each value. Not what the tool’s maker wrote about it.", perEmail: true },
  translate: { title: "Translation you asked for", sent: "The subject and the first 12,000 characters of the text.", perEmail: true },
  tasks: { title: "Suggesting tasks", sent: "The sender’s name and address, the subject and the first 4,000 characters of the text without what it quotes, with your own address. Only if you switched suggestions on.", perEmail: true },
  playground: { title: "Drafting try-out", sent: "The email you typed or pasted, and your writing notes.", perEmail: false },
  style: { title: "Learning your writing style", sent: "Short excerpts of emails you sent, without the names of the people you wrote to.", perEmail: false },
  categories: { title: "Sorting senders", sent: "Senders’ names and addresses with up to five recent subjects each. No text of emails.", perEmail: false },
  projects: { title: "Filing into projects", sent: "The sender’s name and address, the subject and the first 600 characters of the newest email, with your projects’ names and descriptions. For a first list of projects: sender, subject and preview of up to 200 conversations. No attachments or file names. Only if you asked for a list, or switched filing on.", perEmail: false },
  drive: { title: "Choosing a folder for attachments", sent: "The names of the files, the sender’s name, the subject and the first 600 characters of the email, with your folders, your instructions and the names of files you put there yourself. Never what is in a file. Only if you switched it on, or tried it on recent email.", perEmail: false },
  assistant: { title: "Assistant", sent: "Your questions and what the app looked up to answer them: rules, counts, and senders and subjects from the log.", perEmail: false },
  authoring: { title: "Writing a rule from your words", sent: "Your description and the names of your rules. No email.", perEmail: false },
  meetings: { title: "Preparing a meeting", sent: "The meeting’s title, and up to 24 emails between you and the people in it: names, subject, date and the first 2,000 characters of each.", perEmail: false },
  recordings: { title: "Recording a meeting", sent: "The sound of a meeting you recorded, in pieces of up to 30 seconds, with the names of the people in it. Then the written words, to make the notes. The sound is not kept. Where the notetaker was in the call, Recall.ai wrote the words down instead. If you chose to listen on this computer only, no sound is sent.", perEmail: false },
  companion: { title: "Assistant beside the screens", sent: "What you typed or said, the names of the buttons and headings on the screen you were on, and what it looked up for you: emails it found or read (up to 6,000 characters each), leads, tasks, rules and the review queue.", perEmail: false },
  voice: { title: "Talking to the app", sent: "The recording of what you said and the names of up to 60 people you write with, so that they are spelled right. Dictated text goes once more to be tidied. For a spoken answer: the newest email of that conversation (up to 4,000 characters) and your writing notes. For reading your inbox aloud: the sender, subject and first 1,500 characters of each email. Recordings are not kept.", perEmail: false },
  browser: { title: "Browsing the web for you", sent: "The task you started, and the text of the web pages it opened. Nothing from your mailbox.", perEmail: false },
};
export const AI_NOT_LISTED = "The check whether you owe someone an answer (Replies) also reads the sender, the subject and the first 3,000 characters, but keeps no record of the model per email. Preparing a meeting is counted by purpose below, without a list of the emails it read.";

const EMAILS = `
  select 'rules' as use, d.id as ref, d.message_id, d.from_email, d.subject, d.model, d.tokens_in, d.tokens_out, d.created_at as at from decisions d where d.mail_account_id = $1 and d.model is not null
  union all
  select 'cold', c.id, c.message_id, c.sender_email, c.subject, c.model, null, null, c.created_at from cold_email_checks c where c.mail_account_id = $1 and c.model is not null and c.decided_by = 'model'
  union all
  select 'followup', f.id, t.last_outbound_message_id, t.contact_email, t.subject, f.model, f.tokens_in, f.tokens_out, f.created_at from reply_followups f join reply_threads t on t.id = f.reply_thread_id where f.mail_account_id = $1 and f.model is not null
  union all
  select 'lab', x.id::text, x.message_id, x.from_email, x.subject, x.model, x.tokens_in, x.tokens_out, r.created_at from lab_results x join lab_runs r on r.id = x.run_id where r.mail_account_id = $1 and x.model is not null
  union all
  select 'tools', c.id, d.message_id, d.from_email, d.subject, c.model, c.tokens_in, c.tokens_out, c.created_at from tool_calls c join actions_log a on a.id = c.action_id join decisions d on d.id = a.decision_id where c.mail_account_id = $1 and c.model is not null
  union all
  select 'translate', t.id, t.message_id, '', t.subject, t.model, t.tokens_in, t.tokens_out, t.created_at from mail_translations t where t.mail_account_id = $1 and t.model is not null
  union all
  select 'tasks', 'tasks:' || k.message_id, k.message_id, k.email_from, k.email_subject, k.model, k.tokens_in, k.tokens_out, k.created_at from task_checks k where k.mail_account_id = $1 and k.model is not null`;

const OTHERS = `
  select 'playground' as use, model, tokens_in, tokens_out, created_at as at from drafting_playground_runs where mail_account_id = $1 and model is not null
  union all select 'style', model, tokens_in, tokens_out, created_at from style_learning_runs where mail_account_id = $1 and model is not null
  union all select 'categories', model, tokens_in, tokens_out, created_at from category_runs where mail_account_id = $1 and model is not null
  union all select 'projects', model, tokens_in, tokens_out, created_at from project_runs where mail_account_id = $1 and model is not null
  union all select 'drive', model, tokens_in, tokens_out, created_at from drive_checks where mail_account_id = $1
  union all select 'authoring', model, tokens_in, tokens_out, created_at from rule_drafts where mail_account_id = $1 and model is not null
  union all select 'meetings', model, tokens_in, tokens_out, created_at from meeting_briefs where mail_account_id = $1 and model is not null
  union all select 'recordings', model, tokens_in, tokens_out, coalesce(ended_at, created_at) from meeting_recordings where mail_account_id = $1 and model is not null
  union all select 'assistant', m.model, m.tokens_in, m.tokens_out, m.created_at from assistant_messages m join assistant_threads t on t.id = m.thread_id where t.mail_account_id = $1 and m.model is not null
  union all select case kind when 'chat' then 'companion' when 'meeting' then 'recordings' else 'voice' end, model, tokens_in, tokens_out, created_at from companion_turns where mail_account_id = $1 and model is not null
  union all select 'browser', model, tokens_in, tokens_out, created_at from browser_steps where mail_account_id = $1 and model is not null`;

export type AiSeenEmail = { use: AiUse; ref: string; messageId: string | null; from: string; subject: string; model: string; tokensIn: number | null; tokensOut: number | null; at: Date };
const toSeen = (row: any): AiSeenEmail => ({ use: row.use, ref: row.ref, messageId: row.message_id, from: row.from_email, subject: row.subject, model: row.model, tokensIn: row.tokens_in, tokensOut: row.tokens_out, at: row.at });

/** `%` and `_` in what a person types mean themselves. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export async function listAiSeen(db: Queryable, accountId: string, options: { use?: AiUse; search?: string; limit?: number; offset?: number } = {}): Promise<{ rows: AiSeenEmail[]; total: number }> {
  const rows = await db.query(
    `select s.*, count(*) over ()::int as total from (${EMAILS}) s
     where ($2::text is null or s.use = $2) and ($3::text is null or s.from_email ilike $3 or s.subject ilike $3) order by s.at desc, s.ref limit $4 offset $5`,
    [accountId, options.use ?? null, options.search?.trim() ? like(options.search.trim().slice(0, 200)) : null, options.limit ?? 50, options.offset ?? 0],
  );
  return { rows: rows.map(toSeen), total: rows[0]?.total ?? 0 };
}

/** Every time one email went to a model. Empty when it never did, or is not this account's. */
export async function aiSeenForMessage(db: Queryable, accountId: string, messageId: string): Promise<AiSeenEmail[]> {
  return (await db.query(`select * from (${EMAILS}) s where s.message_id = $2 order by s.at, s.ref limit 200`, [accountId, messageId])).map(toSeen);
}

export type AiUseTotal = { use: AiUse; model: string; calls: number; tokensIn: number; tokensOut: number; last: Date };

/** Per purpose and model, over everything still recorded. */
export async function aiSeenTotals(db: Queryable, accountId: string): Promise<AiUseTotal[]> {
  const rows = await db.query(
    `select use, model, count(*)::int as calls, coalesce(sum(tokens_in), 0)::int as tokens_in, coalesce(sum(tokens_out), 0)::int as tokens_out, max(at) as last
     from (select use, model, tokens_in, tokens_out, at from (${EMAILS}) e union all ${OTHERS}) s group by use, model order by calls desc, use`,
    [accountId],
  );
  return rows.map((row) => ({ use: row.use, model: row.model, calls: row.calls, tokensIn: row.tokens_in, tokensOut: row.tokens_out, last: row.last }));
}
