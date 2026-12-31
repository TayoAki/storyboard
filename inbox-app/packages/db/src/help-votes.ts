import type { Queryable } from "./db";

/**
 * Anonymous counts from "Was this helpful?" in the help centre. "yes" and "no"
 * are the answer; the others say why it was a no and are counted beside it.
 */
export const HELP_ANSWERS = ["yes", "no", "unanswered", "unclear", "wrong"] as const;
export type HelpAnswer = (typeof HELP_ANSWERS)[number];

/** Counting stops here for one article, day and answer, so a script cannot run the numbers up without end. */
export const HELP_VOTES_PER_DAY = 500;

/** Adds one. Returns false when the day's limit was reached and nothing was counted. */
export async function countHelpVote(db: Queryable, article: string, answer: HelpAnswer): Promise<boolean> {
  const rows = await db.query(
    `insert into help_votes (article, answer, votes) values ($1, $2, 1)
     on conflict (article, day, answer) do update set votes = help_votes.votes + 1 where help_votes.votes < $3
     returning votes`,
    [article, answer, HELP_VOTES_PER_DAY],
  );
  return rows.length > 0;
}

export type HelpVoteSummary = { article: string; yes: number; no: number; unanswered: number; unclear: number; wrong: number };

/** Per article since a day, the least helpful first. For whoever writes the help. */
export async function helpVoteSummary(db: Queryable, sinceDays = 90): Promise<HelpVoteSummary[]> {
  return db.query<HelpVoteSummary>(
    `select article,
            coalesce(sum(votes) filter (where answer = 'yes'), 0)::int as yes,
            coalesce(sum(votes) filter (where answer = 'no'), 0)::int as no,
            coalesce(sum(votes) filter (where answer = 'unanswered'), 0)::int as unanswered,
            coalesce(sum(votes) filter (where answer = 'unclear'), 0)::int as unclear,
            coalesce(sum(votes) filter (where answer = 'wrong'), 0)::int as wrong
     from help_votes where day > current_date - $1::int
     group by article order by no desc, yes, article`,
    [sinceDays],
  );
}
