import { getDb, listFacts } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { FactsManager } from "@/components/drafting/FactsManager";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function FactsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const facts = await listFacts(getDb(), account.id);

  return (
    <>
      <PageHeader title="Facts" description="Short, true statements a reply may use: opening hours, prices, policies. Only the few that fit an email are given to its draft." actions={<HelpLink article="facts-and-saved-replies" />} />
      <DraftingNav current="facts" />
      <FactsManager facts={facts.map((fact) => ({ id: fact.id, title: fact.title, body: fact.body, onlyIfAsked: fact.onlyIfAsked, draftUses: fact.draftUses }))} />
    </>
  );
}
