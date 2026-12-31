"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, DescriptionList, RelativeTime, Row, Skeleton, Stack } from "@/components/ui";
import { number } from "./shared";

type Health = { ok: boolean; error?: string; queue?: { queued: number; running: number; dead: number; oldest_queued_seconds: number } };

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round(seconds / 3600)} hours`;
}

export function AboutPanel({ about }: { about: { version: string; node: string; migrations: number; latestMigration: string | null; environment: string } }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const check = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      setHealth((await response.json()) as Health);
    } catch {
      setHealth({ ok: false, error: "The health check could not be reached." });
    }
    setCheckedAt(Date.now());
    setLoading(false);
  }, []);
  useEffect(() => void check(), [check]);

  const queue = health?.queue;
  // A job waiting more than a few seconds means nothing is taking jobs (the worker checks twice a second).
  const stuck = Boolean(queue && queue.queued > 0 && queue.oldest_queued_seconds > 10 && queue.running === 0);

  return (
    <Stack gap={5}>
      <Card
        title="Health"
        actions={
          <Button size="sm" icon="refresh" loading={loading} onClick={check}>
            Check again
          </Button>
        }
      >
        {!health ? (
          <Skeleton lines={4} />
        ) : !health.ok ? (
          <Stack gap={2}>
            <Row>
              <Badge tone="bad" icon="x-circle">
                Database not reachable
              </Badge>
            </Row>
            <p style={{ margin: 0 }}>{health.error}</p>
          </Stack>
        ) : (
          <Stack gap={3}>
            <DescriptionList
              items={[
                { term: "Database", detail: <Badge tone="good" icon="check">Reachable</Badge> },
                {
                  term: "Mail worker",
                  detail: stuck ? (
                    <Badge tone="warn" icon="alert">
                      Not taking jobs
                    </Badge>
                  ) : queue && queue.running > 0 ? (
                    <Badge tone="good" icon="check">
                      Working
                    </Badge>
                  ) : (
                    <Badge tone="neutral">Nothing waiting</Badge>
                  ),
                },
                { term: "Emails waiting to be processed", detail: number(queue?.queued ?? 0) },
                { term: "Being processed", detail: number(queue?.running ?? 0) },
                { term: "Longest wait", detail: queue && queue.queued > 0 ? duration(queue.oldest_queued_seconds) : "None" },
                { term: "Gave up after retries", detail: number(queue?.dead ?? 0) },
              ]}
            />
            {stuck && (
              <p style={{ margin: 0 }}>
                Emails are waiting and nothing is picking them up. Start the mail worker with <code>pnpm dev:worker</code> in the app’s folder.
              </p>
            )}
            {!stuck && queue && queue.queued === 0 && queue.running === 0 && (
              <p className="ui-muted" style={{ margin: 0 }}>
                With nothing waiting, this check cannot tell whether the mail worker is running. It shows a problem only when emails are waiting.
              </p>
            )}
            {checkedAt && (
              <span className="ui-muted">
                Checked <RelativeTime value={checkedAt} />
              </span>
            )}
          </Stack>
        )}
      </Card>

      <Card title="This app">
        <DescriptionList
          items={[
            { term: "Version", detail: about.version },
            { term: "Mode", detail: about.environment },
            { term: "Database updates applied", detail: about.latestMigration ? `${about.migrations} (latest: ${about.latestMigration})` : String(about.migrations) },
            { term: "Node.js", detail: about.node },
          ]}
        />
      </Card>
    </Stack>
  );
}
