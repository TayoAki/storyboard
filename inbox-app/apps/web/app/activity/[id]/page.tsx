import { getDb, getDecisionDetail, type DetailJob } from "@app/db";
import { notFound } from "next/navigation";
import { HelpLink } from "@/components/help/HelpLink";
import { DecisionControls } from "@/components/activity/DecisionControls";
import { WrongChoice } from "@/components/activity/WrongChoice";
import { MatchedRules } from "@/components/activity/MatchedRules";
import { StatusBadge } from "@/components/activity/shared";
import { buildStory } from "@/components/activity/story";
import { AutoRefresh } from "@/components/Buttons";
import { Badge, Card, DateTime, DescriptionList, LinkButton, PageHeader, SimpleTable, Stack, Timeline, TimelineItem, type IconName } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";

const JOB_STATUS: Record<string, { text: string; tone: "good" | "bad" | "neutral" | "info" }> = {
  done: { text: "Finished", tone: "good" },
  dead: { text: "Gave up", tone: "bad" },
  queued: { text: "Waiting", tone: "neutral" },
  running: { text: "Running", tone: "info" },
};

export default async function DecisionPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const detail = await getDecisionDetail(getDb(), account.id, (await params).id);
  if (!detail) notFound();
  const { decision, matches, actions, jobs } = detail;
  const story = buildStory(detail);

  const jobPurpose = (job: DetailJob) => {
    const action = actions.find((entry) => entry.id === job.action_id);
    const what = action ? describeAction(action.type, action.params ?? {}) : "an action";
    if (job.purpose === "message") return "Read the email and decide what to do";
    if (job.purpose === "undo") return `Undo: ${what}`;
    if (job.purpose === "action") return `Run: ${what}`;
    return job.type;
  };

  const facts = [
    { term: "From", detail: decision.from_email },
    { term: "Received", detail: <DateTime value={story[0]!.at ?? decision.created_at} /> },
    ...(matches.length ? [{ term: matches.length === 1 ? "Rule" : `${matches.length} rules matched`, detail: <MatchedRules matches={matches} /> }] : [{ term: "Rule", detail: "None" }]),
    ...(matches.length ? [] : [{
      term: "Decided by",
      detail: "Nothing matched",
    }]),
    {
      term: "AI use",
      detail: decision.model ? `${decision.model} · ${decision.tokens_in.toLocaleString("en")} tokens in, ${decision.tokens_out.toLocaleString("en")} out` : "No AI was used for this email",
    },
  ];

  return (
    <>
      <AutoRefresh seconds={4} />
      <PageHeader
        eyebrow="Activity"
        title={decision.subject || "(no subject)"}
        description="The full story of this email: what arrived, how it was matched, and everything that was done."
        actions={
          <>
            <HelpLink article="activity-and-undo" />
            <StatusBadge status={decision.status} />
            <WrongChoice decisionId={decision.id} />
            <LinkButton href={`/rules/explain/${encodeURIComponent(decision.message_id)}`} icon="help" size="sm">
              Why this happened
            </LinkButton>
            <LinkButton href={`/rules/conversations/${encodeURIComponent(decision.thread_id)}`} icon="reply" size="sm">
              Whole conversation
            </LinkButton>
            <LinkButton href="/activity" icon="arrow-left" size="sm">
              All activity
            </LinkButton>
          </>
        }
      />
      <Stack gap={5}>
        <Card title="At a glance">
          <DescriptionList items={facts} />
        </Card>

        <DecisionControls decisionId={decision.id} actions={actions} sender={decision.from_email} severalRules={matches.length > 1} />

        <Card title="Timeline" description="Oldest first.">
          <Timeline>
            {story.map((item) => (
              <TimelineItem key={item.key} title={item.title} tone={item.tone} icon={item.icon as IconName} time={item.at ? <DateTime value={item.at} /> : undefined}>
                {item.detail}
                  {item.times && <>From <DateTime value={item.times.from} />{item.times.to && <> to <DateTime value={item.times.to} /></>}.</>}
              </TimelineItem>
            ))}
          </Timeline>
        </Card>

        <Card flush title="Behind the scenes" description="The background jobs for this email: how many times each was tried, and any error.">
          <SimpleTable
            caption="Background jobs for this email"
            columns={[{ header: "Job" }, { header: "State" }, { header: "Tries", align: "right" }, { header: "Last error" }, { header: "Started" }, { header: "Ended" }]}
            empty={<span className="ui-muted">No job is on record for this email.</span>}
            rows={jobs.map((job) => ({
              key: job.id,
              cells: [
                jobPurpose(job),
                <Badge key="s" tone={JOB_STATUS[job.status]?.tone ?? "neutral"}>{JOB_STATUS[job.status]?.text ?? job.status}</Badge>,
                `${job.attempts} of ${job.max_attempts}`,
                job.last_error ? <span style={{ overflowWrap: "anywhere" }}>{job.last_error}</span> : <span className="ui-muted">None</span>,
                <DateTime key="c" value={job.created_at} />,
                job.finished_at ? <DateTime key="f" value={job.finished_at} /> : job.status === "queued" && new Date(job.run_at) > new Date() ? <span className="ui-muted">Due <DateTime value={job.run_at} /></span> : <span className="ui-muted">Not yet</span>,
              ],
            }))}
          />
        </Card>
      </Stack>
    </>
  );
}
