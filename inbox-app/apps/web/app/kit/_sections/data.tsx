"use client";

import { useEffect, useState } from "react";
import { Avatar, Badge, BarChart, Button, Card, CodeBlock, CopyButton, DateTime, DescriptionList, DropdownMenu, EmptyState, Grid, IconButton, Kbd, KeyValue, LineChart, Pagination, RelativeTime, Row, SimpleTable, Sparkline, Stack, StatCard, Table, Timeline, TimelineItem, type Column } from "@/components/ui";

type Sender = { id: string; name: string; email: string; count: number; last: string; status: "subscribed" | "unsubscribed" };
const SENDERS: Sender[] = [
  { id: "1", name: "Brand News", email: "news@brand.test", count: 48, last: "2026-12-30T09:12:00Z", status: "subscribed" },
  { id: "2", name: "Shop Billing", email: "billing@shop.test", count: 12, last: "2026-12-29T17:40:00Z", status: "subscribed" },
  { id: "3", name: "Weekly Digest", email: "digest@a-rather-long-domain-name.example", count: 104, last: "2026-12-12T06:00:00Z", status: "unsubscribed" },
  { id: "4", name: "Forms", email: "notifications@forms.example", count: 7, last: "2026-12-31T08:02:00Z", status: "subscribed" },
];
const DAYS = ["Dec 18", "Dec 19", "Dec 20", "Dec 21", "Dec 22", "Dec 23", "Dec 24", "Dec 25", "Dec 26", "Dec 27", "Dec 28", "Dec 29", "Dec 30", "Dec 31"];
const HANDLED = [42, 51, 18, 12, 64, 71, 58, 9, 22, 30, 66, 74, 69, 80];
const REVIEWED = [6, 9, 2, 1, 11, 8, 7, 0, 3, 4, 9, 12, 8, 10];
// A fixed time for the first render (so server and browser agree), replaced by the real time after loading.
const FIXED_NOW = Date.parse("2026-12-31T09:00:00Z");

const COLUMNS: Column<Sender>[] = [
  {
    key: "name",
    header: "Sender",
    sortable: true,
    cell: (row) => (
      <Row nowrap gap={2}>
        <Avatar name={row.name} size={28} />
        <div>
          <strong>{row.name}</strong>
          <div className="ui-muted">{row.email}</div>
        </div>
      </Row>
    ),
  },
  { key: "count", header: "Emails", sortable: true, align: "right" },
  { key: "last", header: "Last email", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.last} dateOnly /> },
  { key: "status", header: "Status", cell: (row) => <Badge tone={row.status === "subscribed" ? "good" : "neutral"}>{row.status === "subscribed" ? "Subscribed" : "Unsubscribed"}</Badge> },
];

