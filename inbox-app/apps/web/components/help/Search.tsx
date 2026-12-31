import { Button, Input } from "@/components/ui";

/** A plain form, so it works before (or without) any script. */
export function HelpSearch({ query = "", autoFocus }: { query?: string; autoFocus?: boolean }) {
  return (
    <form action="/help/search" method="get" role="search" className="site-search">
      <Input type="search" name="q" defaultValue={query} aria-label="Search the help centre" placeholder="Why was this archived?" autoFocus={autoFocus} maxLength={200} />
      <Button type="submit" variant="primary" icon="search">Search</Button>
    </form>
  );
}
