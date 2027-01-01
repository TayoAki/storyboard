import { cleanFileName, extensionOf, fileKind, type FileKind } from "./attachments";

/** How the files of a project are sorted and named: one short list of kinds, one pattern for every name. Pure. */

export const DOCUMENT_KINDS = ["invoice", "receipt", "quote", "contract", "order", "drawing", "report", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_TITLES: Record<DocumentKind, string> = {
  invoice: "Invoices", receipt: "Receipts", quote: "Quotes", contract: "Contracts", order: "Orders", drawing: "Drawings and plans", report: "Reports", other: "Other files",
};
// The first that fits wins, so "invoice for order 12" is an invoice.
const WORDS: [DocumentKind, RegExp][] = [
  ["invoice", /\b(invoices?|inv|facturen?|factuur|rechnung(en)?|facture)\b/],
  ["receipt", /\b(receipts?|proof of payment|bon)\b/],
  ["quote", /\b(quotes?|quotations?|estimates?|proposals?|offerte|angebot|devis)\b/],
  ["contract", /\b(contracts?|agreements?|lease|nda|vertrag|contrat)\b/],
  ["order", /\b(orders?|purchase order|bestelling|bestellung)\b/],
  ["drawing", /\b(drawings?|floor ?plans?|blueprints?|sketch(es)?|mock ?ups?)\b/],
  ["report", /\b(reports?|minutes|summary)\b/],
];
const plain = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const stemOf = (name: string) => (extensionOf(name) ? name.slice(0, name.lastIndexOf(".")) : name);
const sortByWords = (text: string) => WORDS.find(([, words]) => words.test(plain(text)))?.[0] ?? null;
/** Names a scanner or a phone gives: they say nothing. */
const meaningless = (stem: string) => !/\p{L}{3}/u.test(stem) || /^(scan|img|image|photo|document|doc|file|attachment|untitled|dsc|screenshot)?[\s\d]*$/.test(plain(stem));

/** What kind of document a file is. Its name decides; the subject of its email only when the name says nothing. */
export function documentKind(name: string, subject = ""): DocumentKind {
  return sortByWords(stemOf(name)) ?? (meaningless(stemOf(name)) ? sortByWords(subject) : null) ?? "other";
}

export const FILE_NAMINGS = ["month", "day", "name", "original"] as const;
export type FileNaming = (typeof FILE_NAMINGS)[number];

const LOOSE: Partial<Record<FileKind, string>> = { image: "picture", spreadsheet: "sheet", presentation: "slides" };
/**
 * One name for every file of a project, such as "2027-01 Harbour Street invoice.pdf".
 * `day` is the date it arrived, as YYYY-MM-DD. A file whose kind is not known keeps its own words.
 */
export function tidyFileName(naming: FileNaming, file: { name: string; type: string; subject?: string; day: string; project: string }): string {
  const original = cleanFileName(file.name);
  if (naming === "original") return original;
  const stem = stemOf(original);
  const kind = documentKind(original, file.subject);
  const own = stem.replace(/[_\s]+/g, " ").trim();
  const what = kind !== "other" ? kind : meaningless(stem) ? (LOOSE[fileKind(file)] ?? "document") : own;
  // The project's name is not said twice.
  const project = what.toLowerCase().includes(file.project.toLowerCase()) ? "" : file.project;
  const month = file.day.slice(0, 7);
  const parts = naming === "name" ? [project, what, month] : [naming === "day" ? file.day : month, project, what];
  const extension = extensionOf(original);
  return cleanFileName(`${parts.filter(Boolean).join(" ")}${extension ? `.${extension}` : ""}`);
}

/** The same name twice gets a number, in the order given. */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const extension = extensionOf(name);
    const stem = stemOf(name);
    let next = name;
    for (let n = 2; used.has(next.toLowerCase()); n++) next = `${stem} (${n})${extension ? `.${extension}` : ""}`;
    used.add(next.toLowerCase());
    return next;
  });
}
