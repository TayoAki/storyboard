import { REPORT_PERIOD_LABEL, REPORT_PERIODS, type ReportPeriod } from "@app/core";
import { coverageLines, type RangeCount, type ReportRange, type ReportState } from "@app/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Card, Collapsible, DownloadButton, EmptyState, LinkButton, PageHeader, Row, SectionNav, SimpleTable, Stack } from "@/components/ui";
import type { ReportContext } from "./context";
import { count, dayOf } from "./format";
import { StartReports } from "./StartReports";

/** The frame every report page shares: heading, area links, period, reading progress, and the foot under each figure. */

export const REPORT_LINKS = [
  { href: "/reports", label: "Overview" }, { href: "/reports/volume", label: "Volume" }, { href: "/reports/replies", label: "Response times" }, { href: "/reports/waiting", label: "Waiting" },
  { href: "/reports/people", label: "People" }, { href: "/reports/compare", label: "Compare" }, { href: "/reports/goals", label: "Goals" }, { href: "/reports/saved", label: "Saved reports" }, { href: "/reports/coverage", label: "Coverage" },
] as const;

export const isReading = (context: Pick<ReportContext, "pass">) => context.pass !== null && ["queued", "running"].includes(context.pass.status);

export function ReportHead({ title, description, context, actions, path, period = true, extra }: {
  title: ReactNode; description?: ReactNode; context: ReportContext; actions?: ReactNode;
  /** This page's address, for the period links. */
  path?: string; period?: boolean;
  /** More of the query to keep when the period changes. */
  extra?: Record<string, string>;
}) {
  const { pass, state } = context;
  return (
    <>
      <PageHeader title={title} description={description} actions={actions} />
      <SectionNav label="Email reports" links={REPORT_LINKS} />
      {isReading(context) && (
        <div className="rep-screen" style={{ marginBottom: "var(--s-5)" }}>
          <AutoRefresh seconds={4} />
          <Alert tone="info" title="Your past mail is being read">
            {count(pass!.conversations)} conversations so far{pass!.reached ? <>, back to {dayOf(pass!.reached, state.timezone)}</> : null}. Figures grow as it goes on. <Link href="/reports/coverage">See progress</Link>
          </Alert>
        </div>
      )}
      {period && path && <PeriodNav path={path} value={context.period} extra={extra} />}
    </>
  );
}

function PeriodNav({ path, value, extra }: { path: string; value: ReportPeriod; extra?: Record<string, string> }) {
  return (
    <nav aria-label="Period" className="rep-screen" style={{ marginBottom: "var(--s-5)" }}>
      <Row gap={1}>
        {REPORT_PERIODS.map((period) => (
          <LinkButton key={period} size="sm" variant={period === value ? "secondary" : "ghost"} href={`${path}?${new URLSearchParams({ ...extra, period })}`} aria-current={period === value ? "true" : undefined}>
            {REPORT_PERIOD_LABEL[period]}
          </LinkButton>
        ))}
      </Row>
    </nav>
  );
}

/** What the figures above it cover, with where to read how they are measured. */
export function Basis({ range, count: counted, state, define, csv, note }: { range: ReportRange; count?: Pick<RangeCount, "received" | "sent">; state: ReportState; define?: string; csv?: string; note?: ReactNode }) {
  return (
    <div className="rep-figure-foot ui-muted">
      <div>{coverageLines(range, counted, state.gaps).join(" ")}{note ? <> {note}</> : null}</div>
      {(define || csv) && (
        <Row gap={3} className="rep-screen">
          {define && <Link href={`/reports/definitions#${define}`}>How this is measured</Link>}
          {csv && range.covered && <DownloadButton size="sm" filename={`${csv.split("?")[0]}-${range.covered.from}-to-${range.covered.to}.csv`} href={`/api/reports/export/${csv}`}>CSV</DownloadButton>}
        </Row>
      )}
    </div>
  );
}

export type PlainTable = { head: string[]; rows: (string | number)[][] };

/** A card with one figure: the chart, its numbers as a table, and what it covers. */
export function Figure({ title, description, children, table, foot }: { title: ReactNode; description?: ReactNode; children: ReactNode; table?: PlainTable; foot: ReactNode }) {
  return (
    <Card title={title} description={description} footer={foot}>
      <Stack gap={4}>
        {children}
        {table && (
          <Collapsible title="Show as a table">
            <SimpleTable dense caption={typeof title === "string" ? title : "Figures"} columns={table.head.map((header, index) => ({ header, align: index ? "right" : "left" }))} rows={table.rows.map((row, index) => ({ key: String(index), cells: row.map((cell) => (typeof cell === "number" ? count(cell) : cell)) }))} />
          </Collapsible>
        )}
      </Stack>
    </Card>
  );
}

export const NotEnough = ({ children }: { children: ReactNode }) => <EmptyState compact icon="chart" title="Not enough yet" description={children} />;

/** For a period of which nothing has been read. */
export const NothingRead = () => (
  <EmptyState icon="clock" title="This period has not been read yet" description="Choose a shorter period, or let the app read further back." action={<LinkButton href="/reports/coverage">See what is covered</LinkButton>} />
);

/** A bar for a table cell. All bars of a column share one scale. */
export function Bar({ value, max, children }: { value: number; max: number; children?: ReactNode }) {
  return (
    <span className="rep-bar">
      <span className="rep-bar-track" aria-hidden="true"><span className="rep-bar-fill" data-none={value === 0 || undefined} style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} /></span>
      <span>{children ?? count(value)}</span>
    </span>
  );
}

/** Reports are off: what they are, and the button that starts them. */
export function ReportsOff({ sandbox }: { sandbox: boolean }) {
  return (
    <>
      <PageHeader title="Email reports" description="How much mail you get, when, from whom, and how fast it is answered." />
      <StartReports sandbox={sandbox} />
    </>
  );
}
