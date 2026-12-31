import { randomUUID } from "node:crypto";
import type { Role } from "@app/core";
import { withActor, type Actor } from "../actor";
import type { Db, Queryable } from "../db";
import { mailReaderFor } from "../mail-reader";
import { memberAccess } from "../mailboxes";
import type { MailAccount } from "../repo";
import { fillSandboxWithSamples } from "../sandbox-samples";
import { addApprovalRule } from "./approval-rules";
import { approvalGate } from "./approvals";
import { addComment } from "./comments";
import { changeConversation, ensureConversation, type ConversationStatus } from "./conversations";
import { recordTeamEvent } from "./events";
import { createInvitation } from "./invitations";
import { listSharedRules, lockRule } from "./locks";
import type { TeamResult } from "./members";

/** A made-up team for a sandbox mailbox, so the screens can be judged with something on them. The names are invented and the addresses are on a reserved domain, so nobody can sign in as them. */
const PEOPLE: { name: string; key: string; role: Role }[] = [
  { name: "Noor Hallam", key: "noor", role: "admin" },
  { name: "Tomas Reyle", key: "tomas", role: "member" },
  { name: "Imke Sandoval", key: "imke", role: "member" },
  { name: "Petra Quill", key: "petra", role: "viewer" },
];
const COMMENTS = [
  "They asked about this last month as well. I would offer the same terms.",
  "I can take this one, but I need the delivery date from the warehouse first.",
  "Please do not promise a discount here until we have talked about it.",
  "Phoned them this morning. They are happy to wait until Thursday.",
  "Is this the same order as the one from last week?",
  "Done on my side. Closing it once they confirm.",
];

async function samplePerson(tx: Queryable, accountId: string, person: (typeof PEOPLE)[number], owner: Actor): Promise<Actor> {
  const email = `${person.key}.${accountId.replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase()}@sample-team.example`;
  const [user] = await tx.query<{ id: string }>("insert into users (id, email, name) values ($1, $2, $3) on conflict (email) do update set name = excluded.name returning id", [`user_${randomUUID()}`, email, person.name]);
  const added = await tx.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict do nothing returning user_id", [user!.id, accountId, person.role]);
  if (added.length) await recordTeamEvent(tx, { accountId, kind: "joined", subjectId: user!.id, detail: { role: person.role }, actor: { userId: user!.id, name: person.name } });
  return { ...owner, userId: user!.id, name: person.name, email, role: person.role };
}

/** Three actions waiting in the review queue, as the worker leaves them. */
async function sampleReview(db: Db, account: MailAccount, ruleId: string | null, ruleName: string | null, messages: { id: string; threadId: string; from: string; subject: string }[]) {
  const kinds: { type: string; tier: number; params: object }[] = [
    { type: "reply", tier: 2, params: { body: "Thank you for getting in touch. We have your message and will answer fully by tomorrow." } },
    { type: "archive", tier: 1, params: {} },
    { type: "reply", tier: 2, params: { body: "Yes, that works for us. Shall we say Tuesday at ten?" } },
  ];
  const made: string[] = [];
  for (const [index, kind] of kinds.entries()) {
    const message = messages[index];
    if (!message) break;
    const [decision] = await db.query(
      `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, rule_id, rule_name, source)
       values ($1, $2, $3, $4, $5, $6, 'Sample item', 'awaiting_approval', $7, $8, 'static') on conflict do nothing returning id`,
      [`dec_${randomUUID()}`, account.id, message.id, message.threadId, message.from, message.subject, ruleId, ruleName],
    );
    if (!decision) continue;
    const id = `act_${randomUUID()}`;
    await db.query(
      "insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, rule_id, rule_name) values ($1, $2, 0, $3, $4, $5, 'awaiting_approval', 'This rule only suggests', true, $6, $7)",
      [id, decision.id, kind.type, kind.tier, JSON.stringify(kind.params), ruleId, ruleName],
    );
    made.push(id);
  }
  return made;
}

