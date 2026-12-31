import { currentDiscounts } from "@app/db";
import { DiscountForm } from "@/components/billing/Actions";
import { BillingHeader, StripeProblemNote } from "@/components/billing/Parts";
import { discountText } from "@/components/billing/words";
import { Card, DescriptionList, EmptyState, LinkButton, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Discount · Plan and billing · Inbox app" };

export default async function DiscountPage() {
  const page = await sellingPage();
  if (!page) return null;
  const mine = page.subscription && page.pays && page.admin;
  const current = mine ? await currentDiscounts(page.context) : null;
  return (
    <>
      <BillingHeader page={page} title="Discount" />
      {!mine ? <EmptyState icon="tag" title={page.subscription ? page.pays ? "Only an admin can use a code" : "Only the person who pays can use a code" : "Use a code when you buy"} description={page.subscription ? undefined : "There is a field for it before you go to Stripe to pay."} action={!page.subscription && page.admin ? <LinkButton href="/billing/plans">See the plans</LinkButton> : undefined} /> : (
        <Stack gap={5}>
          {current && !current.ok && <StripeProblemNote error={current.error} />}
          {current?.ok && <Card title="On your plan now">{current.discounts.length ? <DescriptionList items={current.discounts.map((entry) => ({ term: entry.name, detail: discountText(entry) }))} /> : <p style={{ margin: 0 }}>No discount.</p>}</Card>}
          <Card title="Use a code" description={current?.ok && current.discounts.length ? "The new one takes the place of the one you have." : "It counts from the next invoice."}><DiscountForm /></Card>
        </Stack>
      )}
    </>
  );
}
