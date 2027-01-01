import { getDb, listRules } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { CustomTestForm } from "@/components/lab/CustomTestForm";
import { RecentRunForm } from "@/components/lab/RecentRunForm";
import { RunHistory } from "@/components/lab/RunHistory";
import { RulesNav } from "@/components/rules/RulesNav";
import { Card, PageHeader, Section, Stack, Tabs } from "@/components/ui";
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
      <PageHeader title="Test lab" description="See what your rules would do before they do it. A dry run never changes your mailbox and never sends anything." actions={<HelpLink article="test-your-rules" />} />
      <RulesNav current="/lab" />
      <Stack gap={6}>
        <Card>
          <Tabs
            label="What to test"
            items={[
              { id: "recent", label: "Recent mail", content: <RecentRunForm rules={options} sandbox={account.provider === "sandbox"} /> },
              { id: "one", label: "One email", content: <CustomTestForm rules={options} /> },
            ]}
          />
        </Card>
        <Section title="Past runs" description="Every dry run with its settings and totals. Open one to see each email, or to apply the rules to the emails it found.">
          <RunHistory runs={runs} />
        </Section>
      </Stack>
    </>
  );
}
