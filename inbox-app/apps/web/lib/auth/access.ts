import { may, refusal, type Access, type Need } from "@app/core";
import { isStateChanging } from "./policy";

/**
 * What each address does, so the proxy can decide who may call it.
 *
 * WRITING A NEW ROUTE? Add one line to ROUTES. Until you do:
 *  - it is still safe: anything that changes state (POST, PUT, PATCH, DELETE)
 *    needs at least a member, and only GET is open to a viewer;
 *  - apps/web/test/access-routes.test.ts fails and prints the line to add.
 * The first line that fits wins, so put the more particular one first. `*` is
 * one part of the address, `**` is everything below. Which role may do what is
 * not decided here but in packages/core/src/access.ts.
 *
 *   read      looks (also a POST that only reads, or marks one's own things)
 *   act       changes mail, drafts, conversations, or starts work for the worker
 *   send      sends or schedules an email
 *   approve   decides a waiting action
 *   rules     changes what the app does by itself
 *   replies   changes the texts and facts drafts are written from
 *   mailbox   settings of the mailbox, its connections, everything at once (export)
 *   team      people, roles, locks, who approves
 *   owner     removing or handing over
 *   self      about the person, not the mailbox: any signed-in person
 */
export type RouteNeed = Need | "self";
type Methods = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "WRITE" | "ANY";
/** `mailboxInPath`: the role that counts is the one in the mailbox the address names, not in the selected one. */
type Entry = { methods: Methods; path: string; need: RouteNeed; mailboxInPath?: boolean };
const on = (methods: Methods, path: string, need: RouteNeed, extra: Pick<Entry, "mailboxInPath"> = {}): Entry => ({ methods, path, need, ...extra });

