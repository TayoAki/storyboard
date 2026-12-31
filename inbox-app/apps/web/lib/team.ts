import { may, type Need } from "@app/core";
import { countUnseenMentions, getDb, listMembers, memberName, type Member } from "@app/db";
import { currentMember, currentUser, type MailboxMember } from "./account";

/** What the team screens start from: the person, their rights, and their colleagues. Null when signed out or without a mailbox. */
export type TeamPage = MailboxMember & { members: Member[]; /** People who can be given work. */ workers: { id: string; name: string }[]; can: (need: Need) => boolean };
export async function teamPage(): Promise<TeamPage | null> {
  const member = await currentMember();
  if (!member) return null;
  const members = await listMembers(getDb(), member.account.id);
  return {
    ...member, members, can: (need) => may(member.actor, need),
    workers: members.filter((person) => may({ role: person.role }, "act")).map((person) => ({ id: person.id, name: memberName(person) })),
  };
}

/** The sidebar count: comments that mention the person who is looking. */
export async function countMyMentions(db: Parameters<typeof countUnseenMentions>[0], accountId: string): Promise<number> {
  return countUnseenMentions(db, accountId, (await currentUser())?.id ?? null);
}
