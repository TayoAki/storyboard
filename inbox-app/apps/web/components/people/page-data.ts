import { companyChoices, getAccountSettings, getDb, listPeopleFields, listPeopleTags, type MailAccount } from "@app/db";
import type { FilterChoices } from "./PeopleFilters";
import { one, type Params } from "./filter";

/** Shared by the server pages of this area. */

export const pageOf = (params: Params) => Math.max(1, Math.min(10_000, Math.floor(Number(one(params.page)) || 1)));
export const timezoneOf = async (account: MailAccount) => (await getAccountSettings(getDb(), account.id)).timezone;

export async function filterChoices(accountId: string): Promise<FilterChoices> {
  const db = getDb();
  const [tags, companies, fields] = await Promise.all([listPeopleTags(db, accountId), companyChoices(db, accountId), listPeopleFields(db, accountId, "contact")]);
  return { tags: tags.map(({ id, name }) => ({ id, name })), companies, fields };
}
