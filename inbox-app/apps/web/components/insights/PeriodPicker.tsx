"use client";

import { usePathname, useRouter } from "next/navigation";
import { Button, ButtonGroup } from "@/components/ui";

const PERIODS = [7, 30, 90] as const;

/** Chooses how many days a screen covers. The choice lives in the address (`?days=`), so it can be shared. */
export function PeriodPicker({ value }: { value: number }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <ButtonGroup label="Period">
      {PERIODS.map((days) => (
        <Button key={days} size="sm" aria-pressed={value === days} onClick={() => router.push(`${path}?days=${days}`)}>
          {days} days
        </Button>
      ))}
    </ButtonGroup>
  );
}
