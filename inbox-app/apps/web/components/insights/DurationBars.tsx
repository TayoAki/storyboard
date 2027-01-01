"use client";

import { BarChart } from "@/components/ui";

/** Short enough for the side of a chart: "45 min", "1.5 h", "2 d". */
export function axis(seconds: number): string {
  const [size, unit] = seconds < 3600 ? [60, "min"] : seconds < 172_800 ? [3600, "h"] : [86_400, "d"];
  return seconds === 0 ? "0" : `${Number((seconds / (size as number)).toFixed(unit === "min" ? 0 : 1))} ${unit}`;
}

/** Columns whose values are seconds. */
export const DurationBars = ({ label, data }: { label: string; data: { label: string; value: number }[] }) => <BarChart label={label} data={data} format={axis} />;
