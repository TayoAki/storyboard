"use client";

import type { GoalInput } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Checkbox, Field, FormActions, Grid, Input, LinkButton, NumberInput, RadioGroup, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";

const UNITS = [{ value: "1", label: "minutes" }, { value: "60", label: "hours" }, { value: "1440", label: "days" }];
/** The largest unit that gives a whole number. */
const unitOf = (minutes: number, working: boolean) => (!working && minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1);

/** Makes a goal, or changes one (then its kind is fixed). */
export function GoalForm({ goal, id }: { goal?: GoalInput; id?: string }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [kind, setKind] = useState(goal?.kind ?? "reply_within");
  const reply = goal?.kind === "reply_within" ? goal : null;
  const [name, setName] = useState(goal?.name ?? "");
  const [unit, setUnit] = useState(String(reply ? unitOf(reply.targetMinutes, reply.workingHours) : 1440));
  const [amount, setAmount] = useState(String(reply ? reply.targetMinutes / unitOf(reply.targetMinutes, reply.workingHours) : 1));
  const [share, setShare] = useState(String(reply?.targetPercent ?? 90));
  const [working, setWorking] = useState(reply?.workingHours ?? false);
  const [scope, setScope] = useState(reply?.scope ?? "everyone");
  const [who, setWho] = useState(reply?.scopeValue ?? "");
  const [size, setSize] = useState(String(goal?.kind === "inbox_below" ? goal.targetCount : 30));

  const save = async () => {
    const body: GoalInput = kind === "reply_within"
      ? { kind, name, targetMinutes: Math.round(Number(amount) * Number(unit)), targetPercent: Number(share), workingHours: working, scope, scopeValue: scope === "everyone" ? null : who }
      : { kind, name, targetCount: Number(size) };
    const result = await api.run<{ id?: string }>(id ? `/api/reports/goals/${id}` : "/api/reports/goals", { method: id ? "PUT" : "POST", body });
    if (!result.ok) return;
    toast.success("Goal saved");
    if (!id) router.push(`/reports/goals/${result.data.id}`);
  };

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack gap={4}>
        {!id && (
          <RadioGroup label="What is it about?" name="kind" value={kind} onChange={(value) => setKind(value as GoalInput["kind"])}
            options={[{ value: "reply_within", label: "How fast I answer", hint: "Such as: answer within a day, nine times out of ten." }, { value: "inbox_below", label: "How full my inbox is", hint: "Such as: 30 conversations or fewer." }]} />
        )}
        <Field label="Name" required><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder={kind === "reply_within" ? "Answer within a day" : "A small inbox"} /></Field>
        {kind === "inbox_below" ? <Field label="Conversations in the inbox, at most"><NumberInput value={size} min={0} max={5000} onChange={(event) => setSize(event.target.value)} /></Field> : (
          <>
            <Grid min={160}>
              <Field label="Answer within"><NumberInput value={amount} min={1} max={1000} onChange={(event) => setAmount(event.target.value)} /></Field>
              <Field label="Unit"><Select value={unit} options={working ? UNITS.slice(0, 2) : UNITS} onChange={(event) => setUnit(event.target.value)} /></Field>
              <Field label="Share of my answers, percent"><NumberInput value={share} min={1} max={100} onChange={(event) => setShare(event.target.value)} /></Field>
            </Grid>
            <Checkbox label="Count only my working hours" hint="They are set under Settings of the reports." checked={working} onChange={(event) => { setWorking(event.target.checked); if (event.target.checked && unit === "1440") setUnit("60"); }} />
            <Grid min={220}>
              <Field label="Answers to"><Select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} options={[{ value: "everyone", label: "Everyone" }, { value: "person", label: "One person" }, { value: "company", label: "One company" }]} /></Field>
              {scope !== "everyone" && <Field label={scope === "person" ? "Their email address" : "The company’s domain"} required><Input value={who} onChange={(event) => setWho(event.target.value)} placeholder={scope === "person" ? "name@example.com" : "example.com"} /></Field>}
            </Grid>
          </>
        )}
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{id ? "Save changes" : "Set this goal"}</Button>
          {!id && <LinkButton href="/reports/goals">Cancel</LinkButton>}
        </FormActions>
      </Stack>
    </form>
  );
}

/** Asks, deletes, and goes back to the list. */
export function DeleteButton({ url, back, title, message }: { url: string; back: string; title: string; message: string }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title, message, confirmLabel: "Delete", danger: true }))) return;
      const result = await api.run(url, { method: "DELETE", refresh: false });
      if (!result.ok) return void toast.error("Could not delete it", result.error);
      toast.success("Deleted");
      router.push(back);
      router.refresh();
    }}>Delete</Button>
  );
}
