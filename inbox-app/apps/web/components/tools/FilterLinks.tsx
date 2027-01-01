import { LinkButton, Row } from "@/components/ui";

/** One choice from a few, kept in the address so a filtered list can be linked to. */
export function FilterLinks({ label, base, name, value, options, all = "All", keep = {} }: { /** What no choice is called. */ all?: string; label: string; base: string; name: string; value: string | undefined; options: { value: string; label: string }[]; keep?: Record<string, string | undefined> }) {
  const href = (next: string) => {
    const query = new URLSearchParams(Object.entries({ ...keep, [name]: next }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    return query.size ? `${base}?${query}` : base;
  };
  return (
    <nav aria-label={label}>
      <Row gap={1}>
        {[{ value: "", label: all }, ...options].map((option) => (
          <LinkButton key={option.value} size="sm" href={href(option.value)} variant={(value ?? "") === option.value ? "secondary" : "ghost"} aria-current={(value ?? "") === option.value ? "true" : undefined}>{option.label}</LinkButton>
        ))}
      </Row>
    </nav>
  );
}

export const pageOf = (value: string | string[] | undefined) => Math.min(1000, Math.max(1, Math.trunc(Number(value)) || 1));
export const oneOf = <T extends string>(value: string | string[] | undefined, allowed: readonly T[]): T | undefined => allowed.find((entry) => entry === value);
export const text = (value: string | string[] | undefined) => (typeof value === "string" && value.length <= 100 ? value : undefined);
/** The address of another page of the same filtered list. */
export const pageHref = (base: string, keep: Record<string, string | undefined>) => (page: number) => `${base}?${new URLSearchParams([...Object.entries(keep).filter((entry): entry is [string, string] => Boolean(entry[1])), ["page", String(page)]])}`;
