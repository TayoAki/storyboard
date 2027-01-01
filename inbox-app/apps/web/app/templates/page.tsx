import { RULE_TEMPLATES } from "@app/core";
import { getDb, listRules } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { TemplateGallery } from "@/components/onboarding/templates/TemplateGallery";
import { RulesNav } from "@/components/rules/RulesNav";
import { Alert, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const rules = await listRules(getDb(), account.id);

  return (
    <>
      <PageHeader
        title="Rule templates"
        description={`${RULE_TEMPLATES.length} starter rules. Add one with a click, then change it on the Rules screen whenever you like.`}
        actions={
          <><HelpLink article="rule-templates" /><LinkButton href="/rules" iconEnd="arrow-right">Your rules ({rules.length})</LinkButton></>
        }
      />
      <RulesNav current="/templates" />
      <Stack gap={5}>
        <Alert tone="info" title="What a template can and cannot do">
          Every template only labels, stars, archives, marks as read or writes a draft: all of that can be undone from Activity. The one exception is “Website leads”, which
          can email a new lead, and only after you enter the sender you trust and the exact text to send. Rules are checked top to bottom and the first match wins, so a
          newly added rule goes below the ones you already have.
        </Alert>
        <TemplateGallery existingRuleNames={rules.map((rule) => rule.name)} />
      </Stack>
    </>
  );
}
