import { HelpLink } from "@/components/help/HelpLink";
import { NewRule } from "@/components/rules/NewRule";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { LinkButton, PageHeader } from "@/components/ui";

export default async function NewRulePage({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const form = (await searchParams).by === "form";
  return (
    <>
      <PageHeader
        eyebrow="Rules"
        title="New rule"
        description="Say in your own words which emails you mean and what should happen to them, or fill in every detail yourself."
        actions={<><HelpLink article={form ? "conditions" : "describe-a-rule"} /><LinkButton href="/rules" icon="arrow-left">All rules</LinkButton></>}
      />
      <NewRule initial={form ? "form" : "words"} form={<RuleBuilder />} />
    </>
  );
}
