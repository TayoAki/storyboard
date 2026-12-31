import type { AccessPolicy } from "@app/core";
import { currentActor } from "../actor";
import { policyOf } from "../auth";
import type { Db, Queryable } from "../db";
import { recordTeamEvent } from "./events";

export const TEAM_NAME_MAX = 60;
export type TeamSettings = { name: string | null; policy: AccessPolicy };

export async function getTeamSettings(db: Queryable, accountId: string): Promise<TeamSettings> {
  const [row] = await db.query("select name, send_by, rules_by, replies_by from team_settings where mail_account_id = $1", [accountId]);
  return { name: row?.name ?? null, policy: policyOf(row ?? {}) };
}

export async function saveTeamSettings(db: Db, accountId: string, next: TeamSettings): Promise<void> {
  await db.tx(async (tx) => {
    const old = await getTeamSettings(tx, accountId);
    const name = next.name?.trim().slice(0, TEAM_NAME_MAX) || null;
    await tx.query(
      `insert into team_settings (mail_account_id, name, send_by, rules_by, replies_by, updated_by) values ($1, $2, $3, $4, $5, $6)
       on conflict (mail_account_id) do update set name = excluded.name, send_by = excluded.send_by, rules_by = excluded.rules_by,
         replies_by = excluded.replies_by, updated_by = excluded.updated_by, updated_at = now()`,
      [accountId, name, next.policy.send, next.policy.rules, next.policy.replies, currentActor()?.userId ?? null],
    );
    const changed = [
      ...(old.name !== name ? ["name"] : []),
      ...(["send", "rules", "replies"] as const).filter((key) => old.policy[key] !== next.policy[key]),
    ];
    if (changed.length) await recordTeamEvent(tx, { accountId, kind: "settings_changed", detail: { changed, policy: next.policy } });
  });
}
