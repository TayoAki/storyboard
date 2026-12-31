import { getBillingInvoice } from "@app/db";
import { notFound } from "next/navigation";
import { AmountTable, BillingHeader, StripeProblemNote } from "@/components/billing/Parts";
import { invoiceReason, invoiceStatus } from "@/components/billing/words";
import { Badge, Card, DateTime, DescriptionList, Grid, Icon, Row, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoice · Plan and billing · Inbox app" };

/** Plain links: they leave the app through the route that asks Stripe for a fresh address. */
const Document = ({ id, as, children, primary }: { id: string; as: "pdf" | "page"; children: string; primary?: boolean }) => (
  <a className={`ui-btn${primary ? " ui-btn-primary" : ""}`} href={`/api/billing/invoices/${encodeURIComponent(id)}?as=${as}`} target="_blank" rel="noreferrer">{children}<Icon name="external" size={16} /></a>
);

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const page = await sellingPage();
  if (!page) return null;
  const result = await getBillingInvoice(page.context, (await params).id);
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) return <><BillingHeader page={page} title="Invoice" /><StripeProblemNote error={result.error} /></>;
  const { invoice, own } = result;
  const status = invoiceStatus(invoice.status);
  return (
    <>
      <BillingHeader page={page} eyebrow="Invoices" title={invoice.number ?? "Invoice"} description={invoiceReason(invoice)} />
      <Grid min={300}>
        <Card title="Amounts" flush>
          <AmountTable caption="Lines of the invoice" currency={invoice.currency} lines={invoice.lines} totals={[
            ...(invoice.discount ? [{ text: "Discount", amount: -invoice.discount }] : []), ...(invoice.tax ? [{ text: "Tax", amount: invoice.tax }] : []),
            { text: "Total", amount: invoice.total, strong: true }, ...(invoice.paid ? [{ text: "Paid", amount: invoice.paid }] : []),
            ...(invoice.remaining && invoice.status === "open" ? [{ text: "Still to pay", amount: invoice.remaining, strong: true }] : []),
          ]} />
          {invoice.moreLines && <p className="ui-muted" style={{ padding: "0 var(--s-4)" }}>Not every line is shown. The document has all of them.</p>}
        </Card>
        <Card title="About it">
          <Stack gap={4}>
            <DescriptionList items={[
              { term: "Status", detail: <Badge tone={status.tone}>{status.label}</Badge> },
              { term: "Date", detail: <DateTime value={invoice.createdAt} dateOnly /> },
              ...(invoice.paidAt ? [{ term: "Paid on", detail: <DateTime value={invoice.paidAt} dateOnly /> }] : []),
              ...(invoice.receiptNumber ? [{ term: "Receipt", detail: invoice.receiptNumber }] : []),
              ...(invoice.status === "open" && invoice.attempts > 0 ? [{ term: "Tried", detail: invoice.attempts === 1 ? "Once" : `${invoice.attempts} times` }] : []),
              ...(invoice.status === "open" && invoice.nextAttemptAt ? [{ term: "Next try", detail: <DateTime value={invoice.nextAttemptAt} /> }] : []),
            ]} />
            {!own ? <p className="ui-muted" style={{ margin: 0 }}>Only the person who pays can open the documents.</p> : (invoice.pageUrl || invoice.pdfUrl) && (
              <>
                <Row>
                  {invoice.pageUrl && <Document id={invoice.id} as="page" primary={invoice.status === "open"}>{invoice.status === "open" ? "Pay it at Stripe" : "Receipt at Stripe"}</Document>}
                  {invoice.pdfUrl && <Document id={invoice.id} as="pdf">Invoice as PDF</Document>}
                </Row>
                <p className="ui-muted" style={{ margin: 0 }}>Whoever has the address of these documents can open them without signing in. Share the PDF rather than the address.</p>
              </>
            )}
          </Stack>
        </Card>
      </Grid>
    </>
  );
}
