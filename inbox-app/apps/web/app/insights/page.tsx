import { daysIn, localDay, searchParams as searchFor } from "@app/core";
import { actionsByType, getAccountSettings, getDb, getReportState, insightRange, insightRuleStats, mailPerDay, oldestMailDay, topMail, type MailCount } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { BarListCard, type BarItem } from "@/components/insights/BarListCard";
import { binned, grouping, mailPeriod, MOST_DAYS } from "@/components/insights/mail";
import { MailChart } from "@/components/insights/MailChart";
import { MailControls } from "@/components/insights/MailControls";
import { ResponseTimes } from "@/components/insights/ResponseTimes";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { ACTION_LABEL } from "@/lib/labels";
import "@/components/insights/insights.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analytics · Inbox app" };

const bars = (list: MailCount[], find: "from" | "to"): BarItem[] => list.map((item) => ({ key: item.address, label: item.name ?? item.address, title: item.address, value: item.count, href: `/mail/search?${searchFor({ [find]: [item.address] })}` }));

/** The mail itself: how much, with whom, how fast it is answered, and what the rules did with it. */
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string | string[]; by?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const search = await searchParams;
  const period = mailPeriod(search.days);
  const [{ timezone }, state] = await Promise.all([getAccountSettings(db, account.id), getReportState(db, account.id)]);
  let length = Number(period);
  if (period === "all") {
    const today = localDay(new Date(), timezone);
    const first = await oldestMailDay(db, account.id, timezone);
    length = first && first < today ? Math.min(MOST_DAYS, daysIn({ from: first, to: today }).length) : 1;
  }
  const range = insightRange(account.id, length, timezone);
  const by = grouping(search.by, length);
  const [days, top, rules, actions] = await Promise.all([mailPerDay(db, range, state !== null), topMail(db, range, state !== null), insightRuleStats(db, range), actionsByType(db, range)]);

  return (
    <>
      <PageHeader title="Analytics" actions={<><HelpLink article="insights-and-usage" /><LinkButton href="/reports" iconEnd="arrow-right">All reports</LinkButton></>} />
      <MailControls period={period} by={by} />
      <div className="mail-stats">
        <MailChart bins={binned(days, by)} by={by} />
        <div className="mail-pair">
          <BarListCard title="Received" icon="inbox" tabs={[{ id: "person", label: "Sender", items: bars(top.senders, "from") }, { id: "domain", label: "Domain", items: bars(top.domains, "from") }]} />
          {top.recipients && <BarListCard title="Sent" icon="send" tabs={[{ id: "person", label: "Recipient", items: bars(top.recipients, "to") }]} />}
          {!top.recipients && (
            <Card fill title="See your past mail too" footer={<LinkButton variant="primary" size="sm" icon="chart" href="/reports">Read my mail</LinkButton>}>
              <p style={{ margin: 0 }}>So far this page counts what arrived since you connected. Let the app read your past mail once to add who you write to most, how fast you answer, and the months before.</p>
            </Card>
          )}
        </div>
        {state && <ResponseTimes range={range} state={state} />}
        <div className="mail-pair">
          <BarListCard title="Emails" icon="filter" empty="No rule matched in this period" tabs={[{ id: "rule", label: "By rule", items: rules.map((rule) => ({ key: rule.key, label: rule.ruleName, value: rule.matches, ...(rule.exists ? { href: `/rules/${rule.key}` } : {}) })) }]} />
          <BarListCard title="Done for you" icon="zap" empty="No actions in this period" tabs={[{ id: "action", label: "By action", items: actions.filter((action) => action.run > 0).map((action) => ({ key: action.type, label: ACTION_LABEL[action.type] ?? action.type, value: action.run })) }]} />
        </div>
        <p className="mail-note"><LinkButton variant="ghost" size="sm" href="/insights/rules" iconEnd="arrow-right">How often rules were undone or rejected</LinkButton></p>
      </div>
    </>
  );
}
