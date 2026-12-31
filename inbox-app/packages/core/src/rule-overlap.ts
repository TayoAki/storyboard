import { FILE_KINDS, fileKind } from "./attachments";
import { patternMatches, senderMatches, textMatches } from "./match";
import type { Message, Rule, SenderPattern } from "./types";

/**
 * Static analysis of a list of rules: does one always get another's mail
 * first? It only answers "yes" when the fixed conditions prove it. "No answer"
 * means "not proven", never "they cannot overlap".
 */

type Field = "from" | "to" | "cc" | "subject" | "body" | "category" | "mailType" | "calendar" | "attachment";
const FIELDS: readonly Field[] = ["from", "to", "cc", "subject", "body", "category", "mailType", "calendar", "attachment"];
/** A set of emails: every listed field must hold, by any one of its alternatives. {} is every email. */
type Shape = Partial<Record<Field, string[]>>;

const alternatives = (text: string | undefined) => (text ?? "").split(/[,|]/).map((part) => part.trim().toLowerCase()).filter(Boolean);

type Facts = {
  rule: Rule;
  /** Emails the rule surely matches, with no AI involved. */
  sure: Shape[];
  /** Emails the rule could match at all: a superset of what it does match. */
  possible: Shape[];
  notFrom: string[];
  notSubject: string[];
};

function factsOf(rule: Rule, patterns: SenderPattern[]): Facts {
  const mine = patterns.filter((pattern) => pattern.ruleId === rule.id);
  const learned: Shape[] = mine.filter((pattern) => !pattern.exclude).map((pattern) => ({ [pattern.field]: alternatives(pattern.value) }));
  const never = (field: "from" | "subject") => mine.filter((pattern) => pattern.exclude && pattern.field === field).flatMap((pattern) => alternatives(pattern.value));
  const facts: Facts = {
    rule, sure: [...learned], possible: [...learned],
    notFrom: [...alternatives(rule.conditions.notFrom), ...never("from")], notSubject: [...alternatives(rule.conditions.notSubject), ...never("subject")],
  };
  const add = (shape: Shape, sure: boolean) => {
    facts.possible.push(shape);
    if (sure) facts.sure.push(shape);
  };
  const ai = Boolean(rule.instructions?.trim());

  if (rule.kind === "lead_source" && rule.leadSource) {
    add({ from: rule.leadSource.trustedSenders.flatMap(alternatives) }, true);
    if (ai) add({}, false);
    return facts;
  }
  const fields = FIELDS.filter((field) => rule.conditions[field] && (field !== "mailType" || ["bulk", "personal"].includes(rule.conditions[field]!)));
  if (fields.length === 0) {
    if (ai) add({}, false);
  } else if (rule.matchMode === "all") {
    add(Object.fromEntries(fields.map((field) => [field, alternatives(rule.conditions[field])])), !ai);
  } else {
    for (const field of fields) add({ [field]: alternatives(rule.conditions[field]) }, true);
    if (ai) add({}, false);
  }
  return facts;
}

/** Every email with `inner` also has `outer`. */
function implied(field: Field, inner: string, outer: string): boolean {
  if (field === "from" || field === "to" || field === "cc") return inner === outer || (outer.startsWith("@") && inner.endsWith(outer));
  if (field === "subject" || field === "body") return inner.includes(outer);
  // Any PDF is a file, and "report.pdf" is one of the PDFs.
  if (field === "attachment") return outer === "any" || inner === outer || (!(FILE_KINDS as readonly string[]).includes(inner) && inner !== "any" && fileKind({ name: `x.${inner.replace(/^\./, "")}`, type: "" }) === outer);
  if (field === "calendar") return inner === outer || outer === "any";
  return inner === outer;
}

const inside = (inner: Shape, outer: Shape) =>
  FIELDS.every((field) => !outer[field] || Boolean(inner[field]?.length && inner[field]!.every((a) => outer[field]!.some((b) => implied(field, a, b)))));

/** `a` looks at every email of a conversation that `b` looks at. The first email always comes before the user wrote anything. */
function looksWider(a: Rule, b: Rule): boolean {
  const [wide, narrow] = [a.threadScope ?? "every", b.threadScope ?? "every"];
  return wide === "every" || wide === narrow || (wide === "until_replied" && narrow === "first");
}