export const ROUTES: Entry[] = [
  // The person themselves, and their list of mailboxes.
  on("ANY", "/api/auth/**", "self"),
  on("POST", "/api/accounts/*/check", "mailbox", { mailboxInPath: true }),
  on("PATCH", "/api/accounts/*", "self"), // their own name for it, their own default
  on("DELETE", "/api/accounts/*", "owner", { mailboxInPath: true }),
  on("ANY", "/api/accounts/**", "self"),
  // Everything about the mailbox at once.
  on("GET", "/api/account/export", "mailbox"),
  on("POST", "/api/account/delete", "owner"),
  on("WRITE", "/api/settings", "mailbox"),
  on("WRITE", "/api/usage/prices", "mailbox"),
  on("WRITE", "/api/evals/**", "mailbox"),
  // Mail.
  on("POST", "/api/activity/live", "read"),
  on("POST", "/api/actions/*/undo", "act"),
  on("POST", "/api/decisions/*/undo-all", "act"),
  on("POST", "/api/decisions/*/correct", "rules"),
  on("POST", "/api/mail/compose/send", "send"),
  on("POST", "/api/mail/compose/sends/*/cancel", "act"),
  on("POST", "/api/mail/compose/sends/*/*", "send"),
  on("PUT", "/api/mail/compose/settings", "mailbox"),
  on("WRITE", "/api/mail/absences/**", "send"), // answers people who write, by itself
  on("WRITE", "/api/mail/identities/**", "send"), // whose name emails go out under
  on("ANY", "/api/mail/preferences", "self"), // how one person reads, in every mailbox
  on("GET", "/api/mail/all", "self"), // looks up the role in the mailbox it is asked about
  on("WRITE", "/api/mail/signatures/**", "mailbox"),
  on("PUT", "/api/mail/picture-senders", "mailbox"),
  on("POST", "/api/mail/extras-sample", "mailbox"), // adds some of each of these
  on("WRITE", "/api/mail/**", "act"),
  on("WRITE", "/api/senders/rule", "rules"),
  on("POST", "/api/senders/unsubscribe", "act"),
  on("WRITE", "/api/senders/**", "act"),
  on("POST", "/api/cleanup/presets", "rules"),
  on("WRITE", "/api/cleanup/presets/*", "rules"),
  on("WRITE", "/api/cleanup/**", "act"),
  on("WRITE", "/api/failures/actions/*/resolve", "send"),
  on("WRITE", "/api/failures/**", "act"),
  on("PUT", "/api/replies/**", "rules"),
  on("DELETE", "/api/replies/labels", "rules"),
  on("POST", "/api/replies/**", "act"),
  on("POST", "/api/ingest/sandbox/**", "act"),
  on("POST", "/api/onboarding/start", "rules"),
  on("WRITE", "/api/onboarding/**", "act"),
  // Waiting and delayed actions.
  on("POST", "/api/approvals/**", "approve"),
  on("POST", "/api/scheduled/bulk", "approve"),
  // What the app does by itself.
  on("WRITE", "/api/rules/**", "rules"),
  on("WRITE", "/api/patterns/**", "rules"),
  on("POST", "/api/learning/check", "act"),
  on("WRITE", "/api/learning/**", "rules"),
  on("POST", "/api/digest/*/send-now", "act"),
  on("WRITE", "/api/digest/**", "rules"),
  on("WRITE", "/api/reports/settings", "mailbox"), // DELETE throws away everything kept for reports
  on("POST", "/api/reports/saved/*/send-now", "act"),
  on("WRITE", "/api/reports/saved/**", "rules"), // it emails itself on a schedule, like a digest
  on("WRITE", "/api/reports/**", "act"),
  on("POST", "/api/categories/assign", "act"),
  on("POST", "/api/categories/runs/**", "act"),
  on("WRITE", "/api/categories/**", "rules"),
  on("POST", "/api/cold-email/results/*", "act"),
  on("WRITE", "/api/cold-email/**", "rules"),
  on("WRITE", "/api/lab/**", "act"),
  on("PATCH", "/api/assistant/proposals/*", "rules"),
  on("WRITE", "/api/assistant/**", "act"),
  on("ANY", "/api/copilotkit/**", "act"), // the assistant beside the screens: looks up and suggests, on the mailbox's AI budget
  on("ANY", "/api/voice/**", "act"), // talking: words from a recording, and short texts; on the mailbox's AI budget
  on("WRITE", "/api/browser/**", "act"), // the AI's web browser: each route also checks that the task is one's own
  // Texts and facts.
  on("POST", "/api/drafting/snippets/*/used", "act"),
  on("POST", "/api/drafting/playground", "act"),
  on("WRITE", "/api/drafting/**", "replies"),
  on("PUT", "/api/files/*/rules", "rules"),
  on("WRITE", "/api/files/**", "replies"),
  // Ways in and out. A key is cut down to its maker's rights, so a member may make one.
  on("WRITE", "/api/developers/keys/**", "act"),
  on("DELETE", "/api/phone", "read"), // one's own device
  on("PUT", "/api/phone/rules", "rules"),
  on("PUT", "/api/phone/approvals", "mailbox"),
  on("POST", "/api/phone", "act"), // notifications on one's own device
  on("PUT", "/api/channels/*/rules", "rules"),
  on("WRITE", "/api/channels/**", "mailbox"),
  on("WRITE", "/api/teams-connect", "act"), // the assistant in one's own Teams chat
  on("ANY", "/api/slack-connect/**", "act"), // one's own account in Slack, and the assistant that answers there
  on("POST", "/api/notifications/*/cancel", "act"),
  on("WRITE", "/api/notifications/**", "mailbox"),
  // Security and privacy. The two that name a connection or a key check the role themselves.
  on("WRITE", "/api/security/domains", "mailbox"),
  on("WRITE", "/api/security/trusted", "mailbox"),
  on("WRITE", "/api/security/retention/**", "mailbox"),
  on("POST", "/api/security/sample", "mailbox"),
  on("ANY", "/api/security/**", "self"),
  // Connected tools: what leaves for another service is sending; which services there are is the mailbox's own business.
  on("GET", "/api/apps/callback", "self"), // the way back from a sign-in page: what it may do is asked about the mailbox it was started for
  on("WRITE", "/api/apps/**", "mailbox"), // which apps are connected, and what the assistant may look up in them
  on("POST", "/api/tools/definitions/*/try", "send"),
  on("POST", "/api/tools/calls/*/decide", "send"),
  on("POST", "/api/tools/prepare", "act"),
  on("PATCH", "/api/tools/server/keys/*", "act"), // one's own key, or any as an admin
  on("WRITE", "/api/tools/steps/**", "rules"), // a step is what a rule does
  on("WRITE", "/api/tools/**", "mailbox"),
  // People, leads and sequences.
  on("GET", "/api/people/export", "mailbox"),
  on("GET", "/api/leads/export", "mailbox"),
  on("WRITE", "/api/people/import/**", "mailbox"),
  on("WRITE", "/api/people/settings", "mailbox"),
  on("POST", "/api/people/sample", "mailbox"),
  on("DELETE", "/api/people/do-not-contact/*", "send"), // sequences may write to them again
  on("WRITE", "/api/people/**", "act"),
  on("WRITE", "/api/leads/**", "act"),
  on("POST", "/api/sequences/*/pause", "act"),
  on("POST", "/api/sequences/people/*/stop", "act"),
  on("WRITE", "/api/sequences/**", "send"), // a sequence may send by itself
  // Calendar and booking. The guests' own routes (/api/book) are public and not listed here.
  on("GET", "/api/calendar/connect/*", "mailbox"), // the way to Google or Microsoft and back: it ends in a connection
  on("WRITE", "/api/calendar/connections/**", "mailbox"),
  on("WRITE", "/api/calendar/settings", "mailbox"),
  on("WRITE", "/api/calendar/days/**", "mailbox"), // when strangers can book
  on("POST", "/api/calendar/sample", "send"), // it opens a booking page
  on("WRITE", "/api/calendar/**", "act"),
  on("WRITE", "/api/tasks/settings", "mailbox"), // whether the AI reads mail for suggestions, and where reminders go
  on("WRITE", "/api/tasks/**", "act"),
  on("PUT", "/api/projects/settings", "mailbox"), // whether the AI reads mail to file it
  on("WRITE", "/api/projects/setup/**", "mailbox"),
  on("POST", "/api/projects/files/keep", "replies"), // adds to the files rules attach
  on("WRITE", "/api/projects/**", "act"),
  on("PUT", "/api/drive/settings", "mailbox"), // whether files leave the mailbox by themselves, and where to
  on("WRITE", "/api/drive/folders/**", "mailbox"),
  on("WRITE", "/api/drive/look", "mailbox"),
  on("WRITE", "/api/drive/**", "act"),
  on("PUT", "/api/booking/page", "mailbox"),
  on("WRITE", "/api/booking/types/**", "send"), // a published type emails guests by itself
  on("POST", "/api/booking/emails/*", "send"),
  on("POST", "/api/booking/bookings/*", "act"), // moving and cancelling email the guest: the route asks for "send" too
  // Meetings. A follow-up is saved as a draft; sending it is the mail screens' business.
  on("WRITE", "/api/meetings/settings", "mailbox"), // whose mail a preparation may read
  on("WRITE", "/api/meetings/record-settings", "mailbox"), // which calls are offered, and whether notes are emailed
  on("WRITE", "/api/meetings/**", "act"),
  // The team.
  on("POST", "/api/team/invitations/accept", "self"),
  on("POST", "/api/team/leave", "read"),
  on("POST", "/api/team/mentions/seen", "read"),
  on("POST", "/api/team/transfer", "owner"),
  on("WRITE", "/api/team/conversations/**", "act"),
  on("WRITE", "/api/team/comments/*", "act"),
  on("WRITE", "/api/team/**", "team"),
  // The company and its plan. What counts is the role in the company, not in the mailbox in use: packages/db/src/companies.ts and billing/ check it.
  on("ANY", "/api/company/**", "self"),
  on("ANY", "/api/billing/**", "self"),
  on("ANY", "/api/admin/**", "owner"), // Running the service. No role opens it: proxy.ts lets only the operators named in ADMIN_EMAILS through and answers 404 to everyone else.
];

