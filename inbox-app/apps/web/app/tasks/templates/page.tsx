import { listTaskTemplates } from "@app/db";
import Link from "next/link";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { Card, EmptyState, LinkButton, PageHeader, SectionNav, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const page = await tasksPage();
  if (!page) return null;
  const templates = await listTaskTemplates(page.db, page.accountId);
  const due = (days: number | null) => (days === null ? "No date" : days === 0 ? "The same day" : days === 1 ? "1 day later" : `${days} days later`);
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Templates" description="Tasks you make often, with their steps. A rule can use one to make tasks from email." actions={page.act && <LinkButton variant="primary" icon="plus" href="/tasks/templates/new">New template</LinkButton>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      {templates.length === 0 ? <EmptyState icon="copy" title="No templates yet" description="Make one for work that comes back in the same shape, such as an invoice to pay." /> : (
        <Card flush>
          <SimpleTable caption="Task templates" columns={[{ header: "Template" }, { header: "Due" }, { header: "" }]} rows={templates.map((template) => ({ key: template.id, cells: [
            <span key="n"><Link href={`/tasks/templates/${template.id}`}>{template.name}</Link><div className="ui-muted">{[template.title || "Named after the subject", template.projectName, template.assigneeName, template.steps.length ? `${template.steps.length} ${template.steps.length === 1 ? "step" : "steps"}` : null].filter(Boolean).join(" · ")}</div>{template.rules.length > 0 && <div className="ui-muted">Used by rules: {template.rules.join(", ")}</div>}</span>,
            due(template.dueInDays),
            page.act ? <LinkButton key="u" size="sm" nowrap href={`/tasks/new?template=${template.id}`}>Use it</LinkButton> : null,
          ] }))} />
        </Card>
      )}
    </>
  );
}
