import { randomUUID } from "node:crypto";
import { cleanName, companyDomain, companyNameFromDomain, isAutoReply, isListMail, isValidEmail, PEOPLE_LIMITS, type Message } from "@app/core";
import type { Db, Queryable } from "./db";
import { isAutomatedAddress } from "./reply-logic";

/** People and companies: the address book, and how mail fills it. */

/** A refusal in plain words. `status` is the HTTP status a route answers with; `field` names the input it is about. */
export class PeopleError extends Error {
  constructor(message: string, public status = 400, public field?: string) {
    super(message);
    this.name = "PeopleError";
  }
}
export const peopleGone = (what: string) => new PeopleError(`That ${what} was not found.`, 404);
export const newId = (prefix: string) => `${prefix}_${randomUUID()}`;
/** Two requests with the same name: the unique index refuses the second. */
export const isDuplicate = (error: unknown) => (error as { code?: string })?.code === "23505";

export type ContactSource = "mail" | "manual" | "import" | "lead" | "sample";
export type PeopleSettings = { addFrom: "everyone" | "two_way" | "off"; ignoredDomains: string[] };

export async function getPeopleSettings(db: Queryable, accountId: string): Promise<PeopleSettings> {
  const [row] = await db.query("select add_from, ignored_domains from people_settings where mail_account_id = $1", [accountId]);
  return row ? { addFrom: row.add_from, ignoredDomains: row.ignored_domains } : { addFrom: "everyone", ignoredDomains: [] };
}

export async function savePeopleSettings(db: Queryable, accountId: string, next: PeopleSettings): Promise<PeopleSettings> {
  const domains = [...new Set(next.ignoredDomains.map((domain) => domain.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  const bad = domains.find((domain) => domain.length > 253 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain));
  if (bad) throw new PeopleError(`“${bad}” is not a domain.`, 400, "ignoredDomains");
  if (domains.length > 500) throw new PeopleError("Up to 500 domains can be left out.", 400, "ignoredDomains");
  await db.query(
    `insert into people_settings (mail_account_id, add_from, ignored_domains) values ($1, $2, $3)
     on conflict (mail_account_id) do update set add_from = excluded.add_from, ignored_domains = excluded.ignored_domains, updated_at = now()`,
    [accountId, next.addFrom, domains],
  );
  return { addFrom: next.addFrom, ignoredDomains: domains };
}

// ---- events (timelines) -----------------------------------------------------

export type PeopleEvent = {
  accountId: string; contactId?: string | null; leadId?: string | null; enrollmentId?: string | null;
  kind: string; text: string; detail?: Record<string, unknown>; userId?: string | null; /** The same key twice records one event. */ dedupeKey?: string; at?: Date;
};
export async function recordPeopleEvent(db: Queryable, event: PeopleEvent): Promise<boolean> {
  const rows = await db.query(
    `insert into people_events (mail_account_id, contact_id, lead_id, enrollment_id, kind, text, detail, actor_user_id, dedupe_key, at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10, now())) on conflict (mail_account_id, dedupe_key) where dedupe_key is not null do nothing returning id`,
    [event.accountId, event.contactId ?? null, event.leadId ?? null, event.enrollmentId ?? null, event.kind, event.text.slice(0, 500), JSON.stringify(event.detail ?? {}), event.userId ?? null, event.dedupeKey ?? null, event.at ?? null],
  );
  return rows.length > 0;
}

// ---- companies --------------------------------------------------------------

/** The company of an address: found by its domain, or made. Null for a public mail service and for a domain the user left out. */
export async function companyForEmail(tx: Queryable, accountId: string, email: string, source: ContactSource): Promise<string | null> {
  const domain = companyDomain(email);
  if (!domain || (await getPeopleSettings(tx, accountId)).ignoredDomains.includes(domain)) return null;
  const [row] = await tx.query<{ id: string }>(
    `insert into companies (id, mail_account_id, name, domain, source) values ($1, $2, $3, $4, $5)
     on conflict (mail_account_id, domain) where domain is not null do update set domain = excluded.domain returning id`,
    [newId("co"), accountId, companyNameFromDomain(domain), domain, source],
  );
  return row!.id;
}

/**
 * A company by its name. When the user names one for an address whose domain
 * has no company yet, the new company gets that domain, so later mail finds
 * the same one. A name out of a stranger's form never claims a domain.
 */
export async function companyByName(tx: Queryable, accountId: string, rawName: string, source: ContactSource, email?: string): Promise<string | null> {
  const name = cleanName(rawName);
  if (!name) return null;
  await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`company:${accountId}`]);
  const [found] = await tx.query<{ id: string }>("select id from companies where mail_account_id = $1 and lower(name) = lower($2) order by created_at limit 1", [accountId, name]);
  if (found) return found.id;
  const id = newId("co");
  const own = email && (source === "import" || source === "manual") ? companyDomain(email) : null;
  const domain = own && !(await getPeopleSettings(tx, accountId)).ignoredDomains.includes(own) ? own : null;
  const [made] = domain ? await tx.query(
    "insert into companies (id, mail_account_id, name, domain, source) values ($1, $2, $3, $4, $5) on conflict (mail_account_id, domain) where domain is not null do nothing returning id", [id, accountId, name, domain, source]) : [];
  if (!made) await tx.query("insert into companies (id, mail_account_id, name, source) values ($1, $2, $3, $4)", [id, accountId, name, source]);
  return id;
}

