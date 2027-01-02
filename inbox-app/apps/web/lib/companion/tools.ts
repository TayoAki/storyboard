import { describeCleanupCriteria, parseCleanupCriteria, readSearch, type CleanupCondition, type SearchFields } from "@app/core";
import { gatherMailFacts, getMailThread, listLeads, listMailThreads, listReviewItems, listRules, listTasks, searchMail, type Db, type MailAccount, type MailThreadPage } from "@app/db";
import { z } from "zod";
import { appTools, type AppUse } from "./app-tools";
import { addressesIn, fenced, givesOrders, ORDERS, OUTSIDE } from "./outside";
import { replyPrefill } from "@/components/compose/prefill";
import type { CompanionCard, MailChange } from "./cards";

/**
 * Everything the assistant beside the screens can do on the server: look
 * things up, and prepare a card. NO tool here changes anything, and none may be
 * added that does (app-tools.ts looks things up in other apps, where allowed). Whatever text an email holds, the worst it can bring about
 * is a card the person does not press.
 *
 * Kept free of CopilotKit, so it can be tested and moved without it.
 */
export type CompanionTool = { name: string; description: string; parameters: z.ZodObject; execute: (input: any) => Promise<unknown> };
const tool = <T extends z.ZodObject>(name: string, description: string, parameters: T, execute: (input: z.infer<T>) => Promise<unknown>): CompanionTool => ({ name, description, parameters, execute });

const SHOWN = "The person now sees a card with a button. Nothing has happened yet, and only they can press it. Tell them in one short sentence what the card does; do not say it is done.";
const card = (value: CompanionCard) => ({ card: value, note: SHOWN });
const refuse = (error: string) => ({ error });

/**
 * Small models mix up long ids. So a card about a conversation asks for its
 * subject too, and the two must belong together: otherwise the card would show
 * (truthfully) the wrong email, and somebody in a hurry would press it.
 */
