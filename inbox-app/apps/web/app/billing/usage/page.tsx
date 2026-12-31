import { usageResetsAt } from "@app/db";
import { BillingHeader, UseBar } from "@/components/billing/Parts";
import { Alert, Card, DateTime, LinkButton, Stack } from "@/components/ui";
import { billingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "What is used · Plan and billing · Inbox app" };

const WHERE = { people: { href: "/team", label: "Team" }, aiEmailsPerMonth: { href: "/usage", label: "AI use by day" }, apiKeys: { href: "/developers/keys", label: "API keys" }, webhooks: { href: "/tools/webhooks", label: "Webhooks" } } as const;

export default async function BillingUsage() {
  const page = await billingPage();
  if (!page) return null;
  const limited = page.uses.some((use) => use.limit !== null);
  return (
    <>
      <BillingHeader page={page} title="What is used" description={limited ? `Counted against ${page.plan.name}, for this mailbox and everyone in it.` : `${page.plan.name} has no limits. This is what the mailbox uses.`} actions={page.context && page.admin && limited && <LinkButton href="/billing/plans">Compare plans</LinkButton>} />
      <Stack gap={5}>
        {page.uses.map((use) => (
          <Card key={use.key} footer={<LinkButton size="sm" variant="ghost" href={WHERE[use.key].href}>{WHERE[use.key].label}</LinkButton>}>
            <UseBar use={use} explain />
            {use.key === "aiEmailsPerMonth" && <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>Each email counts once for every time the AI decided about it. The count starts again on <DateTime value={usageResetsAt()} dateOnly />, by UTC time.{use.limit !== null && " In the activity list, emails skipped for this reason read “Daily AI budget reached”, the same words as for the daily budget in Settings."}</p>}
          </Card>
        ))}
        {limited && <Alert tone="info" title="What no limit ever stops">Mail coming in, undo, approving and rejecting, emails and actions that are already waiting, your data as a file, leaving the team, cancelling the plan and closing your account.</Alert>}
      </Stack>
    </>
  );
}