/** `a` surely takes every email of `shape` that `b` could match. `a`'s own exceptions must not let any through. */
function takes(a: Facts, shape: Shape, b: Facts): boolean {
  if (!looksWider(a.rule, b.rule) || !a.sure.some((sure) => inside(shape, sure))) return false;
  const fromSafe = a.notFrom.every(
    (except) =>
      b.notFrom.some((other) => implied("from", except, other)) ||
      Boolean(shape.from?.length && shape.from.every((sender) => !implied("from", sender, except) && !implied("from", except, sender))),
  );
  return fromSafe && a.notSubject.every((except) => b.notSubject.some((other) => implied("subject", except, other)));
}

/** The rules that between them take everything `b` could match, or null when that is not proven. */
function takenBy(b: Facts, others: Facts[]): string[] | null {
  if (b.possible.length === 0) return null;
  const takers = new Set<string>();
  const find = (shape: Shape) => others.find((a) => takes(a, shape, b));
  for (const shape of b.possible) {
    const one = find(shape);
    if (one) {
      takers.add(one.rule.id);
      continue;
    }
    // No single rule takes it all: try each alternative of one field on its own.
    const split = FIELDS.filter((field) => (shape[field]?.length ?? 0) > 1)
      .map((field) => shape[field]!.map((value) => find({ ...shape, [field]: [value] })))
      .find((found) => found.every(Boolean));
    if (!split) return null;
    for (const taker of split) takers.add(taker!.rule.id);
  }
  return [...takers];
}

/** Does `a` surely match every email that `b` could match, by fixed conditions alone? */
export function covers(a: Rule, b: Rule, patterns: SenderPattern[] = []): boolean {
  return takenBy(factsOf(b, patterns), [factsOf(a, patterns)]) !== null;
}

/** A rule with what is known about the set it is in. */
export type PlacedRule = {
  rule: Rule;
  setId?: string | null;
  /** The set can be off at times (switched off, or on a schedule), so this rule cannot be relied on to take mail. */
  setMayBeOff?: boolean;
  /** Settled by a check of its own when the search reaches it (`message.ruleChecks`), so a fixed rule further down does not go first. */
  ownCheck?: boolean;
};

export type OverlapFinding =
  /** `ruleId` can never handle an email: `byIds` take all of it. `side` "below": it needs the AI, and rules further down match by fixed conditions first. */
  | { kind: "unreachable"; ruleId: string; byIds: string[]; side: "above" | "below" | "both" }
  /** Same emails; `sameActions` says whether they also do the same. `ruleId` is the lower one; `blocked` when the higher one always ends the search first. */
  | { kind: "duplicate"; ruleId: string; otherId: string; sameActions: boolean; blocked: boolean };

