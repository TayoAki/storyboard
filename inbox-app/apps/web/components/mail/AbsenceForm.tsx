"use client";

import { VACATION_LIMITS, type VacationAudience } from "@app/core";
import { useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, FormActions, Grid, Input, LinkButton, NumberInput, RadioGroup, Stack, Textarea } from "@/components/ui";
import { useSave } from "./useSave";

type Values = { name: string; firstDay: string; lastDay: string; body: string; audience: VacationAudience; dailyCap: string };

/** Plan an absence. `running`: it is on, so its start stays as it was. */
export function AbsenceForm({ id, start, timezone, running }: { id?: string; start: Values; timezone: string; running?: boolean }) {
  const [values, setValues] = useState(start);
  const { save, busy, problem } = useSave();
  const set = (patch: Partial<Values>) => setValues({ ...values, ...patch });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { ...values, firstDay: values.firstDay || null, lastDay: values.lastDay || null, dailyCap: Number(values.dailyCap) };
    await save(id ? `/api/mail/absences/${encodeURIComponent(id)}` : "/api/mail/absences", { method: id ? "PUT" : "POST", body }, { done: id ? "Saved" : values.firstDay ? "Your vacation reply is planned" : "Your vacation reply is on", go: id ? undefined : "/mail/vacation" });
  };
  return (
    <Card title={id ? "Change it" : undefined}>
      <form onSubmit={(event) => void submit(event)}>
        <Stack gap={4}>
          <Field label="Name" hint="Only you see this."><Input value={values.name} maxLength={VACATION_LIMITS.name} placeholder="Away" onChange={(event) => set({ name: event.target.value })} /></Field>
          <Grid min={220} gap={4}>
            <Field label="First day" hint={running ? "It has begun already." : "Empty: from now."}><Input type="date" value={values.firstDay} disabled={running} onChange={(event) => set({ firstDay: event.target.value })} /></Field>
            <Field label="Last day" hint="Empty: until you turn it off."><Input type="date" value={values.lastDay} onChange={(event) => set({ lastDay: event.target.value })} /></Field>
          </Grid>
          <p className="ui-muted" style={{ margin: 0 }}>Days begin and end at midnight, {timezone.replace(/_/g, " ")} time.</p>
          <Field label="Reply" required hint="Say when you are back and whom to ask meanwhile. It is sent exactly as written."><Textarea rows={7} required maxLength={VACATION_LIMITS.body} value={values.body} onChange={(event) => set({ body: event.target.value })} /></Field>
          <RadioGroup label="Who gets it" name="audience" value={values.audience} onChange={(audience) => set({ audience: audience as VacationAudience })} options={[
            { value: "known", label: "People I have written to before, and their companies", hint: "Strangers do not learn that you are away." },
            { value: "everyone", label: "Everyone who writes to me" },
          ]} />
          <Field label="At most this many replies a day" hint="A brake in case something goes wrong."><NumberInput min={VACATION_LIMITS.capMin} max={VACATION_LIMITS.capMax} value={values.dailyCap} onChange={(event) => set({ dailyCap: event.target.value })} /></Field>
          <Alert tone="info">Each person gets the reply once, however often they write. It never goes to mailing lists, newsletters, robots, “no-reply” addresses, blocked senders, or emails that could not be proven to come from their sender.</Alert>
          <FormActions error={problem}>
            <Button type="submit" variant="primary" loading={busy}>{id ? "Save" : values.firstDay ? "Plan it" : "Turn it on now"}</Button>
            <LinkButton href="/mail/vacation">{id ? "Back" : "Cancel"}</LinkButton>
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