export type CompanyInput = { name: string; domain?: string | null; about?: string | null };
function cleanCompany(input: CompanyInput) {
  const name = cleanName(input.name);
  if (!name) throw new PeopleError("Give the company a name.", 400, "name");
  const domain = input.domain?.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, "").replace(/\/.*$/, "") || null;
  if (domain && companyDomain(`x@${domain}`) !== domain) throw new PeopleError("Enter the company’s own domain, such as acme.com. Public mail services cannot be used.", 400, "domain");
  return { name, domain, about: input.about?.trim().slice(0, PEOPLE_LIMITS.about) || null };
}

export async function createCompany(db: Db, accountId: string, input: CompanyInput): Promise<string> {
  const company = cleanCompany(input);
  const id = newId("co");
  try {
    return await db.tx(async (tx) => {
      await tx.query("insert into companies (id, mail_account_id, name, domain, about) values ($1, $2, $3, $4, $5)", [id, accountId, company.name, company.domain, company.about]);
      if (company.domain) await claimDomain(tx, accountId, id, company.domain);
      return id;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new PeopleError("You already have a company with this domain.", 409, "domain");
    throw error;
  }
}

/** A domain the user gives to a company is wanted again, and its people without a company join it. */
async function claimDomain(tx: Queryable, accountId: string, companyId: string, domain: string) {
  await tx.query("update people_settings set ignored_domains = array_remove(ignored_domains, $2) where mail_account_id = $1", [accountId, domain]);
  await tx.query(
    `update contacts set company_id = $2, updated_at = now() where mail_account_id = $1 and company_id is null
       and id in (select contact_id from people_addresses where mail_account_id = $1 and split_part(email, '@', 2) = $3)`,
    [accountId, companyId, domain],
  );
}

export async function updateCompany(db: Db, accountId: string, id: string, input: CompanyInput): Promise<void> {
  const company = cleanCompany(input);
  try {
    await db.tx(async (tx) => {
      const rows = await tx.query("update companies set name = $3, domain = $4, about = $5, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, company.name, company.domain, company.about]);
      if (rows.length === 0) throw peopleGone("company");
      if (company.domain) await claimDomain(tx, accountId, id, company.domain);
    });
  } catch (error) {
    if (isDuplicate(error)) throw new PeopleError("You already have a company with this domain.", 409, "domain");
    throw error;
  }
}

/** Its people stay, without a company. Mail does not make it again. */
export async function deleteCompany(db: Db, accountId: string, id: string): Promise<void> {
  await db.tx(async (tx) => {
    const [gone] = await tx.query<{ domain: string | null }>("delete from companies where id = $1 and mail_account_id = $2 returning domain", [id, accountId]);
    if (!gone) throw peopleGone("company");
    if (gone.domain) {
      await tx.query(
        `insert into people_settings (mail_account_id, ignored_domains) values ($1, array[$2])
         on conflict (mail_account_id) do update set ignored_domains = array_append(array_remove(people_settings.ignored_domains, $2), $2)`,
        [accountId, gone.domain],
      );
    }
  });
}

// ---- contacts ---------------------------------------------------------------

export type NewContact = { email: string; name?: string | null; nameByUser?: boolean; companyName?: string | null; source: ContactSource; jobTitle?: string | null; phone?: string | null };

/**
 * The person an address belongs to, made when there is none. Safe when two
 * jobs do it at once: the address row is the lock. `made` says which it was.
 */
export async function ensureContact(tx: Queryable, accountId: string, input: NewContact): Promise<{ id: string; made: boolean }> {
  const email = input.email.trim().toLowerCase();
  await tx.query("insert into people_addresses (mail_account_id, email) values ($1, $2) on conflict do nothing", [accountId, email]);
  const [address] = await tx.query<{ contact_id: string | null; name_seen: string | null }>("select contact_id, name_seen from people_addresses where mail_account_id = $1 and email = $2 for update", [accountId, email]);
  if (address!.contact_id) return { id: address!.contact_id, made: false };
  const id = newId("ct");
  const company = (input.companyName ? await companyByName(tx, accountId, input.companyName, input.source, email) : null) ?? (await companyForEmail(tx, accountId, email, input.source));
  await tx.query(
    "insert into contacts (id, mail_account_id, name, name_source, company_id, job_title, phone, source) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    [id, accountId, cleanName(input.name) ?? address!.name_seen, input.nameByUser && cleanName(input.name) ? "user" : "mail", company, cleanName(input.jobTitle, PEOPLE_LIMITS.title), cleanPhone(input.phone), input.source],
  );
  await tx.query("update people_addresses set contact_id = $3, is_primary = true, ignored = false where mail_account_id = $1 and email = $2", [accountId, email, id]);
  return { id, made: true };
}

const cleanPhone = (value: string | null | undefined) => cleanName(value?.replace(/^\+/, "00"), PEOPLE_LIMITS.phone)?.replace(/^00/, "+") ?? null;

export type ContactInput = {
  name: string | null; emails: string[]; /** One of `emails`. Default: the first. */ primary?: string;
  /** An existing company, or a name to find or make one by. Neither: by the domain of the main address. `null`: none. */
  companyId?: string | null; companyName?: string | null; jobTitle?: string | null; phone?: string | null;
};

function cleanEmails(input: ContactInput): { emails: string[]; primary: string } {
  const emails = [...new Set(input.emails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) throw new PeopleError("Enter an email address.", 400, "emails");
  if (emails.length > PEOPLE_LIMITS.addresses) throw new PeopleError(`A person can have up to ${PEOPLE_LIMITS.addresses} addresses.`, 400, "emails");
  const bad = emails.find((email) => !isValidEmail(email));
  if (bad) throw new PeopleError(`“${bad.slice(0, 80)}” is not an email address.`, 400, "emails");
  const primary = input.primary?.trim().toLowerCase();
  return { emails, primary: primary && emails.includes(primary) ? primary : emails[0]! };
}

async function chosenCompany(tx: Queryable, accountId: string, input: ContactInput, primary: string): Promise<string | null> {
  if (input.companyId) {
    const [own] = await tx.query("select 1 from companies where id = $1 and mail_account_id = $2", [input.companyId, accountId]);
    if (!own) throw new PeopleError("Choose a company from the list.", 400, "company");
    return input.companyId;
  }
  if (input.companyName?.trim()) return companyByName(tx, accountId, input.companyName, "manual", primary);
  return input.companyId === null ? null : companyForEmail(tx, accountId, primary, "manual");
}

/** Make the addresses belong to a person. Refused when one of them is somebody else's. */
async function setAddresses(tx: Queryable, accountId: string, contactId: string, emails: string[], primary: string): Promise<void> {
  for (const email of [...emails].sort()) await tx.query("insert into people_addresses (mail_account_id, email) values ($1, $2) on conflict do nothing", [accountId, email]);
  const rows = await tx.query<{ email: string; contact_id: string | null; name: string | null }>(
    "select a.email, a.contact_id, c.name from people_addresses a left join contacts c on c.id = a.contact_id where a.mail_account_id = $1 and a.email = any($2) order by a.email for update of a", [accountId, emails]);
  const taken = rows.find((row) => row.contact_id && row.contact_id !== contactId);
  if (taken) throw new PeopleError(`${taken.email} already belongs to ${taken.name ?? "another person"}. Merge the two instead.`, 409, "emails");
  await tx.query("update people_addresses set contact_id = null, is_primary = false, ignored = true where contact_id = $1 and not email = any($2)", [contactId, emails]);
  await tx.query("update people_addresses set contact_id = $2, is_primary = (email = $4), ignored = false where mail_account_id = $1 and email = any($3)", [accountId, contactId, emails, primary]);
}

export async function createContact(db: Db, accountId: string, input: ContactInput, userId: string | null = null): Promise<string> {
  const { emails, primary } = cleanEmails(input);
  return db.tx(async (tx) => {
    const id = newId("ct");
    const name = cleanName(input.name);
    await tx.query(
      "insert into contacts (id, mail_account_id, name, name_source, company_id, job_title, phone, source) values ($1, $2, $3, $4, $5, $6, $7, 'manual')",
      [id, accountId, name, name ? "user" : "mail", await chosenCompany(tx, accountId, input, primary), cleanName(input.jobTitle, PEOPLE_LIMITS.title), cleanPhone(input.phone)],
    );
    await setAddresses(tx, accountId, id, emails, primary);
    await recordPeopleEvent(tx, { accountId, contactId: id, kind: "contact_added", text: "Added by hand", userId });
    return id;
  });
}

export async function updateContact(db: Db, accountId: string, id: string, input: ContactInput): Promise<void> {
  const { emails, primary } = cleanEmails(input);
  await db.tx(async (tx) => {
    const [current] = await tx.query("select name, name_source from contacts where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!current) throw peopleGone("person");
    const name = cleanName(input.name);
    // An untouched name keeps following their emails.
    const source = name === current.name ? current.name_source : name ? "user" : "mail";
    await tx.query(
      "update contacts set name = $2, name_source = $3, company_id = $4, job_title = $5, phone = $6, updated_at = now() where id = $1",
      [id, name, source, await chosenCompany(tx, accountId, { ...input, companyId: input.companyId ?? (input.companyName?.trim() ? undefined : null) }, primary), cleanName(input.jobTitle, PEOPLE_LIMITS.title), cleanPhone(input.phone)],
    );
    await setAddresses(tx, accountId, id, emails, primary);
  });
}

/** Delete people with their notes, leads and places in sequences. Their mail stays, and mail does not bring them back. */
export async function deleteContacts(db: Db, accountId: string, ids: string[]): Promise<number> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId); // a step that is being claimed finishes first
    const own = (await tx.query<{ id: string }>("select id from contacts where mail_account_id = $1 and id = any($2) order by id for update", [accountId, ids])).map((row) => row.id);
    await tx.query("update people_addresses set ignored = true, contact_id = null, is_primary = false where contact_id = any($1)", [own]);
    await tx.query("delete from contacts where id = any($1)", [own]);
    return own.length;
  });
}

/**
 * Everything that decides whether an automatic email may go out takes this
 * lock: claiming a send, a reply arriving, the do-not-contact list, a merge,
 * and every change to a sequence or the people in it. So each of them happens
 * either before a send is claimed, and is seen, or after it.
 */
export const lockSequences = (tx: Queryable, accountId: string) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`sequences:${accountId}`]);

