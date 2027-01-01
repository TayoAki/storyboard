import type { Queryable } from "./db";

/** People a person talks about, for spelling their names right. */
export type VoicePeople = { /** They were written to: their names may correct what was heard. */ known: string[]; /** Only ever written by them: a hint to the listener, and never a correction, since a stranger chooses that name. */ others: string[] };
const LOOKS_LIKE_A_NAME = /^\p{L}[\p{L}'’.-]*(?: \p{L}[\p{L}'’.-]*){0,3}$/u;
export const VOICE_PEOPLE_LIMIT = 60;

export async function voicePeople(db: Queryable, accountId: string): Promise<VoicePeople> {
  const rows = await db.query<{ name: string; known: boolean }>(
    `select trim(coalesce(c.name, a.name_seen)) as name, bool_or(a.emails_out > 0 or c.name_source = 'user') as known, max(greatest(a.last_in_at, a.last_out_at)) as at
     from people_addresses a left join contacts c on c.id = a.contact_id
     where a.mail_account_id = $1 and not a.ignored and coalesce(c.name, a.name_seen) is not null and (a.contact_id is not null or a.emails_out > 0)
     group by 1 order by 2 desc, 3 desc nulls last, 1 limit $2`,
    [accountId, VOICE_PEOPLE_LIMIT * 2],
  );
  const usable = rows.filter(({ name }) => name.length >= 2 && name.length <= 40 && LOOKS_LIKE_A_NAME.test(name)).slice(0, VOICE_PEOPLE_LIMIT);
  return { known: usable.filter((row) => row.known).map((row) => row.name), others: usable.filter((row) => !row.known).map((row) => row.name) };
}
