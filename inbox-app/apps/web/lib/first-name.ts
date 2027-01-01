/** What to call a person in a greeting: the first word of the name they gave, or nothing. An address is not a name. */
export function firstName(user: { name?: string | null } | null | undefined): string | null {
  const word = user?.name?.trim().split(/\s+/)[0] ?? "";
  return word && !word.includes("@") ? word.slice(0, 40) : null;
}
