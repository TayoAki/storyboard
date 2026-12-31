import { aiConfigFromEnv, readForMeeting, type AiConfig } from "@app/ai";
import { checkBrief, lastSaid, pickBriefMail, unproven, BRIEF_LIMITS, type MeetingPerson, type Message } from "@app/core";
import { BRIEF_JOB, failBrief, finishBrief, getAccount, getMeeting, getMeetingSettings, isSkipped, loadEngineSettings, PLAN_EMAILS_USED_UP, startBrief, type BriefResult } from "@app/db";
import { readOnly, type MailReader } from "@app/mail";
import { registerHandler } from "../hooks";

/**
 * Preparing a meeting: reads the owner's mail with the people in it, keeps the
 * emails that really are between them, and lets a model point at sentences
 * worth remembering. Every sentence is then looked up in its email by code;
 * one that is not there is dropped. Nothing here changes a mailbox or sends
 * anything, and nothing written here goes into an email.
 */

/** Conversations opened for one preparation, all people together. */
const MAX_THREADS = 40;

let llm: AiConfig | null = null;
/** For tests and the demo: the model endpoint to use instead of the one from the environment. */
export function configureMeetingBriefs(config: AiConfig | null): void {
  llm = config;
}

async function mailWith(reader: MailReader, people: MeetingPerson[]): Promise<{ messages: Message[]; partial: boolean }> {
  const threads = new Set<string>();
  let partial = false;
  // Everybody gets a fair share, so one busy person does not push out the others.
  const share = Math.max(3, Math.min(BRIEF_LIMITS.threadsPerPerson, Math.floor(MAX_THREADS / Math.max(1, people.length))));
  for (const person of people) {
    const page = await reader.listThreads({ view: "all", query: person.email, limit: share });
    if (page.nextCursor) partial = true;
    for (const thread of page.threads) if (threads.size < MAX_THREADS) threads.add(thread.threadId);
  }
  const messages: Message[] = [];
  for (const id of threads) messages.push(...(await reader.getThread(id)).messages);
  return { messages, partial };
}

/** A sentence the person can act on. Details stay in the worker log. */
function readable(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[meetings]", message);
  const status = /Model request failed \((\d+)\)/.exec(message)?.[1];
  if (status === "401" || status === "403") return "The AI service refused the request. Check the model key in the worker's settings.";
  if (status === "429") return "The AI service is busy or over its limit. Try again in a moment.";
  return "The AI service did not give an answer that could be used. Try again in a moment.";
}

registerHandler(BRIEF_JOB, async (engine, job) => {
  const brief = await startBrief(engine.db, String(job.payload.briefId));
  if (!brief) return;
  const account = await getAccount(engine.db, brief.accountId);
  const meeting = await getMeeting(engine.db, brief.accountId, brief.meetingId);
  if (!account || !meeting) return failBrief(engine.db, brief.id, "The meeting was deleted.");
  if (account.status !== "active") return failBrief(engine.db, brief.id, "This mailbox is not connected, so its mail cannot be read.");

  const settings = await getMeetingSettings(engine.db, account.id);
  const skipped = meeting.people.filter((person) => isSkipped(person.email, settings.skipPeople));
  const wanted = meeting.people.filter((person) => !skipped.includes(person));
  const people = wanted.slice(0, BRIEF_LIMITS.people);
  const now = new Date();
  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - settings.monthsBack);

  let found: { messages: Message[]; partial: boolean };
  try {
    found = await mailWith(readOnly(engine.providerFor(account)), people);
  } catch (error) {
    console.error("[meetings]", error instanceof Error ? error.message : error);
    if (job.attempts < job.max_attempts) throw error;
    return failBrief(engine.db, brief.id, "The mailbox could not be read. Try again in a moment.");
  }
  const { emails, leftOut } = pickBriefMail({ messages: found.messages, owner: account.email, people, since, until: meeting.end < now ? meeting.start : null });
  const result: BriefResult = {
    coverage: {
      emails: emails.length, from: emails.at(-1)?.at.toISOString() ?? null, to: emails[0]?.at.toISOString() ?? null, since: since.toISOString(), leftOut, people: people.length,
      skipped: skipped.map((person) => person.email), notLookedAt: wanted.slice(people.length).map((person) => person.email), partial: found.partial,
    },
    lastSaid: lastSaid(emails, people), items: [], unproven: 0, aiSkipped: null, model: null, tokensIn: 0, tokensOut: 0,
  };
  if (emails.length > 0) {
    const env = aiConfigFromEnv();
    const base = llm ?? env;
    const limits = await loadEngineSettings(engine.db, account.id, { classifyModel: base.classifyModel, draftModel: base.draftModel });
    if (limits.overBudgetWhy === PLAN_EMAILS_USED_UP) result.aiSkipped = `${PLAN_EMAILS_USED_UP}, so only the last emails are shown.`;
    else if (limits.overBudget) result.aiSkipped = "Today's AI budget is used up, so only the last emails are shown. Prepare again tomorrow, or raise the budget in Settings.";
    else if (!base.apiKey) result.aiSkipped = "No AI service is set up, so only the last emails are shown.";
    else {
      try {
        const { statements, usage } = await readForMeeting({ ...base, classifyModel: limits.classifyModel }, { title: meeting.title, emails });
        const checked = checkBrief(statements, emails);
        Object.assign(result, { items: checked.items, unproven: unproven(checked.dropped), model: usage.model, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut });
      } catch (error) {
        // What needs no model is still worth having.
        result.aiSkipped = `${readable(error)} The last emails are shown below.`;
      }
    }
  }
  await finishBrief(engine.db, brief.id, result);
});