const sorted = (text: string | undefined) => [...new Set(alternatives(text))].sort();
function sameMail(a: Rule, b: Rule): boolean {
  const key = (rule: Rule) => {
    const picking = FIELDS.map((field) => sorted(rule.conditions[field]));
    const count = picking.filter((list) => list.length).length + (rule.instructions?.trim() ? 1 : 0);
    const text = (rule.instructions ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const lead = rule.kind === "lead_source" ? sorted(rule.leadSource?.trustedSenders.join(",")) : null;
    return JSON.stringify([rule.kind, lead ?? picking, text, count > 1 && !lead ? rule.matchMode : "", sorted(rule.conditions.notFrom), sorted(rule.conditions.notSubject), rule.threadScope ?? "every"]);
  };
  return key(a) === key(b);
}
function sameActions(a: Rule, b: Rule): boolean {
  const key = (rule: Rule) =>
    JSON.stringify([
      rule.actions.map((action) => JSON.stringify([action.type, Object.entries(action.params ?? {}).sort(), action.delayMinutes ?? 0, [...(action.allowed ?? [])].sort(), [...(action.cancelIf ?? [])].sort()])).sort(),
      rule.leadSource?.template ?? null,
    ]);
  return key(a) === key(b);
}

/** What the rules alone prove, for rules in list order. Rules that are off are left out. */
export function analyseRules(placed: PlacedRule[], patterns: SenderPattern[] = []): OverlapFinding[] {
  const active = placed.filter((entry) => entry.rule.enabled).sort((a, b) => a.rule.position - b.rule.position).map((entry) => ({ ...entry, facts: factsOf(entry.rule, patterns) }));
  const findings: OverlapFinding[] = [];
  active.forEach((entry, index) => {
    const reliable = (other: PlacedRule) => !other.rule.continueMatching && (!other.setMayBeOff || (Boolean(other.setId) && other.setId === entry.setId));
    const twin = active.slice(0, index).find((other) => sameMail(other.rule, entry.rule));
    const above = active.slice(0, index).filter(reliable);
    // A rule only the AI can decide is not asked about once a fixed match ends the search, even one further down.
    const below = entry.facts.sure.length === 0 && !entry.ownCheck && !entry.rule.continueMatching ? active.slice(index + 1).filter(reliable) : [];
    const by = takenBy(entry.facts, [...above, ...below].map((other) => other.facts));
    const blocked = Boolean(twin && by?.length === 1 && by[0] === twin.rule.id);
    if (twin) findings.push({ kind: "duplicate", ruleId: entry.rule.id, otherId: twin.rule.id, sameActions: sameActions(twin.rule, entry.rule), blocked });
    if (!by || blocked) return;
    const isAbove = (id: string) => above.some((other) => other.rule.id === id);
    findings.push({ kind: "unreachable", ruleId: entry.rule.id, byIds: by, side: by.every(isAbove) ? "above" : by.some(isAbove) ? "both" : "below" });
  });
  return findings;
}

/** An email the app has already handled, as far as it is stored: no text, no recipients. */
export type HandledEmail = { fromEmail: string; subject: string; ruleIds: string[] };
export type SharedMail = {
  /** The rule that handled the emails. */
  ruleId: string;
  otherId: string;
  /** Emails both rules matched. */
  together: number;
  /** Emails the first handled where the other's sender and subject conditions fit too, but it was not used. */
  missed: number;
};

/** Sender and subject conditions are all that can be re-checked without opening the email. False means "no" or "cannot tell". */
function fitsBySenderAndSubject(facts: Facts, patterns: SenderPattern[], email: HandledEmail): boolean {
  // Where the email stood in its conversation cannot be told from what is stored here.
  if ((facts.rule.threadScope ?? "every") !== "every") return false;
  const message = { from: { email: email.fromEmail }, subject: email.subject } as Message;
  if (facts.notFrom.some((except) => senderMatches(except, email.fromEmail)) || facts.notSubject.some((except) => textMatches(except, email.subject))) return false;
  if (patterns.some((pattern) => pattern.ruleId === facts.rule.id && !pattern.exclude && patternMatches(pattern, message))) return true;
  return facts.sure.some((shape) => {
    const fields = FIELDS.filter((field) => shape[field]);
    if (fields.length === 0 || fields.some((field) => field !== "from" && field !== "subject")) return false;
    return (!shape.from || senderMatches(shape.from.join(","), email.fromEmail)) && (!shape.subject || textMatches(shape.subject.join(","), email.subject));
  });
}

/** Which rules met on the same real emails. Uses the rules as they are now, against mail handled earlier. */
export function sharedMail(emails: HandledEmail[], rules: Rule[], patterns: SenderPattern[] = []): SharedMail[] {
  const facts = rules.filter((rule) => rule.enabled).map((rule) => factsOf(rule, patterns));
  const known = new Set(rules.map((rule) => rule.id));
  const pairs = new Map<string, SharedMail>();
  const pair = (ruleId: string, otherId: string) => {
    const key = `${ruleId} ${otherId}`;
    const entry = pairs.get(key) ?? { ruleId, otherId, together: 0, missed: 0 };
    pairs.set(key, entry);
    return entry;
  };
  for (const email of emails) {
    const matched = email.ruleIds.filter((id) => known.has(id));
    const first = matched[0];
    if (!first) continue;
    for (const [index, id] of matched.entries()) for (const other of matched.slice(index + 1)) pair(id, other).together++;
    for (const entry of facts) if (!matched.includes(entry.rule.id) && fitsBySenderAndSubject(entry, patterns, email)) pair(first, entry.rule.id).missed++;
  }
  return [...pairs.values()].sort((a, b) => b.together + b.missed - (a.together + a.missed));
}
