import { getDb, getDigestDefinition, listRules } from "@app/db";
import { notFound } from "next/navigation";
import { HelpLink } from "@/components/help/HelpLink";
import { DigestForm } from "@/components/digest/DigestForm";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function EditDigestPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const definition = await getDigestDefinition(db, account.id, (await params).id);
  if (!definition) notFound();
  const { id, accountId: _account, createdAt: _created, ...settings } = definition;
  const rules = (await listRules(db, account.id)).map((rule) => ({ id: rule.id, name: rule.name, feeds: rule.actions.some((action) => action.type === "add_to_digest") }));
  return (
    <>
      <PageHeader eyebrow="Digests" title={`Edit “${definition.name}”`} actions={<><HelpLink article="digests" /><LinkButton href={`/digest/${id}`} icon="arrow-left">Back</LinkButton></>} />
      <DigestForm id={id} settings={settings} rules={rules} />
    </>
  );
}
