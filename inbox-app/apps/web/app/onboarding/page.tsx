import { RULE_TEMPLATES } from "@app/core";
import { getAccountSettings, getDb, getOnboarding, listLabRuns, listRules } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import "@/components/onboarding/onboarding.css";
import type { SampleOption } from "@/components/onboarding/SampleStep";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [progress, rules, settings, runs] = await Promise.all([getOnboarding(db, account.id), listRules(db, account.id), getAccountSettings(db, account.id), listLabRuns(db, account.id, 5)]);

  // Test emails for the rules the user has. With none, offer the receipt example so the step still shows what "no match" looks like.
  const byName = new Map(rules.filter((rule) => rule.enabled).map((rule) => [rule.name.toLowerCase(), rule]));
  const matching = RULE_TEMPLATES.filter((template) => byName.has(template.name.toLowerCase()));
  const sampleOptions: SampleOption[] = (matching.length ? matching : RULE_TEMPLATES.slice(0, 1)).map((template) => {
    const rule = byName.get(template.name.toLowerCase());
    // A lead rule only reacts to the sender the user trusted, so the test email must come from that address.
    const trusted = rule?.leadSource?.trustedSenders.find((sender) => !sender.startsWith("@"));
    return {
      id: template.id,
      label: `${template.example.subject} (for “${template.name}”)`,
      from: trusted ?? template.example.from,
      fromName: template.example.fromName,
      subject: template.example.subject,
      body: template.example.body,
      needsAi: template.decidedBy === "ai",
    };
  });

  return (
    <>
      <PageHeader title="Set up" description="Choose what to have handled, see it on your own mail, and you are done." actions={<HelpLink article="guided-setup" />} />
      <OnboardingFlow
        account={{ email: account.email, provider: account.provider }}
        displayName={settings.displayName}
        progress={{ step: progress.step, sampleMessageId: progress.sampleMessageId, completed: Boolean(progress.completedAt) }}
        ruleNames={rules.map((rule) => rule.name)}
        sampleOptions={sampleOptions}
        runId={runs.find((run) => run.kind === "recent" && run.ruleScope === "all")?.id ?? null}
      />
    </>
  );
}
