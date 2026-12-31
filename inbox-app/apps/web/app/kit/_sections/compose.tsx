"use client";

import { useState } from "react";
import { Button, Card, Combobox, ComposeField, DateRangePicker, DateTimePicker, Field, Grid, MultiSelect, RecipientInput, Row, Stack, formatRange, formatRecipient, type DateRange, type Recipient } from "@/components/ui";

const RULES = ["Receipts", "Website leads", "Newsletters", "Invoices to pay", "Calendar invitations", "Customer questions", "Job applications", "Security alerts", "Shipping updates", "Travel bookings"].map((label) => ({ value: label.toLowerCase().replace(/\s+/g, "-"), label }));
const LABELS = ["Receipts", "Leads", "Newsletters", "To pay", "Waiting", "Personal", "Team", "Travel", "Legal", "Hiring", "Follow up", "Done"].map((label) => ({ value: label.toLowerCase().replace(/\s+/g, "-"), label }));
const PEOPLE = [
  { value: "ana@client.test", label: "Ana Lima", hint: "ana@client.test" },
  { value: "tom@partner.test", label: "Tom Becker", hint: "tom@partner.test" },
  { value: "books@mycompany.test", label: "Bookkeeping", hint: "books@mycompany.test" },
];

export function ComposeDemo() {
  const [to, setTo] = useState<Recipient[]>([{ email: "ana@client.test", name: "Ana Lima" }]);
  const [body, setBody] = useState("Hi Ana,\n\nThanks for your message.");
  const [sent, setSent] = useState<string | null>(null);
  const [rule, setRule] = useState("receipts");
  const [person, setPerson] = useState("");
  const [labels, setLabels] = useState<string[]>(["receipts", "to-pay"]);
  const [range, setRange] = useState<DateRange | null>(null);
  const [when, setWhen] = useState("");
  return (
    <Grid min={320}>
      <Card title="RecipientInput and ComposeField" description="Paste “Tom Becker <tom@partner.test>; books@mycompany.test, not-an-address” into To. Ctrl+Enter in the message sends.">
        <Stack gap={4}>
          <Field label="To" hint="Enter, comma or space adds. Left arrow moves onto the chips; Delete removes one; Enter edits it.">
            <RecipientInput value={to} onChange={setTo} placeholder="name@example.com" max={20} />
          </Field>
          <Field label="Message">
            <ComposeField value={body} onChange={setBody} minRows={4} maxRows={12} maxLength={400} onSubmit={() => setSent(`Would send to ${to.map(formatRecipient).join(", ") || "nobody"}`)} toolbar={<Button size="sm" variant="ghost" icon="edit" onClick={() => setBody(`${body}\n\nBest,\nMe`)}>Add sign-off</Button>} />
          </Field>
          <p className="ui-muted" data-testid="compose-state">{sent ?? `${to.length} recipient${to.length === 1 ? "" : "s"}: ${to.map((entry) => entry.email).join(", ")}`}</p>
        </Stack>
      </Card>
      <Card title="Combobox and MultiSelect" description="Type to filter. Arrows move, Enter picks, Escape closes.">
        <Stack gap={4}>
          <Field label="Rule" hint={`Chosen: ${rule || "none"}`}>
            <Combobox options={RULES} value={rule} onChange={setRule} placeholder="Find a rule" />
          </Field>
          <Field label="Forward to" hint={`A contact, or any address (allowCustom). Value: ${person || "none"}`}>
            <Combobox options={PEOPLE} value={person} onChange={setPerson} allowCustom placeholder="Name or address" />
          </Field>
          <Field label="Labels" hint={`Chosen: ${labels.join(", ") || "none"}`}>
            <MultiSelect label="Labels" options={LABELS} value={labels} onChange={setLabels} placeholder="No labels" />
          </Field>
        </Stack>
      </Card>
      <Card title="DateRangePicker and DateTimePicker" description="A period with shortcuts, and one date-time. Both use the device's own date boxes.">
        <Stack gap={4}>
          <Row>
            <DateRangePicker value={range} onChange={setRange} placeholder="Any time" maxDays={366} />
          </Row>
          <p className="ui-muted" data-testid="range-state">Period: {range ? `${formatRange(range)} (${range.from} to ${range.to})` : "any time"}</p>
          <Field label="Snooze until" hint={when ? `Value: ${when}` : "Empty until both parts are set."}>
            <DateTimePicker value={when} onChange={setWhen} min="2026-01-01T00:00" />
          </Field>
        </Stack>
      </Card>
    </Grid>
  );
}
