import { NEW_NAMES_PER_DAY, type FieldSupport, type Message, type PlannerDeps } from "@app/core";
import { APPROVED_REASON, conversationSource, knownNewName, listCategories, newNamesLeft, type Db, type MailAccount } from "@app/db";
import type { MailProvider } from "@app/mail";

/**
 * What the engine needs around one message beyond the message itself: its
 * conversation, and the facts for checking "{{…}}" values. Shared by the
 * pipeline and dry runs, so the two cannot come to differ. Reads only.
 */

type Reads = Pick<MailProvider, "getThread" | "listLabels">;
export type ContextInput = { db: Db; account: MailAccount; message: Message; mail: Reads; /** This is not the last try: fail, and let the job run again, rather than go on without an answer. */ retry: boolean };

/** Add the conversation, and whether the sender's category is only the AI's word. */
export async function withContext({ db, account, message, mail, retry }: ContextInput): Promise<Message> {
  return {
    ...message, conversation: conversationSource(db, account.id, message, mail, { retry }),
    ...(message.senderCategory && (await categoryIsModels(db, account.id, message.from.email)) ? { senderCategoryFilled: true } : {}),
  };
}

/**
 * The category rests on a model's word and no person confirmed it: the AI
 * sorted the sender, or a rule set it where the model chose the rule or wrote
 * the value. (Accepting a suggestion makes it the user's own.)
 */
async function categoryIsModels(db: Db, accountId: string, email: string): Promise<boolean> {
  const rows = await db.query(
    `select 1 from senders s join sender_category_assignments c on c.sender_id = s.id left join actions_log a on a.id = c.action_id
     where s.mail_account_id = $1 and s.email = $2 and (c.source = 'ai' or (c.source = 'rule' and a.policy_reason is distinct from '${APPROVED_REASON}' and (
       a.id is null or a.filled is not null
       or exists (select 1 from decision_matches m where m.decision_id = a.decision_id and m.rule_id = a.rule_id and m.source in ('model', 'thread')))))`,
    [accountId, email.trim().toLowerCase()],
  );
  return rows.length > 0;
}

const UNUSABLE = "The AI could not be asked, or its answer could not be used";

/** Planner steps that can fill in and check fields. `names` holds what a dry run "added" so far. */
export function withFieldSupport(planner: PlannerDeps, { db, account, mail, retry }: Omit<ContextInput, "message">, names: ReadonlySet<string> = new Set()): PlannerDeps {
  let labels: Promise<Map<string, string>> | undefined;
  const readLabels = async () => {
    try {
      return new Map((await mail.listLabels()).filter((label) => label.type === "user").map((label) => [label.name.toLowerCase(), label.name]));
    } catch (error) {
      if (retry) throw error;
      // Not known whether a name exists: it then counts as a new one, which the daily limit covers.
      console.error("[fields]", error instanceof Error ? error.message : error);
      return new Map<string, string>();
    }
  };
  const fieldSupport: FieldSupport = {
    categories: async () => (await listCategories(db, account.id)).map((category) => category.name),
    existingName: async (name) =>
      (await (labels ??= readLabels())).get(name.toLowerCase()) ?? (await knownNewName(db, account.id, name)) ?? [...names].find((other) => other.toLowerCase() === name.toLowerCase()) ?? null,
    newNamesLeft: async () => Math.min(NEW_NAMES_PER_DAY, await newNamesLeft(db, account.id)) - names.size,
  };
  return {
    ...(planner.modelOff ? { modelOff: planner.modelOff } : {}),
    classify: (...args) => planner.classify(...args),
    extractLead: (message) => planner.extractLead(message),
    draftReply: (...args) => planner.draftReply(...args),
    fillFields: async (message, fields) => {
      if (!planner.fillFields) return { values: {}, problem: UNUSABLE };
      try {
        return await planner.fillFields(message, fields);
      } catch (error) {
        if (retry) throw error;
        console.error("[fields]", error instanceof Error ? error.message : error);
        return { values: {}, problem: UNUSABLE };
      }
    },
    fieldSupport,
  };
}
