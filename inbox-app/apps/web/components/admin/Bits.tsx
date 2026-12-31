import { errorLabel, type JobRow, type LogEntry } from "@app/db";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Badge, Button, DateTime, Field, FilterBar, Input, LinkButton, RelativeTime, Select, SimpleTable } from "@/components/ui";
import { ACTIONS, howLong, JOB_STATUS, words, CELL } from "./text";

/** The line a table shows when it has no rows. */
export const None = ({ children }: { children: ReactNode }) => <p className="ui-muted" style={{ margin: 0, padding: "var(--s-3)" }}>{children}</p>;

/** Times and text for table cells: a time stays on one line and text keeps a readable width on a phone, where the table scrolls sideways. */
const LINE = { whiteSpace: "nowrap" } as const;
type Instant = ComponentProps<typeof DateTime>["value"];
export const At = ({ value }: { value: Instant }) => <span style={LINE}><DateTime value={value} /></span>;
export const Ago = ({ value }: { value: Instant }) => <span style={LINE}><RelativeTime value={value} /></span>;
export const Text = ({ children }: { children: ReactNode }) => <span style={CELL}>{children}</span>;

/** A mailbox by its id. Opening it asks for a reason, so it is never fetched ahead. */
export const MailboxLink = ({ id }: { id: string | null }) => (id ? <Link href={`/admin/mailboxes/${encodeURIComponent(id)}`} prefetch={false} style={CELL}>{id}</Link> : <span className="ui-muted">Not about one mailbox</span>);
export const PersonLink = ({ id, children }: { id: string; children: ReactNode }) => <Link href={`/admin/people/${encodeURIComponent(id)}`} prefetch={false} style={CELL}>{children}</Link>;
export const TypeLink = ({ type }: { type: string }) => <Link href={`/admin/queue/${encodeURIComponent(type)}`} style={LINE}>{type}</Link>;
export function JobBadge({ status, held }: { status: string; held?: boolean }) {
  const { label, tone } = JOB_STATUS[held ? "held" : status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={tone}>{label}</Badge>;
}

/** Jobs as kind, state, times and a word for the error. There is no payload or message to show: this area cannot read them. */
export function JobTable({ caption, jobs, empty }: { caption: string; jobs: JobRow[]; empty: ReactNode }) {
  return (
    <SimpleTable
      caption={caption}
      empty={<None>{empty}</None>}
      columns={[{ header: "Job" }, { header: "Kind" }, { header: "State" }, { header: "Tries", align: "right" }, { header: "Error" }, { header: "Took", align: "right" }, { header: "When" }, { header: "Mailbox" }]}
      rows={jobs.map((job) => ({
        key: job.id,
        cells: [
          <Link key="id" href={`/admin/queue/jobs/${job.id}`}>#{job.id}</Link>, <TypeLink key="type" type={job.type} />, <JobBadge key="state" status={job.status} held={job.status === "queued" && !!job.held_run_at} />,
          <span key="tries" style={LINE}>{job.attempts} of {job.max_attempts}</span>, job.error_class ? errorLabel(job.error_class) : "", howLong(job.seconds), <Ago key="when" value={job.finished_at ?? job.started_at ?? job.run_at} />, <MailboxLink key="box" id={job.mailbox_id} />,
        ],
      }))}
    />
  );
}

function Target({ entry }: { entry: LogEntry }) {
  const id = entry.target_id;
  if (!id) return null;
  if (entry.target_kind === "mailbox") return <MailboxLink id={id} />;
  if (entry.target_kind === "person") return <PersonLink id={id}>{id}</PersonLink>;
  const href = ({ job: `/admin/queue/jobs/${id}`, flag: `/admin/flags/${id}`, announcement: `/admin/announcements/${id}`, incident: `/admin/incidents/${id}`, price: "/admin/cost" } as Record<string, string>)[entry.target_kind ?? ""];
  return href ? <Link href={href} style={CELL}>{entry.target_kind === "job" ? `Job #${id}` : id}</Link> : <>{id}</>;
}
export function LogTable({ caption, entries, empty }: { caption: string; entries: LogEntry[]; empty: ReactNode }) {
  return (
    <SimpleTable
      caption={caption}
      empty={<None>{empty}</None>}
      columns={[{ header: "When" }, { header: "Who" }, { header: "What" }, { header: "About" }, { header: "Why" }]}
      rows={entries.map((entry) => ({
        key: entry.id,
        cells: [<At key="at" value={entry.at} />, <span key="who" style={CELL}>{entry.operator_email}</span>, <Text key="what">{ACTIONS[entry.action] ?? words(entry.action)}</Text>, <Target key="target" entry={entry} />, <span key="why" style={CELL}>{entry.reason}</span>],
      }))}
    />
  );
}

export type FilterField = { name: string; label: string; value: string; options?: { value: string; label: string }[]; placeholder?: string };
/** Filters as a plain form: they work without scripts and live in the address. */
export function Filters({ action, fields }: { action: string; fields: FilterField[] }) {
  return (
    <form action={action} method="get">
      <FilterBar>
        {fields.map((field) => (
          <Field key={field.name} label={field.label}>
            {field.options ? <Select name={field.name} defaultValue={field.value} options={[{ value: "", label: "All" }, ...field.options]} /> : <Input name={field.name} defaultValue={field.value} placeholder={field.placeholder} maxLength={200} />}
          </Field>
        ))}
        <Button type="submit">Show</Button>
        {fields.some((field) => field.value) && <LinkButton href={action} variant="ghost">Clear</LinkButton>}
      </FilterBar>
    </form>
  );
}
