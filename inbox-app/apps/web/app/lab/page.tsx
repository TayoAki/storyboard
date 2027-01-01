import { getDb, listRules } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { RunHistory } from "@/components/lab/RunHistory";
import { TestList } from "@/components/lab/TestList";
import { RulesNav } from "@/components/rules/RulesNav";
import { PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { loadRuns } from "./_data";

export const dynamic = "force-dynamic";

export default async function LabPage() {
  const account = await currentAccount();
  if (!account) return null;
  const [rules, runs] = await Promise.all([listRules(getDb(), account.id), loadRuns(account.id)]);
  const options = rules.map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled }));

  return (
    <>
      <PageHeader title="Test your rules" actions={<HelpLink article="test-your-rules" />} />
      <RulesNav current="/lab" />
      <Stack gap={6}>
        <div><TestList rules={options} sandbox={account.provider === "sandbox"} /></div>
        <Section title="Past runs" description="Every dry run with its settings and totals. Open one to see each email, or to apply the rules to the emails it found.">
          <RunHistory runs={runs} />
        </Section>
      </Stack>
    </>
  );
}
