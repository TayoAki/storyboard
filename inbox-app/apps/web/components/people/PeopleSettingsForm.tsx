"use client";

import type { PeopleSettings } from "@app/db";
import { useState } from "react";
import { Button, Card, Field, FormActions, RadioGroup, Stack, TagInput } from "@/components/ui";
import { useSave } from "./useSave";

export function PeopleSettingsForm({ settings }: { settings: PeopleSettings }) {
  const { save, busy, problem } = useSave();
  const [addFrom, setAddFrom] = useState<string>(settings.addFrom);
  const [domains, setDomains] = useState(settings.ignoredDomains);
  return (
    <Card title="Who is added">
      <form onSubmit={(event) => { event.preventDefault(); void save("/api/people/settings", { method: "PUT", body: { addFrom, ignoredDomains: domains }, done: "Saved" }); }}>
        <Stack gap={5}>
          <RadioGroup label="Add people from new mail" name="addFrom" value={addFrom} onChange={setAddFrom} hint="Newsletters, no-reply addresses and automatic replies are never added."
            options={[{ value: "everyone", label: "Everybody who writes to me, and everybody I write to" }, { value: "two_way", label: "Only people I have written to", hint: "Keeps strangers out until you answer them." }, { value: "off", label: "Nobody. I add people myself", hint: "Leads from your lead rules are still added." }]} />
          <Field label="Domains that are no company" optional error={problem?.message} hint="People there are added without a company. Public mail services such as Gmail are always left out."><TagInput value={domains} onChange={setDomains} max={500} placeholder="example.org" /></Field>
          <FormActions><Button type="submit" variant="primary" loading={busy}>Save</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}
