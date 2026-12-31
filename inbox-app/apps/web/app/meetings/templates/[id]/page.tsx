import { getTemplate } from "@app/db";
import { notFound } from "next/navigation";
import { TemplateForm } from "@/components/meetings/forms";
import { loadAccount, readId } from "@/components/meetings/load";
import { LinkButton, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadAccount();
  if (!base) return null;
  const template = await getTemplate(base.db, base.account.id, readId((await params).id));
  if (!template) notFound();
  return (
    <>
      <PageHeader title={template.name} eyebrow="Agenda templates" description="Changing it does not change agendas you already made from it." actions={<LinkButton icon="arrow-left" href="/meetings/templates">All templates</LinkButton>} />
      <TemplateForm id={template.id} initial={{ name: template.name, about: template.about, items: template.items }} />
    </>
  );
}
