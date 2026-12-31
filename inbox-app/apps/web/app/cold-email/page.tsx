import { coldStats, getColdFilter, getDb, listColdChecks, type ColdView } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { ColdBadge } from "@/components/cold-email/ColdBadge";
import { ColdSettings } from "@/components/cold-email/ColdSettings";
import { decidedBy, outcome } from "@/components/cold-email/text";
import { VerdictButtons } from "@/components/cold-email/VerdictButtons";
import { plural } from "@/components/categories/text";
import { ButtonGroup, Card, DateTime, EmptyState, Grid, LinkButton, PageHeader, Pagination, SimpleTable, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const SIZE = 25;
const VIEWS: [ColdView, string][] = [["cold", "Cold"], ["not_cold", "Not cold, AI asked"], ["corrected", "Corrected by you"], ["all", "All checked"]];

export default async function ColdEmailPage({ searchParams }: { searchParams: Promise<{ show?: string; page?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const view = VIEWS.find(([key]) => key === query.show)?.[0] ?? "cold";
  const page = Math.max(1, Math.min(100_000, Math.trunc(Number(query.page)) || 1));
  const db = getDb();
  const [filter, stats, { checks, total }] = await Promise.all([getColdFilter(db, account.id), coldStats(db, account.id), listColdChecks(db, account.id, { view, page, pageSize: SIZE })]);
  const href = (show: string, to = 1) => `/cold-email?show=${show}${to > 1 ? `&page=${to}` : ""}`;

  return (
    <>
      <PageHeader title="Cold email" description="Finds unasked-for sales and outreach mail from strangers. People you know are never judged." actions={<><HelpLink article="cold-email" /><LinkButton href="/cold-email/allowed">Never judged</LinkButton></>} />
      <Stack gap={5}>
        <ColdSettings key={`${filter.on}-${filter.mode}-${filter.exists}`} filter={filter} />
        <Grid min={180}>
          <StatCard label="Judged cold by AI" value={stats.cold.toLocaleString("en")} hint={stats.wronglyCold ? `${stats.wronglyCold} you said were not` : "None corrected"} />
          <StatCard label="Judged not cold by AI" value={stats.notCold.toLocaleString("en")} hint={stats.missed ? `${stats.missed} you said were cold` : "None corrected"} />
          <StatCard label="Settled without AI" value={stats.fixed.toLocaleString("en")} hint="People you know, lists, automatic mail" />
          <StatCard label="AI was right" value={stats.accuracy ? `${Math.floor(stats.accuracy.share * 100)}%` : "–"} hint={stats.accuracy ? `${stats.accuracy.right} of ${stats.accuracy.total}, going by your corrections` : "Nothing judged yet"} />
        </Grid>
        <Card flush title="Results" footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / SIZE))} hrefFor={(to) => href(view, to)} summary={plural(total, "email")} />}>
          <div style={{ padding: "var(--s-3) var(--s-4)", overflowX: "auto" }}>
            <ButtonGroup label="Show">
              {VIEWS.map(([key, label]) => <LinkButton key={key} size="sm" href={href(key)} aria-current={key === view ? "true" : undefined} variant={key === view ? "primary" : "secondary"}>{label}</LinkButton>)}
            </ButtonGroup>
          </div>
          <SimpleTable
            caption="Emails the filter checked"
            columns={[{ header: "Email" }, { header: "Verdict" }, { header: "What happened" }, { header: "Received" }, { header: "Your answer" }]}
            rows={checks.map((check) => ({
              key: check.id,
              cells: [
                <div key="e" style={{ minWidth: 200, overflowWrap: "anywhere" }}><Link href={`/cold-email/${check.id}`}>{check.subject || "(no subject)"}</Link><div className="ui-muted">{check.name ? `${check.name} · ` : ""}{check.email}</div></div>,
                <div key="v" style={{ minWidth: 130 }}><ColdBadge check={check} /><div className="ui-muted">{decidedBy(check)}</div></div>,
                <div key="o" style={{ minWidth: 110 }}>{outcome(check)}</div>,
                <div key="d" style={{ minWidth: 110 }}><DateTime value={check.createdAt} /></div>,
                <VerdictButtons key="b" id={check.id} email={check.email} cold={(check.correction ?? check.verdict) === "cold"} />,
              ],
            }))}
            empty={<EmptyState compact icon="shield" title={view === "cold" ? "No cold emails found" : "Nothing here"} description={filter.on ? "New mail is checked as it arrives." : "Turn the filter on above. It checks new mail from then on."} />}
          />
        </Card>
      </Stack>
    </>
  );
}
