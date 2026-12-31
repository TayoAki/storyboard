import { addApprovalRule, addComment, createInvitation, lockRule, memberAccess, type Db } from "@app/db";
import * as approvalRule from "@/app/api/team/approval-rules/[id]/route";
import * as comment from "@/app/api/team/comments/[id]/route";
import * as comments from "@/app/api/team/conversations/[threadId]/comments/route";
import * as conversation from "@/app/api/team/conversations/[threadId]/route";
import * as invitation from "@/app/api/team/invitations/[id]/route";
import * as handover from "@/app/api/team/members/[id]/handover/route";
import * as member from "@/app/api/team/members/[id]/route";
import * as ruleLock from "@/app/api/team/rule-locks/[ruleId]/route";
import { ACCOUNT, addRule, USER } from "./helpers";

/** The team's part of auth-isolation-routes.test.ts: one of everything in the first person's team, and every route that takes one of its ids. */
export async function teamFixtures(db: Db) {
  await db.query("insert into users (id, email, name) values ('user_colleague', 'private.colleague@mycompany.test', 'Private Colleague') on conflict do nothing");
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_colleague', $1, 'member')", [ACCOUNT]);
  await db.query("insert into team_conversations (mail_account_id, thread_id, subject) values ($1, 't_private_team', 'Private team subject')", [ACCOUNT]);
  const owner = (await memberAccess(db, USER, ACCOUNT))!;
  const said = await addComment(db, owner, { threadId: "t_private_team", body: "Private remark" });
  const invited = await createInvitation(db, owner, { role: "viewer", note: "Private note" });
  const routed = await addApprovalRule(db, ACCOUNT, { ruleId: null, covers: "sends", approverId: null, approverRole: "member", needed: 1 });
  const lockable = await addRule(db, ACCOUNT, "Private lockable rule");
  const locked = await addRule(db, ACCOUNT, "Private locked rule");
  await lockRule(db, owner, locked);
  if (!said.ok || !invited.ok || !routed.ok) throw new Error("The team fixtures could not be made");
  return { colleague: "user_colleague", teamThread: "t_private_team", comment: said.id, invitation: invited.id, approvalRule: routed.id, lockable, locked };
}

const APPROVAL = { ruleId: null, covers: "all", approverId: null, approverRole: "admin", needed: 1 };
export const TEAM_ATTEMPTS = [
  { name: "colleague's role", module: member, method: "PATCH", id: "colleague", body: { role: "admin" } },
  { name: "hand over a colleague's work", module: handover, method: "POST", id: "colleague", body: { to: USER } },
  { name: "assign a conversation", module: conversation, method: "PATCH", id: "teamThread", param: "threadId", body: { status: "done" } },
  { name: "comment on a conversation", module: comments, method: "POST", id: "teamThread", param: "threadId", body: { body: "Taken over" } },
  { name: "edit a comment", module: comment, method: "PATCH", id: "comment", body: { body: "Taken over" } },
  { name: "delete a comment", module: comment, method: "DELETE", id: "comment" },
  { name: "withdraw an invitation", module: invitation, method: "DELETE", id: "invitation" },
  { name: "change who approves", module: approvalRule, method: "PUT", id: "approvalRule", body: APPROVAL },
  { name: "move who approves", module: approvalRule, method: "PATCH", id: "approvalRule", body: { move: "up" } },
  { name: "remove who approves", module: approvalRule, method: "DELETE", id: "approvalRule" },
  { name: "lock a rule", module: ruleLock, method: "PUT", id: "lockable", param: "ruleId", body: {} },
  { name: "unlock a rule", module: ruleLock, method: "DELETE", id: "locked", param: "ruleId" },
  { name: "remove a colleague", module: member, method: "DELETE", id: "colleague", body: {} },
] as const;
