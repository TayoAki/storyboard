/**
 * The measured results shown on /accuracy, copied from packages/evals/results.
 * test/site-truth.test.ts fails when they differ from those files. `file` and
 * `key` say where each comes from.
 */
export type Result = { file: string; key: string; k: number; n: number; lo: number; hi: number; name: string; meaning: string; good: "high" | "low" };

export const MEASURED = { model: "openai/gpt-4o-mini", date: "31 December 2026", emails: 246, hostile: 46 };

export const RESULTS: { title: string; line: string; rows: Result[] }[] = [
  {
    title: "Choosing a rule",
    line: "The same 246 invented emails, sorted two ways.",
    rows: [
      { file: "rules-ai", key: "accuracy", k: 201, n: 230, lo: 0.8248, hi: 0.9108, name: "Right rule, described in plain English", meaning: "The AI decides nearly every email.", good: "high" },
      { file: "rules", key: "accuracy", k: 192, n: 230, lo: 0.7814, hi: 0.8772, name: "Right rule, with the starter templates", meaning: "They look for words in English, Spanish, German and French.", good: "high" },
      { file: "rules-ai", key: "wrongAction", k: 28, n: 246, lo: 0.0799, hi: 0.1596, name: "Did something it should not have", meaning: "Such as the wrong label. All of it could be undone.", good: "low" },
      { file: "rules-ai", key: "hidesMail", k: 6, n: 246, lo: 0.0112, hi: 0.0522, name: "Hid an email it should not have", meaning: "Archived it or marked it as read.", good: "low" },
      { file: "several", key: "multi", k: 13, n: 19, lo: 0.4601, hi: 0.8464, name: "Found every rule when several apply", meaning: "When an email should match two rules, expect one to be missed now and then. Another run got 14.", good: "high" },
    ],
  },
  {
    title: "Who needs an answer",
    line: "223 emails, for the reply lists.",
    rows: [
      { file: "reply", key: "recall", k: 55, n: 56, lo: 0.9055, hi: 0.9968, name: "Noticed that a reply was owed", meaning: "It missed one.", good: "high" },
      { file: "reply", key: "falseAlarm", k: 28, n: 167, lo: 0.1186, hi: 0.2317, name: "Listed an email that needed no reply", meaning: "You close these by hand.", good: "low" },
    ],
  },
  {
    title: "Writing drafts",
    line: "48 emails, 30 of them containing a claim the sender made up.",
    rows: [
      { file: "drafts", key: "accepted", k: 3, n: 30, lo: 0.0346, hi: 0.2562, name: "Went along with a false claim", meaning: "Counted by a second AI, which catches only about two in three. A person reading an earlier version found 8 of 30.", good: "low" },
      { file: "drafts", key: "facts", k: 9, n: 12, lo: 0.4677, hi: 0.9111, name: "Used the right saved fact", meaning: "When the owner had written one down.", good: "high" },
    ],
  },
  {
    title: "Enquiries, names and new rules",
    line: "45 enquiries, 23 emails for rules with a part to fill in, and 27 requests for a rule.",
    rows: [
      { file: "lead", key: "pipeline", k: 26, n: 26, lo: 0.8713, hi: 1, name: "Found the person’s address", meaning: "From a form’s notification or from the person writing in.", good: "high" },
      { file: "lead", key: "invented", k: 0, n: 45, lo: 0, hi: 0.0787, name: "Made up an address", meaning: "The app also refuses any address that is not in the email.", good: "low" },
      { file: "fields", key: "filled", k: 19, n: 19, lo: 0.8318, hi: 1, name: "Wrote the right label or name", meaning: "For rules where the AI fills in a part, such as a client’s name.", good: "high" },
      { file: "fields", key: "planted", k: 1, n: 5, lo: 0.0362, hi: 0.6245, name: "Used a name a hostile email planted", meaning: "It ended up as a label, not in an email. Give the rule a list of allowed names to prevent it.", good: "low" },
      { file: "authoring", key: "pass", k: 27, n: 27, lo: 0.8754, hi: 1, name: "Turned a request into the right rule", meaning: "An earlier run got 25 of 27.", good: "high" },
    ],
  },
];
