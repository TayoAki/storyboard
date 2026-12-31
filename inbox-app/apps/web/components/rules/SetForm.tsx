"use client";

import { cleanSchedule, describeSchedule, scheduleProblem, type RuleSetSchedule } from "@app/core";
import type { ManagedRule } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ManagedBadge } from "./ManagedNotice";
import { Alert, Button, Card, Checkbox, Field, FormActions, Grid, Input, LinkButton, RadioGroup, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";

export type SetRule = { id: string; name: string; enabled: boolean; /** Another set it is in now. */ otherSet: string | null; /** Kept by the app: switched on its own screen, never by a set. */ managed: ManagedRule | null };
export type EditedSet = { id: string; name: string; enabled: boolean; schedule: RuleSetSchedule | null; ruleIds: string[] };

/** Monday first, by the day numbers the schedule stores (0 = Sunday). */
const DAYS = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]] as const;
const EVERY_DAY: number[] = DAYS.map(([day]) => day);

/** Create a rule set, or edit one when `set` is given. */
export function SetForm({ set, rules, timezone }: { set?: EditedSet; rules: SetRule[]; timezone: string }) {
  const api = useApi();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(set?.name ?? "");
  const [enabled, setEnabled] = useState(set?.enabled ?? true);
  const [timed, setTimed] = useState(Boolean(set?.schedule));
  const [schedule, setSchedule] = useState<RuleSetSchedule>(set?.schedule ?? {});
  const [chosen, setChosen] = useState<string[]>(set?.ruleIds ?? []);
  const [tried, setTried] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const change = (patch: Partial<RuleSetSchedule>) =>
    setSchedule((current) => Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, value]) => value !== undefined && value !== "")) as RuleSetSchedule);
  const weekdays = schedule.weekdays ?? EVERY_DAY;
  const cleaned = timed ? cleanSchedule(schedule) : null;
  const problem = timed ? (scheduleProblem(schedule) ?? (cleaned ? null : "Choose dates, days or hours, or let the set work whenever it is on.")) : null;
  const leaving = set ? set.ruleIds.filter((id) => !chosen.includes(id)) : [];

  async function save() {
    setTried(true);
    setNameError(null);
    if (!name.trim()) return setNameError("Give the set a name.");
    if (problem) return;
    const body = { name: name.trim(), enabled, schedule: cleaned, ruleIds: chosen };
    const result = await api.run<{ id: string }>(set ? `/api/rules/sets/${set.id}` : "/api/rules/sets", { method: set ? "PUT" : "POST", body });
    if (!result.ok) {
      if (/with that name/i.test(result.error)) setNameError(result.error);
      return;
    }
    toast.success(set ? "Changes saved" : "Rule set created", body.name);
    if (!set) router.push(`/rules/sets/${result.data.id}`);
  }

  async function remove() {
    if (!set) return;
    const ok = await confirm({
      title: `Delete the set “${set.name}”?`,
      message: "Its rules are not deleted. From then on each works whenever its own switch is on, even at times this set kept it off.",
      confirmLabel: "Delete set",
      danger: true,
    });
    if (!ok) return;
    const result = await api.run(`/api/rules/sets/${set.id}`, { method: "DELETE", refresh: false });
    if (!result.ok) return;
    toast.success("Rule set deleted", set.name);
    router.push("/rules/sets");
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Stack gap={4}>
        <Card>
          <Stack gap={4}>
            <Field label="Name" required error={nameError}><Input value={name} maxLength={60} placeholder="Holiday" onChange={(event) => setName(event.target.value)} /></Field>
            <Checkbox label="This set is on" hint="While a set is off, none of its rules match any email, whatever their own switch says." checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          </Stack>
        </Card>

        <Card title="When it works" description={<>Times are in your time zone, {timezone}. <Link href="/settings">Change it in Settings</Link></>}>
          <Stack gap={4}>
            <RadioGroup
              label="Works"
              name="timed"
              value={timed ? "schedule" : "always"}
              onChange={(value) => setTimed(value === "schedule")}
              options={[{ value: "always", label: "Whenever the set is on" }, { value: "schedule", label: "Only at certain times", hint: "By dates, days of the week, hours, or all of these together." }]}
            />
            {timed && (
              <>
                <Grid min={200}>
                  <Field label="First day" optional><Input type="date" value={schedule.from ?? ""} onChange={(event) => change({ from: event.target.value })} /></Field>
                  <Field label="Last day" optional hint="Included."><Input type="date" value={schedule.to ?? ""} onChange={(event) => change({ to: event.target.value })} /></Field>
                </Grid>
                <Stack gap={1} role="group" aria-label="Days of the week">
                  <strong>Days of the week</strong>
                  <Row gap={4}>
                    {DAYS.map(([day, label]) => (
                      <Checkbox key={day} label={label} checked={weekdays.includes(day)} onChange={(event) => change({ weekdays: EVERY_DAY.filter((other) => (other === day ? event.target.checked : weekdays.includes(other))) })} />
                    ))}
                  </Row>
                </Stack>
                <Grid min={200}>
                  <Field label="From" optional hint="Leave both empty for the whole day."><Input type="time" value={schedule.start ?? ""} onChange={(event) => change({ start: event.target.value })} /></Field>
                  <Field label="Until" optional hint="Earlier than the start means the next morning."><Input type="time" value={schedule.end ?? ""} onChange={(event) => change({ end: event.target.value })} /></Field>
                </Grid>
                {problem ? tried && <Alert tone="bad">{problem}</Alert> : <Alert tone="info" title="It will work">{describeSchedule(cleaned)}</Alert>}
              </>
            )}
          </Stack>
        </Card>

        <Card title="Rules in this set" description="A rule can be in one set at a time. Its own switch still counts: a rule that is off stays off.">
          <Stack gap={2}>
            {rules.length === 0 && <span className="ui-muted">You have no rules yet. You can add them later.</span>}
            {rules.filter((rule) => !rule.managed).map((rule) => (
              <Checkbox
                key={rule.id}
                label={rule.name}
                hint={[!rule.enabled && "Off", rule.otherSet && `Now in “${rule.otherSet}”. Choosing it here moves it.`].filter(Boolean).join(" · ") || undefined}
                checked={chosen.includes(rule.id)}
                onChange={(event) => setChosen((current) => (event.target.checked ? [...current, rule.id] : current.filter((id) => id !== rule.id)))}
              />
            ))}
            {rules.filter((rule) => rule.managed).map((rule) => (
              <Row key={rule.id} gap={2}>
                <span className="ui-muted">{rule.name}</span>
                <ManagedBadge />
                <span className="ui-muted">Switched on its own screen: <Link href={rule.managed!.href}>{rule.managed!.screen}</Link></span>
              </Row>
            ))}
            {leaving.length > 0 && <Alert tone="warn">A rule you take out works on its own again, at once, if its switch is on.</Alert>}
          </Stack>
        </Card>

        <FormActions error={nameError ? undefined : api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{set ? "Save changes" : "Create set"}</Button>
          <LinkButton href="/rules/sets">{set ? "Back to sets" : "Cancel"}</LinkButton>
          {set && <Button variant="danger" icon="trash" disabled={api.busy} onClick={remove}>Delete set</Button>}
        </FormActions>
      </Stack>
    </form>
  );
}
