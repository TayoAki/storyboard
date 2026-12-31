"use client";

import { useState } from "react";
import { buildDigest, describeWeekdays, DIGEST_SECTION_LABEL, DIGEST_SECTIONS, type DigestData, type DigestSectionId } from "@app/core";
import { Checkbox, SegmentedControl, Stack } from "@/components/ui";
import { Demo } from "./Demo";
import { NOW } from "./samples";

const DATA: DigestData = {
  processed: 41, noMatch: 17,
  items: [{ ruleName: "Reading", from: "Field Notes Weekly", subject: "Six ways to use a small window" }, { ruleName: "Reading", from: "Garden Guild", subject: "This week’s talks" }],
  handled: [
    { ruleName: "Receipts", emails: 14, actions: [{ type: "label", count: 14 }, { type: "archive", count: 14 }], examples: [{ from: "Papertrail Supplies", subject: "Your receipt for order 4821" }] },
    { ruleName: "Deliveries", emails: 7, actions: [{ type: "label", count: 7 }], examples: [{ from: "Parcelpost", subject: "Your parcel arrives today" }] },
  ],
  waiting: [{ from: "Sam Okoro", subject: "Are you open on Saturday?", ruleName: "Opening hours", action: "reply", to: "sam@ferngate.example" }],
  failed: [], deadJobs: 0, leads: [{ to: "ines@harbourline.example", ruleName: "Website leads" }],
};
const DAYS = { daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], monday: [1] };

/** A digest built by the app's own writer from invented counts. */
export function DigestDemo() {
  const [sections, setSections] = useState<DigestSectionId[]>(["items", "handled", "waiting"]);
  const [when, setWhen] = useState<keyof typeof DAYS>("weekdays");
  const digest = buildDigest(DATA, { title: "Morning digest", day: "2027-03-10", periodStart: new Date(NOW.getTime() - 86_400_000), periodEnd: NOW, timezone: "UTC", sections });
  return (
    <Demo label="A digest you can shape" note="Choose what goes in. The email is written by the app’s own code, without AI, from invented counts.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <Stack gap={2}>
            {DIGEST_SECTIONS.map((id) => <Checkbox key={id} label={DIGEST_SECTION_LABEL[id]} checked={sections.includes(id)} onChange={(event) => setSections(event.target.checked ? [...sections, id] : sections.filter((entry) => entry !== id))} />)}
          </Stack>
          <SegmentedControl<keyof typeof DAYS> label="Days" value={when} onChange={setWhen} options={[{ value: "daily", label: "Every day" }, { value: "weekdays", label: "Weekdays" }, { value: "monday", label: "Mondays" }]} />
          <p className="ui-muted">{describeWeekdays(DAYS[when])}, at the time you pick, and only to your own address.</p>
        </Stack>
        <div aria-live="polite">
          <p className="site-subject">{digest.subject}</p>
          <p className="site-paper" style={{ marginTop: "var(--s-2)" }}>{sections.length ? digest.text : "Choose at least one section."}</p>
        </div>
      </div>
    </Demo>
  );
}