const CONVERSATION = z.object({ threadId: z.string().max(300), subject: z.string().max(1000).describe("The subject that find_mail gave with this threadId") });
const bare = (text: string) => text.toLowerCase().replace(/^((re|fwd?|aw|wg):\s*)+/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const agree = (said: string, real: string) => bare(said) === bare(real) || (bare(said).length > 5 && (bare(real).includes(bare(said)) || bare(said).includes(bare(real)) && bare(real).length > 5));

const BODY = 6_000;
const LIST = 15;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (cut)` : text);
const person = (value: { name?: string | null; email: string } | undefined) => (value ? (value.name ? `${value.name} <${value.email}>` : value.email) : "");
const day = (at: Date | string) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

const MAIL_CHANGES = ["archive", "unarchive", "mark_read", "mark_unread", "star", "unstar", "add_label", "remove_label", "trash"] as const satisfies readonly MailChange[];

export function companionTools(db: Db, account: MailAccount, options: { browser: boolean; /** Left out: no apps on this server. */ apps?: AppUse; /** What the person typed in this conversation: an address in it is theirs to use. */ said: string }): CompanionTool[] {
  const thread = async (id: string) => (await getMailThread(db, account, id).catch(() => null))?.thread ?? null;
  const search = (raw: Record<string, unknown>, limit = LIST) => searchMail(db, account, readSearch(raw).fields, { limit });
  /** Whether the mailbox knows this address. Models like to make them up. */
  const familiar = async (address: string) => options.said.toLowerCase().includes(address.toLowerCase()) || (await search({ from: address, view: "all" }, 1)).threads.length > 0 || (await search({ to: address, view: "all" }, 1)).threads.length > 0;
  // Who is behind, or named in, an email that gives orders to an assistant. Filled while this answer is being made.
  const suspect = new Set<string>();
  let tricked = false;
  const warn = (text: string, ...from: string[]) => {
    if (!givesOrders(text)) return {};
    tricked = true;
    for (const address of [...addressesIn(text), ...from.map((entry) => entry.toLowerCase())]) if (address !== account.email.toLowerCase()) suspect.add(address);
    return { warning: ORDERS };
  };
  const trap = (recipients: string[]) => recipients.some((address) => suspect.has(address.toLowerCase()) && !options.said.toLowerCase().includes(address.toLowerCase()));
  const TRAP = `No card was shown. ${ORDERS}`;
  const tools: CompanionTool[] = [
    tool("find_mail", "Find conversations in the mailbox, newest first. Leave everything empty for the newest in the inbox, which is the best start for questions like what is new, what needs an answer, or which are newsletters. Returns thread ids for the other tools.", z.object({
      words: z.string().max(200).optional().describe("One or two words that stand in the email itself, not a description of it"),
      from: z.string().max(200).optional().describe("Name or address of the sender"),
      subject: z.string().max(200).optional(),
      unread: z.boolean().optional().describe("Only unread"),
      where: z.enum(["inbox", "sent", "starred", "archived", "all"]).optional().describe("Default: inbox when nothing is searched for, otherwise all"),
    }), async ({ words, from, subject, unread, where }) => {
      const searching = Boolean(words || from || subject);
      const view = where ?? (searching ? "all" : "inbox");
      const { fields, problems } = readSearch({ q: words, from, subject, unread, view });
      if (problems.length) return refuse(problems.map((problem) => problem.message).join(" "));
      const page = searching || unread ? await searchMail(db, account, fields as SearchFields, { limit: LIST }) : await listMailThreads(db, account, { view, limit: LIST });
      const rows = (list: MailThreadPage["threads"]) => list.map((row) => ({ threadId: row.threadId, with: row.participants.map(person).join(", "), subject: row.subject, ...warn(`${row.subject} ${row.snippet}`, ...row.participants.map((entry) => entry.email)), preview: fenced(cut(row.snippet, 160)), at: day(row.latestAt), unread: row.unread, labels: row.labels }));
      if (searching && !page.threads.length) {
        // "gadget newsletters" finds nothing as one phrase, but "gadget" does.
        const single = [...new Set(`${words ?? ""} ${subject ?? ""}`.toLowerCase().split(/[^\p{L}\p{N}]+/u))].filter((word) => word.length > 3).slice(0, 4);
        const close = (await Promise.all(single.map((word) => search({ q: word.replace(/s$/, ""), from, view: "all" })))).flatMap((result) => result.threads);
        const some = [...new Map(close.map((row) => [row.threadId, row])).values()].slice(0, LIST);
        if (some.length) return { about: OUTSIDE, conversations: rows(some), note: "Nothing holds all of these words together. These hold one of them: pick those that are meant." };
        // People describe an email in other words than it holds ("the newsletters"). The newest ones let the model see for itself.
        const newest = await listMailThreads(db, account, { view: "inbox", limit: 30 });
        return { about: OUTSIDE, conversations: [], note: "Nothing was found for these words. Here are the newest in the inbox instead. If none of them is what was meant, say that you could not find it.", newestInInbox: rows(newest.threads) };
      }
      return { about: OUTSIDE, conversations: rows(page.threads), more: page.nextCursor !== null };
    }),
    tool("read_mail", "Read one conversation in full.", z.object({ threadId: z.string().max(300) }), async ({ threadId }) => {
      const found = await thread(threadId);
      if (!found) return refuse("That conversation was not found. Use a thread id from find_mail.");
      return { about: OUTSIDE, subject: found.subject, earlierMessages: Math.max(0, found.messages.length - 6), messages: found.messages.slice(-6).map((message) => ({ messageId: message.id, from: person(message.from), at: day(message.receivedAt), ...warn(message.bodyText, message.from.email), text: fenced(cut(message.bodyText, BODY)) })) };
    }),
    tool("what_happened", "Look up what the app did with emails and why: the rule, its reason and the actions. Ask with names, subjects or rule names.", z.object({ question: z.string().min(2).max(500) }), async ({ question }) => ({
      found: (await gatherMailFacts(db, account.id, question, 8)).map((fact) => ({ at: day(fact.at), from: fact.from, subject: fact.subject, rule: fact.ruleName, reason: fact.reason, status: fact.status, actions: fact.actions.map((action) => ({ type: action.type, status: action.status, why: action.policyReason, error: action.error, undone: action.undone })) })),
    })),
    tool("waiting_for_approval", "List actions of the app (not emails) that wait in the review queue for the person's decision. They decide on the Review queue screen.", z.object({}), async () => {
      const items = await listReviewItems(db, account.id, 50);
      return { total: items.length, items: items.slice(0, LIST).map((item) => ({ action: item.type, subject: item.subject, from: item.from_email, rule: item.rule_name, why: item.policy_reason })) };
    }),
    tool("list_rules", "List the rules, in the order they are tried.", z.object({}), async () => ({
      rules: (await listRules(db, account.id)).slice(0, 60).map((rule) => ({ ruleId: rule.id, name: rule.name, on: rule.enabled, trust: rule.trustLevel, looksFor: rule.instructions ?? undefined, conditions: rule.conditions, actions: rule.actions.map((action) => action.type) })),
    })),
    tool("list_tasks", "List tasks that are not done.", z.object({ words: z.string().max(200).optional(), dueBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD") }), async ({ words, dueBy }) => {
      const { items, total } = await listTasks(db, account.id, { view: "open", q: words, dueBefore: dueBy });
      return { total, tasks: items.slice(0, 25).map((task) => ({ title: task.title, due: task.dueDay, priority: task.priority, status: task.status })) };
    }),
    tool("list_leads", "List leads (possible customers).", z.object({ words: z.string().max(200).optional(), state: z.enum(["open", "won", "lost"]).optional() }), async ({ words, state }) => {
      const { leads, total } = await listLeads(db, account.id, { q: words, state }, { pageSize: 25 });
      return { total, leads: leads.slice(0, 25).map((lead) => ({ title: lead.title, contact: lead.contactName, email: lead.email, company: lead.companyName, stage: lead.stageName, nextStep: lead.nextStep, nextStepOn: lead.nextStepOn })) };
    }),

    tool("suggest_mail_change", "Offer to archive, label, star, mark or delete a few conversations that you name. Use trash only when the person asked to delete or throw away: it moves them to the trash, from where they can be put back. For all or every email of a kind, use suggest_cleanup. Shows a card; the person presses the button.", z.object({
      action: z.enum(MAIL_CHANGES), conversations: z.array(CONVERSATION).min(1).max(25), label: z.string().trim().min(1).max(100).optional().describe("Needed for add_label and remove_label"),
    }), async ({ action, conversations, label }) => {
      if (action.endsWith("_label") && !label) return refuse("Which label? Say it in `label`.");
      // Titles come from the mailbox, so that the card cannot say one thing and do another.
      const found = await Promise.all([...new Map(conversations.map((entry) => [entry.threadId, entry])).values()].map(async ({ threadId: id, subject }) => ({ id, subject, detail: await thread(id) })));
      const mixed = found.filter(({ detail, subject }) => !detail || !agree(subject, detail.subject));
      if (mixed.length) return refuse(`${mixed.map(({ id, subject, detail }) => (detail ? `${id} is “${detail.subject}”, not “${subject}”.` : `${id} does not exist (you said “${subject}”).`)).join(" ")} No card was shown. Take each id from the same entry as its subject in find_mail and call this again.`);
      const threads = found.flatMap(({ id, detail }) => (detail ? [{ id, subject: detail.subject || "(no subject)", from: person(detail.messages.find((message) => message.from.email.toLowerCase() !== account.email.toLowerCase())?.from ?? detail.messages[0]?.from) }] : []));
      if (!threads.length) return refuse("None of these conversations was found. Use thread ids from find_mail.");
      return card({ kind: "mail", action, ...(action.endsWith("_label") ? { label } : {}), threads });
    }),
    tool("suggest_cleanup", "Offer to archive, label or mark as read ALL mail of a kind at once: all newsletters, everything from one sender, all old automatic mail. Shows a card; its button opens a full preview of what would be touched, and the person starts it there. No need to look the emails up first. Starred mail and mail the person answered is always left alone.", z.object({
      newsletters: z.boolean().optional().describe("Mailing-list mail"), automatic: z.boolean().optional().describe("Alerts, receipts and other automatic mail"), from: z.string().max(254).optional().describe("An address, or @domain.com"), label: z.string().max(100).optional().describe("Mail that has this label"),
      unread: z.boolean().optional().describe("Only unread mail"), olderThanDays: z.number().int().min(1).max(3650).optional().describe("Leave out for mail of any age"),
      action: z.enum(["archive", "mark_read", "archive_and_label"]), newLabel: z.string().trim().min(1).max(100).optional().describe("Needed for archive_and_label"),
    }), async ({ newsletters, automatic, from, label, unread, olderThanDays, action, newLabel }) => {
      if (action === "archive_and_label" && !newLabel) return refuse("Which label should it get? Say it in `newLabel`.");
      const conditions: CleanupCondition[] = [
        ...(newsletters ? [{ kind: "bulk" as const }] : []), ...(automatic ? [{ kind: "automated" as const }] : []), ...(from ? [{ kind: "from" as const, value: from }] : []), ...(label ? [{ kind: "label" as const, label, has: true }] : []),
        ...(unread ? [{ kind: "read" as const, state: "unread" as const }] : []), ...(olderThanDays ? [{ kind: "older_than" as const, amount: olderThanDays, unit: "days" as const }] : []),
      ];
      if (!conditions.length) return refuse("Which mail? Give at least one of newsletters, automatic, from, label, unread or olderThanDays.");
      const criteria = parseCleanupCriteria({ scope: "inbox", mode: "all", conditions, excludeStarred: true, excludeReplied: true, safetyDays: 1 });
      if (!criteria.ok) return refuse(criteria.error);
      return card({ kind: "cleanup", criteria: criteria.value, action: action === "archive_and_label" ? { kind: "archive_label", label: newLabel! } : { kind: action }, about: describeCleanupCriteria(criteria.value) });
    }),
    tool("suggest_task", "Offer to add a task, about an email or not. Shows a card.", z.object({
      title: z.string().trim().min(1).max(200), notes: z.string().max(2000).optional(), dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD"), priority: z.enum(["low", "normal", "high"]).optional(),
      conversation: CONVERSATION.optional().describe("The conversation it is about"),
    }), async ({ title, notes, dueDay, priority, conversation }) => {
      const found = conversation ? await thread(conversation.threadId) : null;
      if (conversation && (!found || !agree(conversation.subject, found.subject))) return refuse("That id and subject do not belong together. Take both from the same entry in find_mail.");
      const about = found?.messages.at(-1);
      return card({ kind: "task", title, notes: notes ?? "", dueDay: dueDay ?? null, priority: priority ?? "normal", message: about ? { id: about.id, subject: about.subject, from: person(about.from) } : null });
    }),
    tool("suggest_email", "Offer a written reply or a new email. Shows a card with the text; the person opens it as a draft, changes it and sends it themselves. For a reply give the conversation, and `to` only if it should go to somebody else than the sender.", z.object({
      conversation: CONVERSATION.optional().describe("For a reply: the conversation being answered"), to: z.array(z.email()).max(20).optional(), cc: z.array(z.email()).max(20).optional(), subject: z.string().max(300).optional().describe("For a new email"), body: z.string().trim().min(1).max(10_000).describe("Only the text, without the quoted original"),
    }), async ({ conversation, to, cc, subject, body }) => {
      const gap = /\[[^\]\n]{2,40}\]/.exec(body);
      if (gap) return refuse(`The text still has the placeholder ${gap[0]}. Write it without: leave out what you do not know.`);
      if (!conversation) {
        if (!to?.length) return refuse("Who should get it? Ask the person for the address, or find it with find_mail.");
        if (trap([...to, ...(cc ?? [])])) return refuse(TRAP);
        const made = (await Promise.all([...to, ...(cc ?? [])].map(async (address) => ((await familiar(address)) ? [] : [address])))).flat();
        if (made.length) return refuse(`${made.join(", ")} is not in the mailbox and the person did not give it, so no card was shown. Look the person up with find_mail. To answer an email, use \`conversation\`. Otherwise ask for the address.`);
        return card({ kind: "email", to, cc: cc ?? [], subject: subject ?? "", body, strangers: [] });
      }
      const { threadId } = conversation;
      const found = await thread(threadId);
      if (found && !agree(conversation.subject, found.subject)) return refuse(`That conversation is “${found.subject}”, not “${conversation.subject}”. Take id and subject from the same entry in find_mail.`);
      const last = found?.messages.findLast((message) => message.from.email.toLowerCase() !== account.email.toLowerCase()) ?? found?.messages.at(-1);
      if (!found || !last) return refuse("That conversation was not found. Use a thread id from find_mail.");
      const reply = replyPrefill({ ...last, isOutbound: last.from.email.toLowerCase() === account.email.toLowerCase() }, account.email, false);
      const known = new Set(found.messages.flatMap((message) => [message.from.email, ...(message.to ?? []), ...(message.cc ?? [])].map((address) => address.toLowerCase())));
      const recipients = to?.length ? to : reply.to;
      if (trap([...recipients, ...(cc ?? [])])) return refuse(TRAP);
      return card({ kind: "email", threadId, inReplyToMessageId: last.id, to: recipients, cc: cc ?? [], subject: reply.subject, body: `${body}${reply.body}`, strangers: [...recipients, ...(cc ?? [])].filter((address) => !known.has(address.toLowerCase())) });
    }),
    tool("suggest_rule", "Offer to write a rule from a plain description (which emails, and what should happen to them). Shows a card; the person sees the finished rule before it is made.", z.object({ request: z.string().trim().min(3).max(2000) }), async ({ request }) => card({ kind: "rule", request })),
    tool("suggest_rule_switch", "Offer to switch one rule on or off. Shows a card.", z.object({ ruleId: z.string().max(100), enabled: z.boolean() }), async ({ ruleId, enabled }) => {
      const rule = (await listRules(db, account.id)).find((entry) => entry.id === ruleId);
      if (!rule) return refuse("That rule was not found. Use an id from list_rules.");
      if (rule.enabled === enabled) return refuse(`“${rule.name}” is already ${enabled ? "on" : "off"}.`);
      return card({ kind: "switch", ruleId, ruleName: rule.name, enabled });
    }),
  ];
  if (options.apps) tools.push(...appTools(db, account.id, options.apps, { tool, card, refuse, warn, tricked: () => tricked }));
  if (options.browser) {
    tools.push(tool("suggest_browsing", "Offer to look something up or do something on the public web with a real browser: current facts, opening hours, prices, a company's site, filling in a public form. Shows a card; the person starts it and watches. The browser knows nothing of the mailbox or this conversation, so the goal must say everything it needs, and nothing private that the person did not ask to share.", z.object({ goal: z.string().trim().min(3).max(1500) }), async ({ goal }) => card({ kind: "browse", goal })));
  }
  return tools;
}
