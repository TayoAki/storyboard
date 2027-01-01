import { companyMailboxes, companyPlanStatus, listMailboxes } from "@app/db";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { Alert, Badge, Card, DateTime, EmptyState, LinkButton, SimpleTable, Stack } from "@/components/ui";
import { inCompany } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mailboxes · Company · Inbox app" };
const many = (n: number, one: string, more: string) => `${n.toLocaleString("en")} ${n === 1 ? one : more}`;

/** Which mailboxes the company has. Not what is in them. */
export default async function CompanyMailboxesPage() {
  const page = await inCompany();
  if (!page) return null;
  const { company, db } = page;
  const [all, mine, status] = await Promise.all([companyMailboxes(db, company.id), listMailboxes(db, page.user.id), companyPlanStatus(db, company.id)]);
  const own = new Set(mine.map((mailbox) => mailbox.id));
  const shown = page.runs ? all : all.filter((mailbox) => own.has(mailbox.id));
  const { plan, seats } = status;
  const included = plan.mailboxesPerPerson ? plan.mailboxesPerPerson * Math.max(1, seats.people) : null;
  return (
    <>
      <CompanyHeader eyebrow={company.name} title="Mailboxes" description={page.runs ? "Every mailbox of the company. Who may read one is decided by its owner, on its Team screen." : "The mailboxes you work in."} actions={<LinkButton href="/accounts" variant="primary" icon="plus">Add a mailbox</LinkButton>} />
      <Stack gap={5}>
        {included !== null && (
          <Alert tone="info" title={`${seats.mailboxes} of ${included} included mailboxes used`}>
            {many(Math.max(1, seats.people), "person brings", "people bring")} {included}.{" "}
            {plan.extraMailboxText ? `Each one more costs ${plan.extraMailboxText}.${seats.mailboxes > included ? ` You pay for ${many(seats.mailboxes - included, "extra mailbox", "extra mailboxes")}.` : ""}` : "With this plan there can be no more."}
          </Alert>
        )}
        {shown.length === 0 ? <EmptyState icon="inbox" title="No mailbox yet" description="Add one to begin." action={<LinkButton href="/accounts">Add a mailbox</LinkButton>} /> : (
          <Card flush>
            <SimpleTable caption="Mailboxes" columns={[{ header: "Mailbox" }, { header: "Owner" }, { header: "People", align: "right" }, { header: "Since" }]} rows={shown.map((mailbox) => ({
              key: mailbox.id,
              cells: [
                <span key="m" style={{ overflowWrap: "anywhere" }}>{mailbox.email} {!own.has(mailbox.id) && <Badge>Not open to you</Badge>} {!["active", "needs_trigger"].includes(mailbox.status) && <Badge tone="warn">Not connected</Badge>}</span>,
                mailbox.owner, mailbox.people, <DateTime key="d" value={mailbox.createdAt} dateOnly />,
              ],
            }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
