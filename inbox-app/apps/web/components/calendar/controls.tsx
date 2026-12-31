"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Checkbox, Dialog, Field, FormActions, Input, Radio, Stack, Switch, useApi, useConfirm, useDisclosure, useToast } from "@/components/ui";
import { COLOR_NAMES } from "./links";
import styles from "./calendar.module.css";

/** Small buttons and forms of the calendar area. */

export function SampleButton() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button loading={api.busy} icon="flask" onClick={async () => {
      const result = await api.run<{ events: number; bookings: number }>("/api/calendar/sample");
      if (result.ok) toast.success("Sample data added", `${result.data.events} events, ${result.data.bookings} bookings and a booking page.`);
      else toast.error("Could not add sample data", result.error);
    }}>Fill with sample data</Button>
  );
}

type Scope = "one" | "following" | "all";
/** Delete an event. For a series it asks which dates. */
export function DeleteEventButton({ id, title, occurrence, repeats, oneOfSeries }: { id: string; title: string; occurrence: string | null; repeats: boolean; oneOfSeries: boolean }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const dialog = useDisclosure();
  const [scope, setScope] = useState<Scope>(repeats && occurrence ? "one" : "all");
  const remove = async () => {
    const result = await api.run(`/api/calendar/events/${encodeURIComponent(id)}`, { method: "DELETE", body: { scope, occurrence: occurrence ?? undefined }, refresh: false });
    if (!result.ok) return toast.error("Could not delete it", result.error);
    toast.success("Deleted");
    router.push("/calendar");
    router.refresh();
  };
  return (
    <>
      <Button variant="danger" icon="trash" onClick={dialog.onOpen}>Delete</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title={`Delete “${title}”?`} size="sm" description={oneOfSeries ? "Only this date goes. The rest of the series stays." : repeats ? undefined : "This cannot be undone."}
        footer={<><Button onClick={dialog.onClose} data-autofocus>Keep it</Button><Button variant="danger" loading={api.busy} onClick={remove}>Delete</Button></>}>
        {repeats && occurrence ? (
          <Stack gap={2}>
            {([["one", "Only this date"], ["following", "This date and all after it"], ["all", "The whole series"]] as const).map(([value, label]) => <Radio key={value} name="scope" label={label} checked={scope === value} onChange={() => setScope(value)} />)}
            <span className="ui-muted">This cannot be undone.</span>
          </Stack>
        ) : null}
      </Dialog>
    </>
  );
}

export type CalendarForm = { name: string; color: number; countsBusy: boolean };
/** Name, colour and whether it counts. Used for a new calendar and for changing one. */
export function CalendarEditor({ id, initial, nameFixed, onDone }: { id?: string; initial: CalendarForm; nameFixed?: boolean; onDone?: () => void }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ id?: string }>(id ? `/api/calendar/calendars/${id}` : "/api/calendar/calendars", { method: id ? "PATCH" : "POST", body: form });
      if (!result.ok) return;
      toast.success(id ? "Calendar saved" : "Calendar added");
      onDone?.();
      if (!id && result.data.id) router.push(`/calendar/calendars/${result.data.id}`);
    }}>
      <Stack gap={4}>
        <Field label="Name" required hint={nameFixed ? "The name comes from the outside calendar." : undefined}><Input value={form.name} maxLength={80} disabled={nameFixed} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 500, padding: 0, marginBottom: "var(--s-2)" }}>Colour</legend>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2) var(--s-4)" }}>
            {COLOR_NAMES.map((name, index) => (
              <Radio key={name} name="color" checked={form.color === index + 1} onChange={() => setForm({ ...form, color: index + 1 })}
                label={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className={`${styles.dot} ${styles[`c${index + 1}`]}`} aria-hidden="true" />{name}</span>} />
            ))}
          </div>
        </fieldset>
        <Checkbox label="Its events make me busy" hint="Busy times are not offered on your booking page or in “Find a time”." checked={form.countsBusy} onChange={(event) => setForm({ ...form, countsBusy: event.target.checked })} />
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Add calendar"}</Button></FormActions>
      </Stack>
    </form>
  );
}

export function NewCalendarButton() {
  const dialog = useDisclosure();
  return (
    <>
      <Button variant="primary" icon="plus" onClick={dialog.onOpen}>New calendar</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title="New calendar"><CalendarEditor initial={{ name: "", color: 2, countsBusy: true }} onDone={dialog.onClose} /></Dialog>
    </>
  );
}

export function VisibleSwitch({ id, name, visible }: { id: string; name: string; visible: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Switch label={<>Show<span className="ui-sr-only"> {name} in the calendar</span></>} checked={visible} disabled={api.busy} onChange={async (event) => {
      const result = await api.run(`/api/calendar/calendars/${id}`, { method: "PATCH", body: { visible: event.target.checked } });
      if (!result.ok) toast.error("Could not change that", result.error);
    }} />
  );
}

export function MakeDefaultButton({ id }: { id: string }) {
  const api = useApi();
  const toast = useToast();
  return <Button loading={api.busy} icon="check" onClick={async () => { const result = await api.run(`/api/calendar/calendars/${id}`, { method: "PATCH", body: { isDefault: true } }); if (result.ok) toast.success("New events now go to this calendar"); else toast.error("Could not change that", result.error); }}>Use for new events</Button>;
}

/** A button that asks first, calls one route, and then goes somewhere or stays. */
export function ConfirmButton({ url, method = "DELETE", label, title, message, done, goTo, icon = "trash", danger = true }: { url: string; method?: "DELETE" | "POST"; label: string; title: string; message?: string; done: string; goTo?: string; icon?: "trash" | "undo" | "refresh"; danger?: boolean }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button size="sm" variant={danger ? "danger" : "secondary"} icon={icon} loading={api.busy} onClick={async () => {
      if (!(await confirm({ title, message, confirmLabel: label, danger }))) return;
      const result = await api.run(url, { method, refresh: !goTo });
      if (!result.ok) return toast.error("That did not work", result.error);
      toast.success(done);
      if (goTo) { router.push(goTo); router.refresh(); }
    }}>{label}</Button>
  );
}

export function ConnectSandbox() {
  const api = useApi();
  return (
    <Stack gap={2}>
      <div><Button variant="primary" icon="link" loading={api.busy} onClick={() => api.run("/api/calendar/connections")}>Connect the test calendar</Button></div>
      {api.error && <Alert tone="bad">{api.error}</Alert>}
    </Stack>
  );
}
export function SyncButton({ id }: { id: string }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="refresh" loading={api.busy} onClick={async () => { const result = await api.run(`/api/calendar/connections/${id}`); if (result.ok) toast.success("Reading it again"); else toast.error("That did not work", result.error); }}>Read again now</Button>;
}