// ---- from the mail ----------------------------------------------------------

export type SeenMessage = Pick<Message, "id" | "threadId" | "from" | "to" | "cc" | "subject" | "receivedAt" | "isOutbound" | "headers">;

/** Who an email was exchanged with, as far as they are people: never list mail, never a no-reply address, never the owner. */
export function correspondents(message: SeenMessage, ownerEmail: string): { email: string; name: string | null }[] {
  const own = ownerEmail.trim().toLowerCase();
  const usable = (email: string) => email !== own && isValidEmail(email) && !isAutomatedAddress(email);
  const from = message.from.email.trim().toLowerCase();
  if (!message.isOutbound && from !== own) return isListMail(message) || !usable(from) ? [] : [{ email: from, name: cleanName(message.from.name) }];
  return [...new Set([...message.to, ...(message.cc ?? [])].map((address) => address.trim().toLowerCase()))].filter(usable).slice(0, 25).map((email) => ({ email, name: null }));
}

/**
 * Note one email for everyone it was exchanged with, and add them to the
 * address book when the user wants that. Repeating it changes nothing.
 */
export async function recordPeopleMessage(db: Db, accountId: string, ownerEmail: string, message: SeenMessage): Promise<{ added: number }> {
  const people = correspondents(message, ownerEmail).sort((a, b) => (a.email < b.email ? -1 : 1));
  if (people.length === 0) return { added: 0 };
  const direction = message.isOutbound || message.from.email.trim().toLowerCase() === ownerEmail.trim().toLowerCase() ? "out" : "in";
  const automatic = direction === "in" && isAutoReply(message);
  return db.tx(async (tx) => {
    const { addFrom } = await getPeopleSettings(tx, accountId);
    let added = 0;
    for (const { email, name } of people) {
      const fresh = await tx.query(
        `insert into people_messages (mail_account_id, message_id, email, direction, thread_id, subject, at, automatic) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing returning 1`,
        [accountId, message.id, email, direction, message.threadId, message.subject.slice(0, 500), message.receivedAt, automatic],
      );
      if (fresh.length === 0 || automatic) continue;
      const [address] = await tx.query(
        `insert into people_addresses (mail_account_id, email, name_seen, first_at, last_in_at, last_out_at, emails_in, emails_out)
         values ($1, $2, $3, $4, case when $5 = 'in' then $4::timestamptz end, case when $5 = 'out' then $4::timestamptz end, ($5 = 'in')::int, ($5 = 'out')::int)
         on conflict (mail_account_id, email) do update set
           name_seen = case when $3::text is not null and $4 >= coalesce(people_addresses.last_in_at, '-infinity') then $3 else people_addresses.name_seen end,
           first_at = least(people_addresses.first_at, $4), last_in_at = greatest(people_addresses.last_in_at, excluded.last_in_at), last_out_at = greatest(people_addresses.last_out_at, excluded.last_out_at),
           emails_in = people_addresses.emails_in + excluded.emails_in, emails_out = people_addresses.emails_out + excluded.emails_out
         returning contact_id, ignored, name_seen, emails_out`,
        [accountId, email, name, message.receivedAt, direction],
      );
      if (address.contact_id) {
        if (address.name_seen) await tx.query("update contacts set name = $2, updated_at = now() where id = $1 and name_source = 'mail' and name is distinct from $2", [address.contact_id, address.name_seen]);
      } else if (!address.ignored && (addFrom === "everyone" || (addFrom === "two_way" && address.emails_out > 0))) {
        const { made } = await ensureContact(tx, accountId, { email, name: address.name_seen, source: "mail" });
        if (made) added++;
      }
    }
    return { added };
  });
}
