import { formatDay } from "./digest";
import { MIN_BUSY_DAYS, MIN_BUSY_EMAILS, MIN_REPLIES, MIN_REPLIES_ONE } from "./report-stats";

/** What a saved report can hold, how it reads as an email, and the written definition of every figure. Pure. */

export const REPORT_SECTIONS = ["volume", "busy", "replies", "received", "waiting", "people", "companies", "subscriptions", "attachments", "inbox", "goals"] as const;
export type ReportSectionId = (typeof REPORT_SECTIONS)[number];
export const REPORT_SECTION_LABEL: Record<ReportSectionId, string> = {
  volume: "Received and sent", busy: "Busiest times", replies: "How fast you answer", received: "How fast others answer", waiting: "Longest waiting", people: "Top people", companies: "Top companies",
  subscriptions: "Newsletters and lists", attachments: "Attachments", inbox: "Inbox size", goals: "Goals",
};

export type ReportBlock = {
  id: ReportSectionId;
  title: string;
  lines: { label: string; value: string }[];
  table?: { head: string[]; rows: string[][] };
  chart?: { label: string; data: { label: string; value: number }[] };
  /** Said when there is too little to report, or something a reader must know. */
  note?: string;
};
export type BuiltReport = { name: string; period: string; /** What the figures cover and what is missing. */ coverage: string[]; empty: boolean; blocks: ReportBlock[] };

const NOT_ENOUGH = "Not enough yet";
export const notEnough = (n: number, least: number, what = "answers") => `${NOT_ENOUGH}: ${n} of the ${least} ${what} needed`;

const oneLine = (text: string) => text.replace(/[\s\u2028\u2029]+/g, " ").trim();

/** The email: plain text, one figure per line. */
export function reportEmail(report: BuiltReport): { subject: string; text: string } {
  const out = [oneLine(report.name), report.period, ...report.coverage];
  for (const block of report.blocks) {
    out.push("", block.title.toUpperCase());
    for (const line of block.lines) out.push(`- ${oneLine(line.label)}: ${oneLine(line.value)}`);
    for (const row of block.table?.rows ?? []) out.push(`- ${oneLine(row[0] ?? "")}: ${row.slice(1).map((cell, index) => `${oneLine(cell)} ${oneLine(block.table!.head[index + 1] ?? "").toLowerCase()}`.trim()).join(", ")}`);
    if (block.note) out.push(oneLine(block.note));
  }
  out.push("", "This report was sent to you by your own inbox app, from its own records. Nothing in it was written by AI.");
  return { subject: `${oneLine(report.name)}: ${report.period}`, text: out.join("\n") };
}

/** "Mon 1 Dec 2026 to Wed 31 Dec 2026", or one day. */
export const spanText = (span: { from: string; to: string }) => (span.from === span.to ? formatDay(span.from) : `${formatDay(span.from)} to ${formatDay(span.to)}`);

export type Definition = { id: string; title: string; text: string[] };
/** How everything is measured. Shown to the user as it stands; the tests hold the code to it. */
export const REPORT_DEFINITIONS: Definition[] = [
  { id: "coverage", title: "What the figures cover", text: [
    "The app reads your past mail once, newest conversation first, and then keeps up as mail arrives. A figure only covers days whose mail has all been read. If part of the period you chose has not been read, the figure starts later and says so.",
    "Every few hours the app looks for anything it missed, such as mail you sent from another program. If that check is overdue, the page says so.",
    "An email counts once, however often it is delivered or processed. It still counts after you delete it. Mail in spam and trash is not read. For each email the app keeps times, addresses, sizes and flags, never the subject or the text.",
  ] },
  { id: "mail", title: "Kinds of mail", text: [
    "Received mail is one of three kinds. From people. Newsletters and lists: the sender marked it as a mailing, or its footer offers to unsubscribe. Automatic: out-of-office notes, and mail from addresses nobody reads, such as no-reply.",
    "Notes you send only to yourself are not counted anywhere, and neither are this app’s own digests and reports. An email to several people counts once in the volume, and once for each of them in the lists of people.",
    "Days and hours are in your account’s time zone. When the clocks change, the repeated hour counts as one hour.",
  ] },
  { id: "replies", title: "Your response time", text: [
    "The time from an email that puts it in your court to your next email back. It starts with the first unanswered email from a person that is addressed to you; if they write again before you answer, the clock keeps running from the first one. Being only under Cc does not start it, and neither does a short sign-off such as “Thanks, all sorted”. Sign-offs are recognised in English only.",
    "An answer is an email from you to somebody who wrote during the wait, or to somebody at the same company. Forwarding the email to a third person is not an answer. Neither are out-of-office notes, nor replies a rule sent on its own. A reply you approved is yours.",
    "In a conversation with several people the wait belongs to the conversation: your one answer ends it once, and it is listed under the person who wrote first.",
    "An answer counts in the period in which you sent it. Emails you never answered have no response time; they are counted separately.",
    "If nobody has written for 30 days, the next email starts a new wait, and the old one stays unanswered.",
  ] },
  { id: "received", title: "Other people’s response time", text: [
    "The same rules the other way round: from your first email that waits for them to the first answer from anyone you wrote to, or a colleague at the same company. Reminders you send do not restart it. An out-of-office note is not an answer.",
    "It always runs by the clock. The app does not know when other people work.",
  ] },
  { id: "hours", title: "Working hours", text: [
    "If you switch them on, your own response times count only your working hours, in your time zone, by the real clock on days when it changes. An email that arrives on Friday evening starts to count on Monday morning. An answer sent outside working hours counts up to the end of the last working hours before it, so an email that came and was answered in the same evening took no working time. Holidays are not known.",
  ] },
  { id: "middle", title: "Middle and spread", text: [
    "Response times are given as the median: half the answers were faster, half slower. “Middle half” is the range that leaves out the fastest and the slowest quarter. The reports never show an average response time, because one very late answer would change it completely.",
    `With fewer than ${MIN_REPLIES} answers (${MIN_REPLIES_ONE} for one person, company, category or week) the page says “not enough yet” instead.`,
  ] },
  { id: "busy", title: "Busiest times", text: [
    "Days are compared by emails per day, because a month has five of some weekdays and four of others. Today is left out until it is over.",
    `A busiest day or hour is named only with at least ${MIN_BUSY_EMAILS} emails over ${MIN_BUSY_DAYS} days.`,
  ] },
  { id: "waiting", title: "Longest waiting", text: [
    "Conversations where it is still somebody’s turn under the rules above. Beyond short sign-offs, the app cannot know whether an email needed an answer. Conversations you marked as done on the Replies screen are left out. Those that began more than 90 days ago are only counted.",
  ] },
  { id: "conversations", title: "Conversations", text: [
    "A conversation counts when people exchanged at least one email in it during the period. Its length is all of its emails between people, including those from before the period.",
  ] },
  { id: "companies", title: "Companies", text: [
    "The part of the address after the @. Public mail services such as Gmail are left out, and so are mailings. Parts of a company that write from different domains are listed separately.",
  ] },
  { id: "inbox", title: "Inbox size", text: [
    "The number of conversations in your inbox, counted once a day at the first check after midnight. It cannot be worked out for days before counting began, so there is a gap rather than a guess. Very large inboxes are counted up to 5,000.",
  ] },
  { id: "goals", title: "Goals", text: [
    "A response goal looks at the answers you gave in a week, and how many were in time. Conversations you have not answered are shown beside it, not inside it, because not all of them need an answer. A week with fewer than 5 answers is not judged.",
    "An inbox goal looks at the daily counts of a week. All of them must be at or under your number, and at least 4 days must have been counted.",
  ] },
];
