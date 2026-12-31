import { getDb, listTaskProjects, taskClock } from "@app/db";
import { teamPage } from "@/lib/team";

/** What every tasks screen starts from: the mailbox, today's date there, who may work here, and the projects. Null when signed out. */
export async function tasksPage() {
  const team = await teamPage();
  if (!team) return null;
  const db = getDb();
  const { today, zone } = await taskClock(db, team.account.id);
  const projects = await listTaskProjects(db, team.account.id, today);
  return {
    db, accountId: team.account.id, account: team.account, userId: team.user.id, today, zone, projects, workers: team.workers, act: team.can("act"), manage: team.can("mailbox"),
    projectChoices: projects.filter((project) => !project.archived).map(({ id, name }) => ({ id, name })), sandbox: team.account.provider === "sandbox",
  };
}
type Param = string | string[] | undefined;
export const one = (value: Param): string | undefined => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
export const pageNumber = (value: Param): number => Math.max(1, Math.min(10_000, Math.floor(Number(one(value))) || 1));
export type SearchParams = { searchParams: Promise<Record<string, Param>> };
