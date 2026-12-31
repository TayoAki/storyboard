import { TemplateForm } from "@/components/meetings/forms";
import { loadAccount } from "@/components/meetings/load";
import { LinkButton, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function NewTemplatePage() {
  if (!(await loadAccount())) return null;
  return (
    <>
      <PageHeader title="New template" eyebrow="Agenda templates" actions={<LinkButton icon="arrow-left" href="/meetings/templates">All templates</LinkButton>} />
      <TemplateForm initial={{ name: "", about: "", items: [] }} />
    </>
  );
}
