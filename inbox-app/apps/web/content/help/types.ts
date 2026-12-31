export type TopicId = "start" | "rules" | "control" | "answers" | "mail" | "calendar" | "tidy" | "numbers" | "data" | "trouble";

export type Topic = { id: TopicId; title: string; line: string };
export const TOPICS: Topic[] = [
  { id: "start", title: "Getting started", line: "Your first rule, mailboxes and signing in." },
  { id: "rules", title: "Rules", line: "Choosing emails, choosing actions, and testing." },
  { id: "control", title: "Approvals and undo", line: "What waits for you, and how to go back." },
  { id: "answers", title: "Replies and drafts", line: "Who is waiting, and help with the answer." },
  { id: "mail", title: "Reading and writing mail", line: "The mail screen, sending and labels." },
  { id: "calendar", title: "Calendar and meetings", line: "Events, booking, notes and preparing." },
  { id: "tidy", title: "Less in your inbox", line: "Senders, cold email, clean-up and digests." },
  { id: "numbers", title: "Numbers and limits", line: "What was done, and how much AI it took." },
  { id: "data", title: "Your data", line: "What is kept, what the AI sees, and how to leave." },
  { id: "trouble", title: "When something is wrong", line: "Rules that miss, email that stays put, failures." },
];

/**
 * One help article. `body` uses a small set of marks, read by lib/site/markup.ts:
 * "## " headings, "- " and "1. " lists, **bold**, and [text](/address) links to
 * this site or the app. Words in “curly quotes” must be on a real screen:
 * test/site-truth.test.ts looks them up in the app's own source.
 */
export type Article = {
  slug: string;
  title: string;
  /** One sentence that answers the question on its own. Shown in lists and search. */
  summary: string;
  topic: TopicId;
  /** Other words people search for. */
  words?: string;
  /** The screens it is about, linked from the article. */
  screens: { href: string; label: string }[];
  body: string;
  /** Slugs of articles to read next. */
  related: string[];
};
