import { isPublicMailDomain } from "./cold-email";
import { oneLine } from "./digest";
import { senderDomain } from "./unsubscribe";

/** People and companies: names, matching and filters. Pure. */

export const PEOPLE_LIMITS = { name: 120, title: 120, phone: 40, note: 5000, about: 2000, tag: 40, tags: 100, fields: 30, options: 30, value: 500, addresses: 10, segments: 50 } as const;
export const FIELD_TYPES = ["text", "number", "date", "choice", "yes_no"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type FieldOwner = "contact" | "company" | "lead";
export type PeopleField = { id: string; appliesTo: FieldOwner; name: string; type: FieldType; options: string[] };

/** A name as it may be stored: one line, no control characters, no markup brackets. Null when nothing usable is left. */
export function cleanName(value: string | null | undefined, max: number = PEOPLE_LIMITS.name): string | null {
  const text = oneLine((value ?? "").replace(/[<>\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ""), max).replace(/^["']+|["']+$/g, "").trim();
  return text && !/^[^\p{L}\p{N}]+$/u.test(text) ? text : null;
}

/** The company domain of an address, or null for a public mail service, where the domain says nothing about the person. */
export function companyDomain(email: string): string | null {
  const domain = senderDomain(email);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) && !isPublicMailDomain(domain) ? domain : null;
}

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);
/** A first guess at a company's name from its domain: "harbor-lights.co.uk" → "Harbor Lights". The user can change it. */
export function companyNameFromDomain(domain: string): string {
  const parts = domain.split(".");
  const at = parts.length > 2 && SECOND_LEVEL.has(parts[parts.length - 2]!) ? parts.length - 3 : parts.length - 2;
  const label = parts[Math.max(0, at)] ?? domain;
  return label.split("-").filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ") || domain;
}

// ---- custom fields ----------------------------------------------------------

/** Check a value for a field. `value` is null when the field should be emptied. */
export function cleanFieldValue(field: Pick<PeopleField, "name" | "type" | "options">, raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const text = typeof raw === "boolean" ? (raw ? "yes" : "no") : String(raw ?? "").trim();
  if (!text) return { ok: true, value: null };
  if (text.length > PEOPLE_LIMITS.value) return { ok: false, error: `Keep “${field.name}” under ${PEOPLE_LIMITS.value} characters.` };
  switch (field.type) {
    case "number": {
      const number = Number(text.replace(/[\s,](?=\d{3}\b)/g, ""));
      return Number.isFinite(number) ? { ok: true, value: String(number) } : { ok: false, error: `“${field.name}” must be a number.` };
    }
    case "date": {
      const date = new Date(`${text}T00:00:00Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? { ok: true, value: text } : { ok: false, error: `“${field.name}” must be a date like 2027-03-31.` };
    }
    case "choice": {
      const option = field.options.find((entry) => entry.toLowerCase() === text.toLowerCase());
      return option ? { ok: true, value: option } : { ok: false, error: `“${field.name}” must be one of: ${field.options.join(", ")}.` };
    }
    case "yes_no":
      if (/^(yes|y|true|1)$/i.test(text)) return { ok: true, value: "yes" };
      if (/^(no|n|false|0)$/i.test(text)) return { ok: true, value: "no" };
      return { ok: false, error: `“${field.name}” must be yes or no.` };
    default:
      return { ok: true, value: text };
  }
}

// ---- filters (the list, segments, export) -----------------------------------

export type PeopleFilter = {
  q?: string;
  /** Any of these tags. */
  tags?: string[];
  companyId?: string;
  /** you: they wait for your answer. them: you wait for theirs. */
  owes?: "you" | "them";
  source?: "mail" | "manual" | "import" | "lead";
  /** Last contact at least, or at most, this many days ago. */
  quietDays?: number;
  activeDays?: number;
  minEmails?: number;
  /** With an open lead, or without any lead. */
  lead?: "open" | "none";
  field?: { id: string; op: "is" | "contains" | "set" | "empty"; value?: string };
};

const id = (value: unknown) => (typeof value === "string" && /^[\w-]{1,80}$/.test(value) ? value : undefined);
const whole = (value: unknown, max: number) => {
  const number = Math.floor(Number(value));
  return value !== "" && value !== null && Number.isFinite(number) && number > 0 ? Math.min(max, number) : undefined;
};
const oneOf = <T extends string>(value: unknown, list: readonly T[]) => (list.includes(value as T) ? (value as T) : undefined);

/** A filter from an address bar, a form or the database: anything not understood is left out. */
export function cleanPeopleFilter(raw: unknown): PeopleFilter {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const tags = (Array.isArray(input.tags) ? input.tags : typeof input.tags === "string" ? input.tags.split(",") : []).map(id).filter(Boolean).slice(0, 20) as string[];
  const op = oneOf(input.field?.op, ["is", "contains", "set", "empty"] as const);
  const fieldId = id(input.field?.id);
  const value = String(input.field?.value ?? "").trim().slice(0, PEOPLE_LIMITS.value);
  const filter: PeopleFilter = {
    q: typeof input.q === "string" ? input.q.trim().slice(0, 200) || undefined : undefined,
    tags: tags.length ? tags : undefined,
    companyId: id(input.companyId),
    owes: oneOf(input.owes, ["you", "them"] as const),
    source: oneOf(input.source, ["mail", "manual", "import", "lead"] as const),
    quietDays: whole(input.quietDays, 3650), activeDays: whole(input.activeDays, 3650), minEmails: whole(input.minEmails, 100_000),
    lead: oneOf(input.lead, ["open", "none"] as const),
    field: op && fieldId && (op === "set" || op === "empty" || value) ? { id: fieldId, op, ...(op === "is" || op === "contains" ? { value } : {}) } : undefined,
  };
  return Object.fromEntries(Object.entries(filter).filter(([, entry]) => entry !== undefined)) as PeopleFilter;
}

/** The filter in words, for a segment's description. */
export function describePeopleFilter(filter: PeopleFilter, names: { tags?: Record<string, string>; companies?: Record<string, string>; fields?: Record<string, string> } = {}): string {
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  const parts = [
    filter.q && `matching “${filter.q}”`,
    filter.tags && `tagged ${filter.tags.map((tag) => names.tags?.[tag] ?? "a deleted tag").join(" or ")}`,
    filter.companyId && `at ${names.companies?.[filter.companyId] ?? "a deleted company"}`,
    filter.owes === "you" && "waiting for your answer",
    filter.owes === "them" && "who owe you an answer",
    filter.source && { mail: "added from your mail", manual: "added by hand", import: "added by an import", lead: "added as a lead" }[filter.source],
    filter.quietDays && `not in touch for ${days(filter.quietDays)}`,
    filter.activeDays && `in touch in the last ${days(filter.activeDays)}`,
    filter.minEmails && `with ${filter.minEmails} or more emails`,
    filter.lead === "open" && "with an open lead",
    filter.lead === "none" && "without a lead",
    filter.field && `where “${names.fields?.[filter.field.id] ?? "a deleted field"}” ${filter.field.op === "set" ? "is filled in" : filter.field.op === "empty" ? "is empty" : `${filter.field.op} “${filter.field.value}”`}`,
  ].filter(Boolean);
  return parts.length ? `People ${parts.join(", ")}` : "Everyone";
}

// ---- duplicates -------------------------------------------------------------

const GENERIC_LOCAL = /^(info|hello|hi|contact|sales|support|office|admin|team|mail|billing|accounts?|enquiries|help|service|jobs|press)$/;
const nameKey = (name: string | null) => (name ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").split(/\s+/).filter(Boolean).sort().join(" ");

export type DuplicateInput = { id: string; name: string | null; emails: string[]; companyId: string | null };
export type DuplicatePair = { a: string; b: string; reason: string; sure: boolean };

/** Pairs that look like one person with two addresses. Only a suggestion: a person decides. */
export function findDuplicates(people: DuplicateInput[], notSame: ReadonlySet<string> = new Set(), limit = 200): DuplicatePair[] {
  const pairs = new Map<string, DuplicatePair>();
  const add = (x: DuplicateInput, y: DuplicateInput, reason: string, sure: boolean) => {
    const [a, b] = x.id < y.id ? [x.id, y.id] : [y.id, x.id];
    const key = `${a}|${b}`;
    if (a !== b && !notSame.has(key) && (!pairs.has(key) || (sure && !pairs.get(key)!.sure))) pairs.set(key, { a, b, reason, sure });
  };
  const group = (keyOf: (person: DuplicateInput) => string[], reason: (key: string) => string, sure: (x: DuplicateInput, y: DuplicateInput) => boolean) => {
    const groups = new Map<string, DuplicateInput[]>();
    for (const person of people) for (const key of new Set(keyOf(person))) groups.set(key, [...(groups.get(key) ?? []), person]);
    // A very common key says little, and every pair of a big group would drown the rest.
    for (const [key, members] of groups) if (members.length > 1 && members.length <= 5) members.forEach((x, i) => members.slice(i + 1).forEach((y) => add(x, y, reason(key), sure(x, y))));
  };
  group((p) => (nameKey(p.name).includes(" ") ? [nameKey(p.name)] : []), () => "They have the same name", (x, y) => x.companyId !== null && x.companyId === y.companyId);
  group(
    (p) => p.emails.map((email) => email.split("@")[0]!.replace(/\+.*$/, "").replace(/[._-]/g, "")).filter((local) => local.length >= 6 && !GENERIC_LOCAL.test(local)),
    (key) => `Both use “${key}” in front of the @`, () => false,
  );
  return [...pairs.values()].sort((x, y) => Number(y.sure) - Number(x.sure)).slice(0, limit);
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// ---- importing --------------------------------------------------------------

/** What a column of an imported file can be. `field:<id>` is one of the user's own fields. */
export const IMPORT_TARGETS = ["email", "name", "first_name", "last_name", "company", "job_title", "phone", "tags", "note"] as const;
const GUESSES: [RegExp, (typeof IMPORT_TARGETS)[number]][] = [
  [/^(e-?mail( address)?|address e-?mail|work e-?mail)$/i, "email"], [/^(first|given)[ _-]?name$/i, "first_name"], [/^(last|family)[ _-]?name$|^surname$/i, "last_name"],
  [/^(full |contact |display )?name$/i, "name"], [/^(company|organi[sz]ation|account|business)( name)?$/i, "company"], [/^(job )?(title|role|position)$/i, "job_title"],
  [/^(phone|mobile|telephone|tel)( number)?$/i, "phone"], [/^(tags?|labels?|groups?)$/i, "tags"], [/^(notes?|comments?)$/i, "note"],
];

/** Guess what each column holds from its heading. "" means "leave it out". No target is used twice. */
export function guessMapping(header: string[], fields: Pick<PeopleField, "id" | "name">[] = []): string[] {
  const used = new Set<string>();
  return header.map((title) => {
    const own = fields.find((field) => field.name.toLowerCase() === title.trim().toLowerCase());
    const target = GUESSES.find(([pattern]) => pattern.test(title.trim()))?.[1] ?? (own ? `field:${own.id}` : "");
    if (!target || used.has(target)) return "";
    used.add(target);
    return target;
  });
}
