import { getDb } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { RulesNav } from "@/components/rules/RulesNav";
import { Card, DateTime, EmptyState, PageHeader, SimpleTable } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { STATUS_TEXT } from "@/lib/labels";

export const dynamic = "force-dynamic";

/** The latest emails the app looked at, to pick one to explain. */
export default async function ExplainListPage() {
  const account = await currentAccount();
  if (!account) return null;
  const rows = await getDb().query<{ message_id: string; from_email: string; subject: string; rule_name: string | null; status: string; created_at: Date }>(
    "select message_id, from_email, subject, rule_name, status, created_at from decisions where mail_account_id = $1 order by created_at desc limit 50",
    [account.id],
  );
  return (
    <>
      <PageHeader title="Explain an email" description="Pick an email to see each rule in order, and why it matched or did not." actions={<HelpLink article="rule-did-not-match" />} />
      <RulesNav current="/rules/explain" />
      <Card flush>
        <SimpleTable
          caption="The last 50 emails"
          columns={[{ header: "Email" }, { header: "Rule" }, { header: "Result" }, { header: "When" }]}
          empty={<EmptyState compact icon="mail" title="No emails yet" description="Emails appear here once the app has looked at them." />}
          rows={rows.map((row) => ({
            key: row.message_id,
            cells: [
              <div key="email" style={{ minWidth: 180 }}>
                <Link href={`/rules/explain/${encodeURIComponent(row.message_id)}`}><strong>{row.subject || "(no subject)"}</strong></Link>
                <div className="ui-muted">{row.from_email}</div>
              </div>,
              row.rule_name ?? "None", STATUS_TEXT[row.status] ?? row.status,
              <span key="when" style={{ whiteSpace: "nowrap" }}><DateTime value={row.created_at} /></span>,
            ],
          }))}
        />
      </Card>
    </>
  );
}
