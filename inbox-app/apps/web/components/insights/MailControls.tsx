"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, DropdownMenu, IconButton } from "@/components/ui";
import { GROUPINGS, MAIL_PERIODS, type Grouping, type MailPeriod } from "./mail";

/** Which days, in which steps. Both live in the address, so a view can be kept or shared. */
export function MailControls({ period, by }: { period: MailPeriod; by: Grouping }) {
  const router = useRouter();
  const path = usePathname();
  const [busy, start] = useTransition();
  const go = (next: { period?: MailPeriod; by?: Grouping }) => start(() => router.push(`${path}?days=${next.period ?? period}${next.period ? "" : `&by=${next.by ?? by}`}`, { scroll: false }));
  return (
    <div className="mail-controls" aria-busy={busy || undefined}>
      <DropdownMenu placement="bottom-start" label="Period" trigger={<Button icon="calendar" iconEnd="chevron-down">{MAIL_PERIODS.find((item) => item.value === period)!.label}</Button>} items={MAIL_PERIODS.map((item) => ({ label: item.label, checked: item.value === period, onSelect: () => go({ period: item.value }) }))} />
      <DropdownMenu placement="bottom-start" label="Group by" trigger={<Button icon="chart" iconEnd="chevron-down">By {by}</Button>} items={GROUPINGS.map((item) => ({ label: item.label, checked: item.value === by, onSelect: () => go({ by: item.value }) }))} />
      <IconButton icon="refresh" label="Refresh" onClick={() => start(() => router.refresh())} />
    </div>
  );
}
