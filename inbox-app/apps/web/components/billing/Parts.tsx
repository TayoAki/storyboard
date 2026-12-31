import { limitLines, LIMIT_WORDS, moneyText, type BillingPlan, type LimitUse } from "@app/core";
import type { StripeInvoiceLine } from "@app/db";
import type { ReactNode } from "react";
import { HelpLink } from "@/components/help/HelpLink";
import { Alert, Badge, Icon, PageHeader, ProgressBar, SectionNav, SimpleTable, Stack } from "@/components/ui";
import type { BillingPage } from "@/lib/billing";

type HeaderProps = { page: BillingPage; title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode };
/** The top of every billing screen. Links only to what exists here and this person may see. */
export function BillingHeader({ page, actions, ...rest }: HeaderProps) {
  const money = page.admin || page.customer !== null;
  const links = [
    { href: "/billing", label: "Overview" }, { href: "/billing/usage", label: "What is used" },
    ...(page.context ? [{ href: "/billing/plans", label: "Plans" }] : []),
    ...(page.context && money && (page.subscription || page.customer) ? [{ href: "/billing/invoices", label: "Invoices" }, { href: "/billing/payment", label: "Payment" }] : []),
    ...(page.context && page.customer ? [{ href: "/billing/details", label: "Billing details" }] : []),
    ...(page.context && page.admin && page.pays ? [{ href: "/billing/discount", label: "Discount" }] : []),
    ...(page.context && money ? [{ href: "/billing/history", label: "History" }] : []),
  ];
  return (
    <>
      <PageHeader {...rest} actions={<><HelpLink article="plans-and-billing" />{actions}</>} />
      <SectionNav label="Plan and billing" links={links} />
      {page.testMode && <div style={{ marginBottom: "var(--s-5)" }}><Alert tone="info" title="Payments are in test mode">Stripe runs with a test key here. No real money moves.</Alert></div>}
    </>
  );
}

const TONE = { unlimited: "accent", fine: "accent", near: "warn", reached: "bad" } as const;
/** One limit: how much is used, and what happens at the end of it. */
export function UseBar({ use, explain = false }: { use: LimitUse; explain?: boolean }) {
  const words = LIMIT_WORDS[use.key];
  const full = use.level === "reached" && use.limit !== 0 && !(use.key === "people" && use.used === 1);
  return (
    <Stack gap={2}>
      <div className="ui-row" style={{ justifyContent: "space-between" }}>
        <strong>{words.label}</strong>
        <span>{use.used.toLocaleString("en")}{use.limit === null ? "" : ` of ${use.limit.toLocaleString("en")}`} {use.limit === null ? <Badge>No limit</Badge> : use.level === "near" ? <Badge tone="warn">Nearly used up</Badge> : full ? <Badge tone="bad">{use.used > use.limit ? "Over the limit" : "Used up"}</Badge> : null}</span>
      </div>
      {use.limit !== null && use.limit > 0 && <ProgressBar label={words.label} showLabel={false} value={use.used} max={use.limit} tone={full || use.level !== "reached" ? TONE[use.level] : "accent"} />}
      {explain && use.limit !== null && <p className="ui-muted" style={{ margin: 0 }}><strong>At the limit:</strong> {words.over}</p>}
    </Stack>
  );
}

export function PlanLines({ plan }: { plan: Pick<BillingPlan, "includes" | "limits"> }) {
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: "var(--s-2)" }}>
      {[...limitLines(plan.limits), ...plan.includes].map((line) => <li key={line} className="ui-row ui-row-nowrap" style={{ alignItems: "flex-start" }}><Icon name="check" size={16} /><span>{line}</span></li>)}
    </ul>
  );
}

/** What does not fit in another plan. Nothing is taken away, and it says so. */
export function OverList({ over, plan }: { over: LimitUse[]; plan: string }) {
  if (!over.length) return null;
  return (
    <Alert tone="warn" title={`You use more than ${plan} allows`}>
      <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "1.2em", display: "grid", gap: "var(--s-2)" }}>
        {over.map((use) => <li key={use.key}><strong>{LIMIT_WORDS[use.key].label}: {use.used.toLocaleString("en")} of {use.limit!.toLocaleString("en")}.</strong> {LIMIT_WORDS[use.key].over}</li>)}
      </ul>
    </Alert>
  );
}

/** An amount that stays on one line. */
export const Money = ({ amount, currency }: { amount: number; currency: string }) => <span style={{ whiteSpace: "nowrap" }}>{moneyText(amount, currency)}</span>;

export type AmountRow = { text: string; amount: number; strong?: boolean };
export function AmountTable({ caption, lines, totals, currency }: { caption: string; lines: StripeInvoiceLine[]; totals: AmountRow[]; currency: string }) {
  const rows: AmountRow[] = [...lines, ...totals];
  return (
    <SimpleTable caption={caption} columns={[{ header: "What" }, { header: "Amount", align: "right" }]} rows={rows.map((row, index) => ({
      key: String(index), cells: row.strong ? [<strong key="t">{row.text}</strong>, <strong key="a"><Money amount={row.amount} currency={currency} /></strong>] : [row.text, <Money key="a" amount={row.amount} currency={currency} />],
    }))} />
  );
}

export const StripeProblemNote = ({ error }: { error: string }) => <Alert tone="warn" title="This could not be read from Stripe">{error}</Alert>;
