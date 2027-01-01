"use client";

import type { ActivityFilters as Filters, ActivityPage, ActivityRow } from "@app/db";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, ButtonGroup, EmptyState, LinkButton, Row, Spinner, Stack } from "@/components/ui";
import { ActivityFilters, type RuleOption } from "./ActivityFilters";
import { ActivityRowItem } from "./ActivityRowItem";
import { filtersToQuery, hasFilters } from "./filters";
import { plural } from "./shared";
import { useActivityFeed, type Counts } from "./useActivityFeed";
import "./activity.css";

type Density = "comfortable" | "compact";
type Props = { initial: ActivityPage; total: number; filters: Filters; rules: RuleOption[]; counts: Counts };

/** Filters above, the list below. The list is re-created whenever the filters change, so it always starts from the server's first page. */
export function ActivityView(props: Props) {
  const query = filtersToQuery(props.filters);
  return (
    <Stack gap={4}>
      <ActivityFilters filters={props.filters} rules={props.rules} />
      <ActivityList key={query} {...props} query={query} />
    </Stack>
  );
}

const dayKey = (iso: string, timeZone: string | undefined) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

function dayLabel(iso: string, timeZone: string | undefined, today: string | null, yesterday: string | null): string {
  const key = dayKey(iso, timeZone);
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Intl.DateTimeFormat("en", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
}

function ActivityList({ initial, total, filters, counts: initialCounts, query }: Props & { query: string }) {
  const feed = useActivityFeed(initial, query, initialCounts);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [density, setDensity] = useState<Density>("comfortable");
  // The server renders days in UTC; after loading, the reader's own time zone takes over.
  const [local, setLocal] = useState(false);

  useEffect(() => {
    setLocal(true);
    try {
      if (localStorage.getItem("activity-density") === "compact") setDensity("compact");
    } catch {
      // Storage can be blocked; the default density is fine.
    }
  }, []);

  const chooseDensity = (next: Density) => {
    setDensity(next);
    try {
      localStorage.setItem("activity-density", next);
    } catch {
      // Not saved; it still applies for this visit.
    }
  };

  const groups = useMemo(() => {
    const zone = local ? undefined : "UTC";
    const now = Date.now();
    const today = local ? dayKey(new Date(now).toISOString(), zone) : null;
    const yesterday = local ? dayKey(new Date(now - 86_400_000).toISOString(), zone) : null;
    const result: { key: string; label: string; rows: ActivityRow[] }[] = [];
    for (const row of feed.rows) {
      const key = dayKey(row.created_at, zone);
      let group = result[result.length - 1];
      if (!group || group.key !== key) {
        group = { key, label: dayLabel(row.created_at, zone, today, yesterday), rows: [] };
        result.push(group);
      }
      group.rows.push(row);
    }
    return result;
  }, [feed.rows, local]);

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const filtered = hasFilters(filters);
  const { counts } = feed;

  return (
    <Stack gap={4}>
      {(counts.failures > 0 || counts.review > 0) && (
        <Stack gap={2}>
          {counts.failures > 0 && (
            <Alert tone="bad" title={`${plural(counts.failures, "thing")} failed and ${counts.failures === 1 ? "needs" : "need"} you`} actions={<LinkButton size="sm" href="/failures">Open Failures</LinkButton>}>
              Each one says what was being attempted and whether it is safe to try again.
            </Alert>
          )}
          {counts.review > 0 && (
            <Alert tone="warn" title={`${plural(counts.review, "action")} waiting for your approval`} actions={<LinkButton size="sm" href="/review">Open Review queue</LinkButton>} />
          )}
        </Stack>
      )}

      <Row justify="between" gap={3}>
        <span className="ui-muted" role="status">
          {feed.rows.length === 0 ? "No emails" : `Showing ${feed.rows.length} of ${plural(Math.max(total, feed.rows.length), "email")}`}
          {filtered && " that match"}
          {counts.running > 0 && ` · ${plural(counts.running, "job")} in progress`}
        </span>
        <ButtonGroup label="Row density">
          <Button size="sm" aria-pressed={density === "comfortable"} onClick={() => chooseDensity("comfortable")}>
            Comfortable
          </Button>
          <Button size="sm" aria-pressed={density === "compact"} onClick={() => chooseDensity("compact")}>
            Compact
          </Button>
        </ButtonGroup>
      </Row>

      {feed.waiting.length > 0 && (
        <div className="act-new">
          <Button
            variant="primary"
            size="sm"
            icon="chevron-up"
            onClick={() => {
              feed.showWaiting();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            Show {plural(feed.waiting.length, "new email")}
          </Button>
        </div>
      )}

      {feed.rows.length === 0 &&
        (filtered ? (
          <EmptyState icon="filter" title="Nothing matches these filters" description="Try a wider date range or fewer filters. New emails that match will appear here on their own." action={<Link href="/activity">Clear filters</Link>} />
        ) : (
          <EmptyState title="Nothing yet" description="Every email the app looks at will be listed here, with what it did and why. Send a test email from the Sandbox inbox to see it work." action={<LinkButton href="/sandbox">Open the Sandbox inbox</LinkButton>} />
        ))}

      <div className={density === "compact" ? "act-compact" : undefined}>
        <Stack gap={5}>
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <h2 className="act-day">
                {group.label} <span style={{ fontWeight: 400 }}>· {group.rows.length}</span>
              </h2>
              <ul className="act-list">
                {group.rows.map((row) => (
                  <ActivityRowItem key={row.id} row={row} open={open.has(row.id)} onToggle={() => toggle(row.id)} onChanged={feed.refresh} timeOnly />
                ))}
              </ul>
            </section>
          ))}
        </Stack>
      </div>

      {feed.error && (
        <Alert tone="bad" title="Could not load more">
          {feed.error}
        </Alert>
      )}
      {feed.hasMore && (
        <Row justify="center">
          <Button loading={feed.loadingMore} onClick={feed.loadMore}>
            Show older emails
          </Button>
        </Row>
      )}
      {feed.loadingMore && <Spinner label="Loading older emails" size="sm" />}
    </Stack>
  );
}
