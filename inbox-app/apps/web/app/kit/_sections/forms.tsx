"use client";

import { useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, NumberInput, RadioGroup, SearchInput, Select, Stack, Switch, TagInput, Textarea } from "@/components/ui";

export function FormsDemo() {
  const [senders, setSenders] = useState(["notifications@typeform.com", "@acme.com"]);
  const [query, setQuery] = useState("");
  const [cap, setCap] = useState(20);
  const [trust, setTrust] = useState("auto_reversible");
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const nameError = submitted && !name.trim() ? "Give the rule a name." : undefined;
  return (
    <Grid min={300}>
      <Card title="Field with Input, Textarea, Select" description="Field wires the label, hint and error to the control.">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setSubmitted(true);
          }}
        >
          <Stack gap={4}>
            <Field label="Rule name" required error={nameError}>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Receipts" />
            </Field>
            <Field label="Forward to" optional hint="A fixed address you choose.">
              <Input type="email" placeholder="books@yourcompany.com" />
            </Field>
            <Field label="Instructions" hint="Plain English. The AI decides.">
              <Textarea placeholder="Newsletters I did not ask for" />
            </Field>
            <Field label="Status">
              <Select placeholder="Any status" options={[{ value: "applied", label: "Done" }, { value: "awaiting", label: "Needs approval" }, { value: "failed", label: "Failed" }]} />
            </Field>
            <Field label="Disabled">
              <Input disabled defaultValue="Cannot be changed" />
            </Field>
            <FormActions error={nameError && "Fix the field above."}>
              <Button type="submit" variant="primary">Save rule</Button>
              <Button onClick={() => { setSubmitted(false); setName(""); }}>Reset</Button>
            </FormActions>
          </Stack>
        </form>
      </Card>
      <Card title="TagInput, SearchInput, NumberInput">
        <Stack gap={4}>
          <Field label="Trusted senders" hint="Enter or comma adds. Backspace removes the last. Paste a comma-separated list.">
            <TagInput value={senders} onChange={setSenders} placeholder="name@example.com" validate={(entry) => (entry.includes("@") ? null : "Enter an address or an @domain.")} />
          </Field>
          <Field label="Search senders">
            <SearchInput value={query} onChange={setQuery} placeholder="Search by name or address" />
          </Field>
          <p className="ui-muted">Searching for: {query || "nothing"}</p>
          <Field label="Daily cap" hint={`Currently ${cap}. Between 1 and 200.`}>
            <NumberInput value={cap} min={1} max={200} onChange={(event) => setCap(Number(event.target.value))} />
          </Field>
        </Stack>
      </Card>
      <Card title="Checkbox, RadioGroup, Switch">
        <Stack gap={4}>
          <Stack gap={2} role="group" aria-label="Actions">
            <Checkbox label="Archive" defaultChecked />
            <Checkbox label="Mark read" hint="Leaves the email in the inbox." />
            <Checkbox label="Unavailable" disabled />
          </Stack>
          <RadioGroup
            label="How much to trust this rule"
            name="kit-trust"
            value={trust}
            onChange={setTrust}
            options={[
              { value: "suggest", label: "Suggest only", hint: "Ask me before every action." },
              { value: "auto_reversible", label: "Run reversible actions", hint: "Ask before sending anything." },
              { value: "auto_all", label: "Also send automatically" },
            ]}
          />
          <RadioGroup label="Digest" name="kit-digest" inline defaultValue="daily" options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "off", label: "Off" }]} />
          <Switch label="Send me a daily digest" hint="At 8:00 in your time zone." defaultChecked />
          <Switch label="Disabled switch" disabled />
        </Stack>
      </Card>
    </Grid>
  );
}
