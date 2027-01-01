import { usageResetsAt } from "@app/db";
import { BillingHeader, UseBar } from "@/components/billing/Parts";
import { Alert, Card, DateTime, LinkButton, Stack } from "@/components/ui";
import { billingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "What is used · Plan and billing · Inbox app" };

const WHERE = { people: { href: "/company/people", label: "People" }, mailboxes: { href: "/company/mailboxes", label: "Mailboxes" }, assistantPerMonth: { href: "/assistant", label: "Chat" }, aiEmailsPerMonth: { href: "/usage", label: "AI use by day" }, apiKeys: { href: "/developers", label: "API keys" }, webhooks: { href: "/tools/webhooks", label: "Webhooks" }, apps: { href: "/apps", label: "Apps" } } as const;

export default async function BillingUsage() {
  const page = await billingPage();
  if (!page) return null;
  const limited = page.uses.some((use) => use.limit !== null);
  return (
    <>
      <BillingHeader page={page} title="What is used" description={limited ? `Counted against ${page.plan.name}, for the whole company.` : `${page.plan.name} has no limits. This is what the company uses.`} actions={page.context && page.admin && limited && <LinkButton href="/billing/plans">Compare plans</LinkButton>} />
      <Stack gap={5}>
        {page.uses.map((use) => (
          <Card key={use.key} footer={<LinkButton size="sm" variant="ghost" href={WHERE[use.key].href}>{WHERE[use.key].label}</LinkButton>}>
            <UseBar use={use} explain />
            {use.key === "assistantPerMonth" && <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>One question is one answer, however many steps it takes.</p>}
            {use.key === "aiEmailsPerMonth" && <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>Each email counts once for every time the AI decided about it. The count starts again on <DateTime value={usageResetsAt()} dateOnly />, by UTC time.</p>}
          </Card>
        ))}
        {limited && <Alert tone="info" title="What no limit ever stops">Mail coming in, undo, approving and rejecting, emails and actions that are already waiting, your data as a file, leaving the team, cancelling the plan and closing your account.</Alert>}
      </Stack>
    </>
  );
}
