import {
  actionsByType, countActivity, emailsPerDay, getAccountSettings, getDecisionDetail, insightRange, insightRuleStats, listActivity, listReviewPage, listRules, listScheduled, mayPropose, MAX_DRAFT, PROPOSABLE, proposeAction,
  type ApiKey, type Db,
} from "@app/db";
import { z } from "zod";
import { toApiDecision, toApiDecisionDetail, toApiReviewItem, toApiRule, toApiScheduled } from "@/lib/api-v1/serialize";

/**
 * What another AI tool can do here: look, and propose. There is no tool that
 * approves, sends, changes a rule or touches the mailbox, whatever the key's
 * scopes are. The app keeps no text of emails, so none can be read.
 */
export type ToolContext = { db: Db; key: ApiKey };
type ServerTool<S extends z.ZodType = z.ZodType> = { name: string; title: string; description: string; readOnly: boolean; input: S; run(context: ToolContext, input: z.output<S>): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> };
const tool = <S extends z.ZodType>(entry: ServerTool<S>) => entry as unknown as ServerTool;

const limit = z.number().int().min(1).max(50).default(20).describe("How many, at most 50.");
const id = z.string().min(1).max(100);
const STATUSES = ["applied", "awaiting_approval", "scheduled", "planned", "failed", "no_match", "skipped"] as const;

export const SERVER_TOOLS: readonly ServerTool[] = [
  tool({
    name: "list_activity", title: "Recent activity", readOnly: true, description: "What the app decided for each email, newest first: sender, subject, rule, actions. No email text.",
    input: z.object({ status: z.enum(STATUSES).optional().describe("Only emails in this state."), rule_id: id.optional().describe("Only emails this rule matched."), limit }).strict(),
    run: async ({ db, key }, input) => {
      const filters = { ...(input.status ? { status: input.status } : {}), ...(input.rule_id ? { rule: input.rule_id } : {}) };
      const page = await listActivity(db, key.accountId, filters, { limit: input.limit });
      return { ok: true, value: { emails: page.rows.map(toApiDecision), total: await countActivity(db, key.accountId, filters) } };
    },
  }),
  tool({
    name: "get_activity", title: "One email's story", readOnly: true, description: "Why the app did what it did with one email, action by action.",
    input: z.object({ decision_id: id.describe("The id of an entry from list_activity.") }).strict(),
    run: async ({ db, key }, input) => {
      const detail = await getDecisionDetail(db, key.accountId, input.decision_id);
      return detail ? { ok: true, value: toApiDecisionDetail(detail) } : { ok: false, error: "There is no email with that id." };
    },
  }),
  tool({
    name: "list_waiting", title: "Waiting for approval", readOnly: true, description: "Actions the user has not approved yet. They can only be approved by the user, in the app.",
    input: z.object({ limit }).strict(),
    run: async ({ db, key }, input) => ({ ok: true, value: { waiting: (await listReviewPage(db, key.accountId, { limit: input.limit, after: null })).map(toApiReviewItem) } }),
  }),
  tool({
    name: "list_scheduled", title: "Scheduled actions", readOnly: true, description: "Actions that will run later, soonest first.",
    input: z.object({ limit }).strict(),
    run: async ({ db, key }, input) => ({ ok: true, value: { scheduled: (await listScheduled(db, key.accountId, { limit: input.limit })).items.map(toApiScheduled) } }),
  }),
  tool({
    name: "list_rules", title: "Rules", readOnly: true, description: "The user's rules, in the order they are checked.", input: z.object({}).strict(),
    run: async ({ db, key }) => ({ ok: true, value: { rules: (await listRules(db, key.accountId)).map(toApiRule) } }),
  }),
  tool({
    name: "get_insights", title: "Numbers", readOnly: true, description: "Emails per day, what each rule did and which actions ran, over 7, 30 or 90 days.",
    input: z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }).strict(),
    run: async ({ db, key }, input) => {
      const { timezone } = await getAccountSettings(db, key.accountId);
      const range = insightRange(key.accountId, input.days, timezone);
      const [days, rules, actions] = await Promise.all([emailsPerDay(db, range), insightRuleStats(db, range), actionsByType(db, range)]);
      return { ok: true, value: { timezone, days, rules, actions } };
    },
  }),
  tool({
    name: "propose_action", title: "Propose something for one email", readOnly: false,
    description: "Puts one action for one received email in the user's review queue. Nothing happens unless the user approves it. A draft_reply is saved as a draft when approved; it is never sent.",
    input: z.object({
      decision_id: id.describe("The id of an entry from list_activity."), action: z.enum(PROPOSABLE),
      label: z.string().max(60).optional().describe("For label: the label's name."), body: z.string().max(MAX_DRAFT).optional().describe("For draft_reply: the text of the draft."),
      why: z.string().min(1).max(300).describe("One sentence for the user: why this is a good idea."),
    }).strict(),
    run: async ({ db, key }, input) => {
      const made = await proposeAction(db, key, { decisionId: input.decision_id, action: input.action, label: input.label, body: input.body, why: input.why });
      return made.ok ? { ok: true, value: { action_id: made.actionId, status: "waiting for the user" } } : made;
    },
  }),
];

/** The tools this key may use now. Asked for every request. */
export async function toolsFor({ db, key }: ToolContext): Promise<ServerTool[]> {
  const reads = key.scopes.includes("read");
  const proposes = reads && (await mayPropose(db, key));
  return SERVER_TOOLS.filter((entry) => (entry.readOnly ? reads : proposes));
}

export const describeTool = (entry: Pick<ServerTool, "name" | "title" | "description" | "readOnly" | "input">) => ({
  name: entry.name, title: entry.title, description: entry.description,
  inputSchema: z.toJSONSchema(entry.input, { io: "input" }),
  annotations: { readOnlyHint: entry.readOnly, destructiveHint: false, idempotentHint: entry.readOnly, openWorldHint: false },
});
