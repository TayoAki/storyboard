/** Pure rules about sender categories: names, who may overwrite whom, and keeping rule conditions in step. */

export type CategorySource = "user" | "rule" | "ai";

export const CATEGORY_COLORS = ["grey", "green", "purple", "orange", "blue", "red", "amber"] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

export const CATEGORY_LIMITS = { name: 40, description: 200, perAccount: 60 } as const;

/** The list a mailbox starts with. The user can change all of it. */
export const STARTING_CATEGORIES: { name: string; description: string; color: CategoryColor }[] = [
  { name: "Customers", description: "People and companies who buy from me, or are asking to", color: "green" },
  { name: "Suppliers", description: "Companies and freelancers I buy from or pay", color: "purple" },
  { name: "Team", description: "People I work with every day", color: "blue" },
  { name: "Personal", description: "Friends, family and private matters", color: "orange" },
  { name: "Money", description: "Banks, accountants, tax offices, insurance and payroll", color: "amber" },
  { name: "Receipts", description: "Automatic order confirmations, invoices and delivery updates", color: "grey" },
  { name: "Newsletters", description: "Regular mailings, news and product updates", color: "grey" },
  { name: "Apps", description: "Automatic messages from the software and services I use: alerts, sign-ins, reminders", color: "blue" },
  { name: "Marketing", description: "Promotions, offers and sales mail from companies", color: "red" },
];

/** Tidy a name the user typed, or say in plain words what is wrong with it. */
export function checkCategoryName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Give the category a name." };
  if (name.length > CATEGORY_LIMITS.name) return { ok: false, error: `Keep the name under ${CATEGORY_LIMITS.name} characters.` };
  // A rule's category condition is a list separated by these two characters.
  if (/[,|]/.test(name)) return { ok: false, error: "A name cannot contain a comma or a | sign." };
  return { ok: true, name };
}

export const sameCategory = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const RANK: Record<CategorySource, number> = { user: 3, rule: 2, ai: 1 };

/** User beats rule beats AI. Something of equal standing may update itself. */
export const mayReplace = (current: CategorySource | null | undefined, next: CategorySource): boolean => !current || RANK[next] >= RANK[current];

const split = (list: string) => list.split(/[,|]/).map((part) => part.trim()).filter(Boolean);

/** True when a condition's list of categories names this one. */
export const listsCategory = (list: string | null | undefined, name: string) => split(list ?? "").some((part) => sameCategory(part, name));

/** The condition's list with one category replaced by another, each name once. */
export function replaceCategory(list: string, from: string, to: string): string {
  const out: string[] = [];
  for (const part of split(list)) {
    const next = sameCategory(part, from) ? to : part;
    if (!out.some((seen) => sameCategory(seen, next))) out.push(next);
  }
  return out.join(", ");
}
