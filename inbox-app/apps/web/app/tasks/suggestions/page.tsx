import { getTaskSettings, listTaskSuggestions, suggestionStats } from "@app/db";
import Link from "next/link";
import { TASK_LINKS, taskHref } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { SuggestionCard } from "@/components/tasks/SuggestionCard";
import { HelpLink } from "@/components/help/HelpLink";
import { Badge, Card, DateTime, EmptyState, LinkButton, PageHeader, SectionNav, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SuggestionsPage() {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId } = page;
  const [settings, open, decided, stats] = await Promise.all([getTaskSettings(db, accountId), listTaskSuggestions(db, accountId), listTaskSuggestions(db, accountId, { status: "decided", limit: 20 }), suggestionStats(db, accountId)]);
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Suggestions" description="Things the AI thinks an email asks you to do. Each shows the sender’s own words. Nothing becomes a task until you say so." actions={<HelpLink article="task-suggestions" />} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        {open.map((suggestion) => <SuggestionCard key={suggestion.id} suggestion={suggestion} act={page.act} />)}
        {open.length === 0 && (settings.suggestions
          ? <EmptyState icon="check" title="Nothing to look at" description="New emails from people are read as they come in." />
          : <EmptyState icon="flask" title="Suggestions are off" description="Switch them on and the AI reads each new email from a person for things you are asked to do." action={<LinkButton href="/tasks/settings">Task settings</LinkButton>} />)}
        {stats.read + stats.skipped + stats.failed > 0 && (
          <p className="ui-muted">
            Last 30 days: {stats.read} {stats.read === 1 ? "email" : "emails"} read for suggestions, {stats.skipped} left out, {stats.failed} failed.
            {stats.dropped > 0 && ` ${stats.dropped} ${stats.dropped === 1 ? "answer was" : "answers were"} thrown away because the quoted words were not in the email.`}
          </p>
        )}
        {decided.length > 0 && (
          <Card flush title="Decided">
            <SimpleTable caption="Suggestions decided lately" columns={[{ header: "Suggestion" }, { header: "Decision" }, { header: "When" }]} rows={decided.map((one) => ({ key: one.id, cells: [
              one.taskId ? <Link key="t" href={taskHref(one.taskId)}>{one.title}</Link> : one.title,
              <span key="d"><Badge tone={one.status === "accepted" ? "good" : "neutral"}>{one.status === "accepted" ? "Made a task" : "Not a task"}</Badge>{one.decidedBy && <span className="ui-muted"> {one.decidedBy}</span>}</span>,
              one.decidedAt && <DateTime key="w" value={one.decidedAt} />,
            ] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