export async function fillSampleTeam(db: Db, account: MailAccount, owner: Actor): Promise<TeamResult<{ people: number; conversations: number }>> {
  if (account.provider !== "sandbox") return { ok: false, code: "invalid", error: "Sample data can only be added to a sandbox mailbox." };
  const existing = await db.query("select 1 from mailbox_members m join users u on u.id = m.user_id where m.mailbox_id = $1 and u.email like '%@sample-team.example' limit 1", [account.id]);
  if (existing.length) return { ok: false, code: "invalid", error: "The sample team is already here. Remove its people first to add it again." };

  const reader = mailReaderFor(db, account);
  if ((await reader.listThreads({ view: "inbox", limit: 20 })).threads.length < 12) await fillSandboxWithSamples(db, account, { threads: 40, seed: 11 });
  const people = await db.tx(async (tx) => {
    const list: Actor[] = [];
    for (const person of PEOPLE) list.push(await samplePerson(tx, account.id, person, owner));
    return list;
  });
  const [noor, tomas, imke] = people as [Actor, Actor, Actor, Actor];

  const threads = (await reader.listThreads({ view: "inbox", limit: 18 })).threads;
  const holders = [tomas, imke, owner, tomas, noor, null, imke, tomas, null, imke, owner, null];
  const statuses: ConversationStatus[] = ["open", "waiting", "open", "done", "open", "open", "done", "open", "open", "waiting", "done", "open"];
  let conversations = 0;
  for (const [index, thread] of threads.entries()) {
    if (!(await ensureConversation(db, account, thread.threadId, reader))) continue;
    conversations++;
    const holder = holders[index % holders.length]!;
    await withActor(noor, () => changeConversation(db, account.id, thread.threadId, { ...(holder ? { assigneeId: holder.userId } : {}), status: statuses[index % statuses.length] }));
    if (index % 2 === 0) {
      const author = [tomas, imke, noor][(index / 2) % 3]!;
      const mention = index % 6 === 0 && author.userId !== owner.userId;
      await addComment(db, author, { threadId: thread.threadId, body: `${mention ? `@${owner.name} ` : ""}${COMMENTS[(index / 2) % COMMENTS.length]}`, mentions: mention ? [owner.userId] : [] });
    }
  }
  // Spread the moments out, so ages and the workload are not all "just now".
  await db.query("update team_conversations set status_at = now() - (abs(hashtext(thread_id)) % 5000) * interval '1 minute', updated_at = now() - (abs(hashtext(thread_id)) % 3000) * interval '1 minute' where mail_account_id = $1", [account.id]);
  await db.query("update team_comments set created_at = now() - (abs(hashtext(id)) % 2800) * interval '1 minute' where mail_account_id = $1", [account.id]);

  const rules = await listSharedRules(db, account.id);
  const lockable = rules.find((rule) => rule.enabled && !rule.managed && !rule.inSet && !rule.locked);
  if (lockable) await lockRule(db, owner, lockable.id, "Our accountant needs every one of these.");
  await withActor(owner, () => addApprovalRule(db, account.id, { ruleId: null, covers: "sends", approverId: null, approverRole: "member", needed: 2 }));
  const other = rules.find((rule) => rule.id !== lockable?.id) ?? null;
  const messages = [];
  for (const thread of threads.slice(0, 6)) {
    const message = (await reader.getThread(thread.threadId)).messages.find((entry) => !entry.isOutbound);
    if (message) messages.push({ id: message.id, threadId: message.threadId, from: message.from.email, subject: message.subject });
  }
  const waiting = await sampleReview(db, account, other?.id ?? null, other?.name ?? null, messages);
  if (waiting[0]) await db.tx((tx) => approvalGate(tx, waiting[0]!, "approve", {}, { actor: tomas }));
  await createInvitation(db, owner, { role: "viewer", email: "auditor@sample-team.example", note: "Read-only, for the yearly check.", days: 14 });
  return { ok: true, people: people.length, conversations };
}
/** For tests: the sample people of a mailbox. */
export const sampleMember = async (db: Queryable, accountId: string, key: string): Promise<Actor | null> => {
  const [row] = await db.query("select u.id from users u join mailbox_members m on m.user_id = u.id where m.mailbox_id = $1 and u.email like $2", [accountId, `${key}.%@sample-team.example`]);
  return row ? memberAccess(db, row.id, accountId) : null;
};