export function DataDemo() {
  const [page, setPage] = useState(2);
  const [state, setState] = useState<"data" | "loading" | "empty">("data");
  const [NOW, setNow] = useState(FIXED_NOW);
  useEffect(() => setNow(Date.now()), []);
  return (
    <Stack gap={4}>
      <Grid min={200}>
        <StatCard label="Emails handled" value="1,284" delta="+12%" trend="up-good" hint="vs last week" chart={<Sparkline values={HANDLED} label="Emails handled, last 14 days" />} />
        <StatCard label="Waiting for review" value="3" delta="+2" trend="up-bad" hint="since yesterday" />
        <StatCard label="Failed jobs" value="0" delta="−4" trend="down-good" hint="vs last week" />
        <StatCard label="AI spend" value="$4.20" hint="of $20 this month" />
      </Grid>
      <Card
        title="Table"
        description="Sortable headers, row actions, loading and empty states. Scrolls sideways on phones."
        actions={
          <>
            <Button size="sm" aria-pressed={state === "data"} onClick={() => setState("data")}>Data</Button>
            <Button size="sm" aria-pressed={state === "loading"} onClick={() => setState("loading")}>Loading</Button>
            <Button size="sm" aria-pressed={state === "empty"} onClick={() => setState("empty")}>Empty</Button>
          </>
        }
        flush
        footer={<Pagination page={page} pageCount={5} onPageChange={setPage} summary="104 senders" className="ui-grow" />}
      >
        <Table
          caption="Senders"
          columns={COLUMNS}
          rows={state === "empty" ? [] : SENDERS}
          rowKey={(row) => row.id}
          loading={state === "loading"}
          defaultSort={{ key: "count", direction: "desc" }}
          empty={<EmptyState compact icon="users" title="No senders yet" description="They appear after the first emails arrive." />}
          rowActions={(row) => (
            <>
              <Button size="sm">{row.status === "subscribed" ? "Unsubscribe" : "Keep"}</Button>
              <DropdownMenu label={`More for ${row.name}`} trigger={<IconButton icon="more" label={`More for ${row.name}`} size="sm" />} items={[{ label: "Archive all", icon: "archive" }, { label: "Block", icon: "x-circle", danger: true }]} />
            </>
          )}
        />
      </Card>
      <Grid min={300}>
        <Card title="BarChart" description="Hover, or focus and use the arrow keys.">
          <BarChart label="Emails handled per day" data={DAYS.map((label, index) => ({ label, value: HANDLED[index]! }))} />
        </Card>
        <Card title="LineChart" description="Up to four series. A legend appears for two or more.">
          <LineChart label="Handled and reviewed per day" labels={DAYS} series={[{ name: "Handled", values: HANDLED }, { name: "Needed review", values: REVIEWED }]} />
        </Card>
        <Card title="Timeline" description="TimelineItem: title, time, tone, icon, actions.">
          <Timeline>
            <TimelineItem title="Archived “Your receipt #4821”" time={<RelativeTime value={NOW - 4 * 60_000} />} tone="good" icon="check" actions={<Button size="sm" icon="undo">Undo</Button>}>
              Rule “Receipts” via fixed condition.
            </TimelineItem>
            <TimelineItem title="Reply drafted, waiting for you" time={<RelativeTime value={NOW - 3 * 3_600_000} />} tone="warn" icon="clock" />
            <TimelineItem title="Could not label “Invoice 220”" time={<RelativeTime value={NOW - 26 * 3_600_000} />} tone="bad" icon="alert">
              The mailbox refused the request. It will be retried.
            </TimelineItem>
            <TimelineItem title="No rule matched “Lunch?”" time={<DateTime value="2026-12-28T12:30:00Z" />} />
          </Timeline>
        </Card>
        <Card title="DescriptionList and KeyValue">
          <Stack gap={4}>
            <DescriptionList
              items={[
                { term: "Trust level", detail: "Run reversible actions" },
                { term: "Trusted senders", detail: "notifications@typeform.com, forms@a-rather-long-domain-name.example" },
                { term: "Daily cap", detail: "20 emails" },
              ]}
            />
            <Row gap={4}>
              <KeyValue label="Matches this week">42</KeyValue>
              <KeyValue label="Confidence">0.93</KeyValue>
            </Row>
          </Stack>
        </Card>
        <Card title="SimpleTable" description="No functions in its props, so a server component can render it.">
          <SimpleTable
            caption="Shortcuts"
            dense
            columns={[{ header: "Key" }, { header: "Does" }]}
            rows={[
              { key: "a", cells: [<Kbd key="k">A</Kbd>, "Approve"] },
              { key: "r", cells: [<Kbd key="k">R</Kbd>, "Reject"] },
              { key: "j", cells: [<><Kbd>J</Kbd> <Kbd>K</Kbd></>, "Next and previous"] },
            ]}
          />
        </Card>
        <Card title="CodeBlock, Avatar, Kbd, CopyButton, DateTime, RelativeTime">
          <Stack gap={3}>
            <CodeBlock actions={<CopyButton text={"New lead\nName: Dana Reyes"} />}>{"New lead\nName: Dana Reyes\nEmail: dana@acme.test\nMessage: Could you send pricing for the larger plan, including onboarding?"}</CodeBlock>
            <CodeBlock wrap={false}>{`{"decision":"match","rule":"Receipts","confidence":0.93,"reason":"sender matched @stripe.com and subject contains receipt"}`}</CodeBlock>
            <Row>
              <Avatar name="Dana Reyes" />
              <Avatar name="you@yourcompany.test" />
              <Avatar name="Brand News" size={40} />
              <Avatar name="sam" size={24} />
            </Row>
            <Row gap={4}>
              <KeyValue label="DateTime"><DateTime value="2026-12-30T09:12:00Z" /></KeyValue>
              <KeyValue label="RelativeTime"><RelativeTime value={NOW - 5 * 60_000} /></KeyValue>
            </Row>
          </Stack>
        </Card>
      </Grid>
    </Stack>
  );
}
