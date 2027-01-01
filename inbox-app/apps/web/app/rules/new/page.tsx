import { HelpLink } from "@/components/help/HelpLink";
import { NewRule } from "@/components/rules/NewRule";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { getDb, getRuleDraft } from "@app/db";

export const dynamic = "force-dynamic";

export default async function NewRulePage({ searchParams }: { searchParams: Promise<{ by?: string; draft?: string }> }) {
  const query = await searchParams;
  const form = query.by === "form";
  const account = query.draft ? await currentAccount() : null;
  const draft = account && query.draft ? await getRuleDraft(getDb(), account.id, query.draft) : null;
  return (
    <>
      <PageHeader
        eyebrow="Rules"
        title="New rule"
        description="Say in your own words which emails you mean and what should happen to them, or fill in every detail yourself."
        actions={<><HelpLink article={form ? "conditions" : "describe-a-rule"} /><LinkButton href="/rules" icon="arrow-left">All rules</LinkButton></>}
      />
      <NewRule initial={form ? "form" : "words"} draft={draft && { id: draft.id, text: draft.request }} form={<RuleBuilder />} />
    </>
  );
}
