import { LinkButton, Row } from "@/components/ui";
import { PERIODS } from "./server";

/** How many days a screen covers, as links, so the choice lives in the address. */
export function PeriodLinks({ path, days }: { path: string; days: number }) {
  return (
    <nav aria-label="Period">
      <Row gap={2}>{PERIODS.map((value) => <LinkButton key={value} size="sm" variant={value === days ? "secondary" : "ghost"} aria-current={value === days ? "true" : undefined} href={`${path}?days=${value}`}>{value} days</LinkButton>)}</Row>
    </nav>
  );
}
