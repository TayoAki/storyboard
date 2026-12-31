import { adminJob, ERROR_WORDS, errorLabel, getDb, listAdminLog, RETRY_WORDS } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { JobBadge, LogTable, MailboxLink, TypeLink } from "@/components/admin/Bits";
import { ReasonButton } from "@/components/admin/ReasonButton";
import { requireOperator } from "@/components/admin/server";
import { howLong } from "@/components/admin/text";
import { Alert, Card, DateTime, DescriptionList, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Job · Admin" };
const when = (value: Date | null) => (value ? <DateTime value={value} /> : "Not yet");

export default async function AdminJobPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOperator();
  const db = getDb();
  const job = await adminJob(db, (await params).id);
  if (!job) notFound();
  const log = await listAdminLog(db, { kind: "job", target: job.id, limit: 20 });
  const held = job.status === "queued" && job.held_run_at !== null;
  const may = job.retry_state === "safe";
  return (
    <>
      <AdminHeader title={`Job #${job.id}`} description="What the job works on is not shown: it can contain text from an email." />
      <Stack gap={6}>
        {job.status === "dead" && (
          <Alert
            tone={may ? "info" : "warn"} title={may ? "This job gave up" : "This job is not run again from here"}
            actions={may ? <ReasonButton url={`/api/admin/jobs/${job.id}/retry`} title={`Run job #${job.id} again?`} description="It goes back in the queue with all its tries." confirm="Run again" done="The job is back in the queue" already="It was already back in the queue">Run again</ReasonButton> : undefined}
          >
            {RETRY_WORDS[job.retry_state ?? "not_offered"] ?? RETRY_WORDS.not_offered}
          </Alert>
        )}
        {held && <Alert tone="warn" title="Held">Its mailbox is paused. It was due <DateTime value={job.held_run_at!} /> and continues when the pause ends.</Alert>}
        <Card>
          <DescriptionList items={[
            { term: "Kind", detail: <TypeLink type={job.type} /> },
            { term: "State", detail: <JobBadge status={job.status} held={held} /> },
            { term: "Mailbox", detail: <MailboxLink id={job.mailbox_id} /> },
            { term: "Tries", detail: `${job.attempts} of ${job.max_attempts}` },
            { term: "Last error", detail: job.error_class ? `${errorLabel(job.error_class)}. ${ERROR_WORDS[job.error_class]?.means ?? ""}` : "None" },
            { term: "Queued", detail: when(job.created_at) }, { term: "Due", detail: when(job.held_run_at ?? job.run_at) },
            { term: "Last started", detail: when(job.started_at) }, { term: "Finished", detail: when(job.finished_at) }, { term: "Last try took", detail: howLong(job.seconds) },
          ]} />
        </Card>
        <Section title="In the admin log"><LogTable caption="In the admin log" entries={log} empty="No operator has touched this job." /></Section>
      </Stack>
    </>
  );
}
