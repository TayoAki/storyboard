import type { Queryable } from "./db";

/** What the app did with one email: the decision row and its actions. Never the email's text, which is not stored. */
export type MailFact = {
  decisionId: string;
  at: Date;
  from: string;
  subject: string;
  ruleName: string | null;
  source: string | null;
  reason: string;
  confidence: number | null;
  status: string;
  actions: { type: string; params: Record<string, string>; status: string; policyReason: string; error: string | null; undone: boolean }[];
};

const STOP = new Set(
  "about after again also archived been being because could does done email emails from have happened inbox into just mail message messages please rule rules should some that their them then there these they this those what when where which will with would your yesterday today why did get got the and for was were are you can how who has had not its any all one".split(" "),
);
/** Words the user may use for an action, mapped to the action type stored in actions_log. */
const ACTION_WORDS: [RegExp, string][] = [
  [/\barchiv/i, "archive"],
  [/\blabel/i, "label"],
  [/\bstar/i, "star"],
  [/\bforward/i, "forward"],
  [/\b(repl(y|ied)|respon|answered)/i, "reply"],
  [/\bdraft/i, "draft_reply"],
  [/\b(marked? (as )?read|mark_read)\b/i, "mark_read"],
  [/\blead/i, "send_lead_email"],
];

/** Search terms from a question: addresses, quoted phrases and the longer words. */
export function searchTerms(question: string): string[] {
  const terms: string[] = [];
  for (const match of question.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) terms.push(match[0]);
  for (const match of question.matchAll(/["“']([^"”']{3,60})["”']/g)) terms.push(match[1]!);
  for (const word of question.replace(/[^\p{L}\p{N}@.\s-]/gu, " ").split(/\s+/)) {
    const value = word.replace(/^[.-]+|[.-]+$/g, "").toLowerCase();
    if (value.length >= 4 && !STOP.has(value) && !value.includes("@")) terms.push(value);
  }
  return [...new Set(terms.map((term) => term.toLowerCase()))].slice(0, 8);
}

/**
 * A small set of facts for a question about the mailbox: decisions whose
 * sender, subject or rule matches the question's words, decisions with the
 * kind of action the question mentions, then the most recent ones. Capped, so
 * the model sees a summary and never the whole history.
 */
export async function gatherMailFacts(db: Queryable, accountId: string, question: string, limit = 12): Promise<MailFact[]> {
  const terms = searchTerms(question).map((term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`);
  const types = ACTION_WORDS.filter(([pattern]) => pattern.test(question)).map(([, type]) => type);
  const ids: string[] = [];
  const add = (rows: { id: string }[]) => rows.forEach((row) => ids.includes(row.id) || ids.push(row.id));

  if (terms.length) {
    add(
      await db.query(
        `select id from decisions where mail_account_id = $1
           and (subject ilike any($2) or from_email ilike any($2) or rule_name ilike any($2))
         order by created_at desc limit 8`,
        [accountId, terms],
      ),
    );
  }
  if (types.length) {
    add(
      await db.query(
        `select d.id from decisions d where d.mail_account_id = $1
           and exists (select 1 from actions_log a where a.decision_id = d.id and a.type = any($2))
         order by d.created_at desc limit 6`,
        [accountId, types],
      ),
    );
  }
  // Always leave room for the newest few, so "my latest email" can be answered whatever else matched.
  ids.splice(Math.max(0, limit - 3));
  add(await db.query("select id from decisions where mail_account_id = $1 order by created_at desc limit 6", [accountId]));

  const chosen = ids.slice(0, limit);
  if (!chosen.length) return [];
  // Best matches first, so the email the question is about leads the list.
  const decisions = (await db.query("select * from decisions where id = any($1)", [chosen])).sort((a, b) => chosen.indexOf(a.id) - chosen.indexOf(b.id));
  const actions = await db.query("select * from actions_log where decision_id = any($1) order by position", [chosen]);
  return decisions.map((row) => ({
    decisionId: row.id,
    at: row.created_at,
    from: row.from_email,
    subject: row.subject,
    ruleName: row.rule_name,
    source: row.source,
    reason: row.reason,
    confidence: row.confidence,
    status: row.status,
    actions: actions
      .filter((action) => action.decision_id === row.id)
      .map((action) => ({ type: action.type, params: action.params ?? {}, status: action.status, policyReason: action.policy_reason, error: action.error, undone: action.undone_at != null })),
  }));
}
