"use client";

import { useState, type CSSProperties } from "react";
import { BarChart } from "@/components/ui";
import { count } from "./format";
import type { Grouping, MailBin } from "./mail";

const SERIES = [
  { key: "received", label: "Received", color: "var(--series-4)" },
  { key: "sent", label: "Sent", color: "var(--series-2)" },
  { key: "read", label: "Read", color: "var(--series-1)" },
  { key: "archived", label: "Archived", color: "var(--series-3)" },
] as const;

/** Four totals over one chart. Press a total to draw it. */
export function MailChart({ bins, by }: { bins: MailBin[]; by: Grouping }) {
  const [shown, setShown] = useState<(typeof SERIES)[number]["key"]>("received");
  const series = SERIES.find((item) => item.key === shown)!;
  return (
    <section className="mail-chart" aria-label="Your mail">
      <div>
        {SERIES.map((item) => (
          <button key={item.key} type="button" aria-pressed={item.key === shown} onClick={() => setShown(item.key)}>
            <span><i style={{ background: item.color }} aria-hidden="true" /> {item.label}</span>
            <strong>{count(bins.reduce((sum, bin) => sum + bin[item.key], 0))}</strong>
          </button>
        ))}
      </div>
      <div className="mail-chart-plot" style={{ "--bar": series.color } as CSSProperties}>
        <BarChart label={`${series.label} per ${by}`} height={260} data={bins.map((bin) => ({ label: bin.label, value: bin[shown] }))} />
      </div>
    </section>
  );
}
