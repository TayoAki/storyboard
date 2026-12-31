"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, DateTime, Divider, Grow, Row, Stack, Switch, useApi, useToast } from "@/components/ui";
import { isLive, plural, RUN_SCOPE, RUN_STATUS } from "./text";
import type { CategoryRun } from "@app/db";

type Run = Omit<CategoryRun, "createdAt" | "finishedAt"> & { createdAt: Date | string; finishedAt: Date | string | null };

/** Sorting with AI: start a run, let new senders be sorted by themselves, and the latest runs. */
export function SortPanel({ uncategorised, autoNew, runs }: { uncategorised: number; autoNew: boolean; runs: Run[] }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [auto, setAuto] = useState(autoNew);
  const live = runs.find((run) => isLive(run.status));

  async function start() {
    const result = await api.run<{ id: string }>("/api/categories/runs", { body: { scope: "uncategorised" } });
    if (result.ok) router.push(`/categories/run/${result.data.id}`);
    else toast.error("Could not start sorting", result.error);
  }
  async function toggle(on: boolean) {
    setAuto(on);
    const result = await api.run("/api/categories/settings", { method: "PUT", body: { autoNew: on } });
    if (result.ok) return;
    setAuto(!on);
    toast.error("Could not save", result.error);
  }

  return (
    <Card title="Sort senders with AI" description="The AI sees each sender's name, address and up to five recent subjects, never the emails themselves. It picks only from your categories and never changes what you or your rules chose.">
      <Stack gap={4}>
        <Row gap={3}>
          <Grow style={{ flexBasis: 220 }}>{uncategorised === 0 ? "Every sender has a category or was left without one by you." : `${plural(uncategorised, "sender")} without a category.`}</Grow>
          {live ? <Link href={`/categories/run/${live.id}`}>Sorting now, see progress</Link> : <Button variant="primary" icon="zap" disabled={uncategorised === 0} loading={api.busy} onClick={start}>Sort them</Button>}
        </Row>
        <Switch label="Sort new senders by themselves" hint="A few minutes after someone writes for the first time. When the AI is unsure, you get a suggestion instead." checked={auto} onChange={(event) => void toggle(event.target.checked)} />
        {runs.length > 0 && (
          <>
            <Divider />
            <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Latest runs">
              {runs.map((run) => (
                <li key={run.id}>
                  <Row gap={2}>
                    <Badge tone={RUN_STATUS[run.status].tone}>{RUN_STATUS[run.status].text}</Badge>
                    <Grow style={{ flexBasis: 200 }}>
                      <Link href={`/categories/run/${run.id}`}>{RUN_SCOPE[run.scope]}</Link>
                      <div className="ui-muted">{run.counts.assigned} sorted, {run.counts.suggested} suggested, of {run.total}</div>
                    </Grow>
                    <span className="ui-muted"><DateTime value={run.createdAt} /></span>
                  </Row>
                </li>
              ))}
            </Stack>
          </>
        )}
      </Stack>
    </Card>
  );
}
