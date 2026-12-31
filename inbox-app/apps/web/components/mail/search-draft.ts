import { readSearch, type SearchFields, type SearchView } from "@app/core";

/** A search as it stands in a form: every field present, texts as typed. */
export type SearchDraft = { view: SearchView; q: string; from: string[]; to: string[]; subject: string; label: string; after: string; before: string; minMb: string; files: boolean; unread: boolean; starred: boolean };

export const draftOf = (fields: SearchFields, view: SearchView = "all"): SearchDraft => ({
  view: fields.view ?? view, q: fields.q ?? "", from: fields.from ?? [], to: fields.to ?? [], subject: fields.subject ?? "", label: fields.label ?? "", after: fields.after ?? "", before: fields.before ?? "",
  minMb: fields.minMb ? String(fields.minMb) : "", files: !!fields.files, unread: !!fields.unread, starred: !!fields.starred,
});

export type FieldErrors = Partial<Record<keyof SearchDraft, string>>;
/** The fields the draft stands for, and what is wrong with it, by field. */
export function readDraft(draft: SearchDraft): { fields: SearchFields; errors: FieldErrors | null } {
  const { fields, problems } = readSearch(draft);
  return { fields, errors: problems.length > 0 ? Object.fromEntries(problems.map((problem) => [problem.field, problem.message])) : null };
}
