import { HelpLink } from "@/components/help/HelpLink";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { LinkButton, PageHeader } from "@/components/ui";

export default function NewRulePage() {
  return (
    <>
      <PageHeader
        eyebrow="Rules"
        title="New rule"
        description="Say which emails the rule is for, what to do with them, and how much it may do without you. It joins the bottom of the list."
        actions={<><HelpLink article="conditions" /><LinkButton href="/rules" icon="arrow-left">All rules</LinkButton></>}
      />
      <RuleBuilder />
    </>
  );
}