const covers = (entry: Entry, method: string) => entry.methods === "ANY" || entry.methods === method || (entry.methods === "WRITE" && isStateChanging(method));
function fits(pattern: string, have: string[]): boolean {
  const want = pattern.split("/");
  for (const [index, part] of want.entries()) {
    if (part === "**") return true; // also when nothing is below
    if (have[index] === undefined || (part !== "*" && part !== have[index])) return false;
  }
  return want.length === have.length;
}
function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
/** The address as the router matches it: without a closing slash, and with `%64elete` read as `delete`, so another spelling of an address is still that address. A slash inside a part stays inside it. */
const partsOf = (pathname: string) => pathname.replace(/\/+$/, "").split("/").map(decode);

export type Classified = { need: RouteNeed; listed: boolean; mailboxInPath: string | null };
/** What a request does. Unlisted: a look is "read", everything else "act". A page is only ever looked at; a write to one needs a member. */
export function classifyRequest(method: string, pathname: string): Classified {
  const parts = partsOf(pathname);
  const entry = ROUTES.find((candidate) => covers(candidate, method.toUpperCase()) && fits(candidate.path, parts));
  if (!entry) return { need: isStateChanging(method) ? "act" : "read", listed: false, mailboxInPath: null };
  return { need: entry.need, listed: true, mailboxInPath: entry.mailboxInPath ? (parts[3] ?? "") : null };
}

/** Why this person may not make this request, or null when they may. */
export const accessProblem = (access: Access | null | undefined, need: RouteNeed): string | null => (need === "self" || may(access, need) ? null : refusal(access, need));

/** How the proxy tells the route what it checked, so lib/account.ts can check the same thing again against the mailbox the route really gets. The proxy always sets it, so a value sent by a browser never arrives. */
export const NEED_HEADER = "x-inbox-need";

/** The rule a request changes, for the lock check. "all": the order of the rules. */
export function ruleTouched(method: string, pathname: string): string | "all" | null {
  if (!isStateChanging(method)) return null;
  const parts = partsOf(pathname); // ["", "api", "rules", id, ...] or ["", "api", "v1", "rules", id, ...]
  const at = parts[2] === "v1" ? 3 : 2;
  if (parts[at] !== "rules" || !parts[at + 1]) return null;
  const id = parts[at + 1]!;
  if (id === "reorder") return "all";
  if (["sets", "deleted", "choices"].includes(id) || parts[at + 2] === "duplicate") return null;
  return id;
}
