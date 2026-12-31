import { NEW_NAMES_PER_DAY } from "@app/core";
import { fieldReport, getDb, listNewNames, newNamesLeft } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { FieldCard } from "@/components/rules/FieldCard";
import { RulesNav } from "@/components/rules/RulesNav";
import { Card, DateTime, EmptyState, LinkButton, PageHeader, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function FieldsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [reports, names, left] = await Promise.all([fieldReport(db, account.id), listNewNames(db, account.id), newNamesLeft(db, account.id)]);
  return (
    <>
      <PageHeader title="Written by the AI" description="What the AI filled in for the {{ }} parts of your rules, how often you corrected it, and the names it added to your mailbox." actions={<HelpLink article="ai-written-parts" />} />
      <RulesNav current="/rules/fields" />
      <Stack gap={6}>
        {reports.length === 0 ? (
          <EmptyState
            icon="zap"
            title="The AI has not filled in anything yet"
            description="Open a rule and choose “Add a label the AI writes” to have it name a label, folder, category or note for each email."
            action={<LinkButton href="/rules" variant="primary">Go to your rules</LinkButton>}
          />
        ) : (
          <Stack gap={4}>{reports.map((report) => <FieldCard key={`${report.ruleId ?? report.ruleName}:${report.type}:${report.param}:${report.template}`} report={report} />)}</Stack>
        )}
        <Section title="New names in your mailbox" description={`Labels and folders that did not exist before the AI used them. It can add ${NEW_NAMES_PER_DAY} a day; ${left === 0 ? "today’s are used up" : `${left} left today`}. To stop new ones, give a rule a list of allowed values.`}>
          <Card flush>
            <SimpleTable
              caption="Names the AI added"
              columns={[{ header: "Name" }, { header: "Kind" }, { header: "Rule" }, { header: "Added" }]}
              empty={<EmptyState compact title="None yet" />}
              rows={names.map((name) => ({
                key: name.name,
                cells: [<strong key="n" style={{ overflowWrap: "anywhere" }}>{name.name}</strong>, name.kind === "folder" ? "Folder" : "Label", name.ruleName, name.decisionId ? <Link key="d" href={`/activity/${name.decisionId}`}><DateTime value={name.at} /></Link> : <DateTime key="d" value={name.at} />],
              }))}
            />
          </Card>
        </Section>
      </Stack>
    </>
  );
}
