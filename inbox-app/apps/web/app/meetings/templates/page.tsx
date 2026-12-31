import { listTemplates, STARTER_TEMPLATES } from "@app/db";
import Link from "next/link";
import { AddStarter } from "@/components/meetings/forms";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount } from "@/components/meetings/load";
import { Card, EmptyState, Grid, LinkButton, PageHeader, Section, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const Points = ({ items }: { items: { text: string; minutes: number | null }[] }) => <ul style={{ margin: 0, paddingLeft: "1.2em" }}>{items.map((item, index) => <li key={index}>{item.text}{item.minutes && <span className="ui-muted"> {item.minutes} min</span>}</li>)}</ul>;

/** Agenda templates. */
export default async function TemplatesPage() {
  const base = await loadAccount();
  if (!base) return null;
  const templates = await listTemplates(base.db, base.account.id);
  const names = new Set(templates.map((one) => one.name));
  const starters = STARTER_TEMPLATES.filter((one) => !names.has(one.name));
  return (
    <>
      <PageHeader title="Agenda templates" eyebrow="Meetings" description="Points you use again and again. Add them to a meeting when you write its agenda." actions={<LinkButton variant="primary" icon="plus" href="/meetings/templates/new">New template</LinkButton>} />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={6}>
        {templates.length === 0 ? <EmptyState icon="list" title="No templates yet" description="Write your own, or start with one below." /> : (
          <Grid min={280}>{templates.map((one) => <Card key={one.id} title={<Link href={`/meetings/templates/${one.id}`}>{one.name}</Link>} description={one.about || undefined}><Points items={one.items} /></Card>)}</Grid>
        )}
        {starters.length > 0 && <Section title="To start with" description="Added as your own, so you can change them."><Grid min={280}>{starters.map((one) => <Card key={one.name} title={one.name} description={one.about} actions={<AddStarter template={one} />}><Points items={one.items} /></Card>)}</Grid></Section>}
      </Stack>
    </>
  );
}
