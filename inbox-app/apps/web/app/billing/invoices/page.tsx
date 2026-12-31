import { listBillingInvoices } from "@app/db";
import Link from "next/link";
import { BillingHeader, Money, StripeProblemNote } from "@/components/billing/Parts";
import { invoiceReason, invoiceStatus } from "@/components/billing/words";
import { Alert, Badge, Card, DateTime, EmptyState, LinkButton, SimpleTable, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoices · Plan and billing · Inbox app" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ after?: string | string[] }> }) {
  const page = await sellingPage();
  if (!page) return null;
  const { after } = await searchParams;
  const from = typeof after === "string" ? after : undefined;
  const list = await listBillingInvoices(page.context, from);
  return (
    <>
      <BillingHeader page={page} title="Invoices" description="Read from Stripe, newest first." actions={from && <LinkButton href="/billing/invoices">Newest</LinkButton>} />
      <Stack gap={5}>
        {!list.ok ? <StripeProblemNote error={list.error} /> : list.invoices.length === 0 ? (
          <EmptyState icon="list" title={!(page.admin || page.customer) ? "Shown to the owner, admins and whoever pays" : from ? "No older invoices" : "No invoices"} description={page.admin || page.customer ? "They appear here after the first payment for this mailbox." : undefined} />
        ) : (
          <>
            {!list.own && <Alert tone="info">These belong to {page.payerName ?? "somebody else"}. You see the amounts. The documents carry their address, so only they can open them.</Alert>}
            <Card flush>
              <SimpleTable caption="Invoices" columns={[{ header: "Invoice" }, { header: "Date" }, { header: "Status" }, { header: "Amount", align: "right" }]} rows={list.invoices.map((invoice) => ({
                key: invoice.id,
                cells: [
                  <Link key="i" href={`/billing/invoices/${invoice.id}`}>{invoice.number ?? invoiceReason(invoice)}</Link>, <DateTime key="d" value={invoice.createdAt} dateOnly />,
                  <Badge key="s" tone={invoiceStatus(invoice.status).tone}>{invoiceStatus(invoice.status).label}</Badge>, <Money key="a" amount={invoice.total} currency={invoice.currency} />,
                ],
              }))} />
            </Card>
            {list.more && <div><LinkButton href={`/billing/invoices?after=${encodeURIComponent(list.invoices.at(-1)!.id)}`}>Older invoices</LinkButton></div>}
          </>
        )}
      </Stack>
    </>
  );
}
