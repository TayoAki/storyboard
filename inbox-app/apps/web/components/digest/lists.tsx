// Server-safe lists for the digest screens.
import { formatDay } from "@app/core";
import type { DigestItem, DigestRow } from "@app/db";
import Link from "next/link";
import { Badge, Card, DateTime, Grow, Row, Stack } from "@/components/ui";
import { PutBackButton } from "./controls";
import { DigestStatus } from "./DigestView";

/** Saved emails under the rule that saved them. `canTakeOut` adds the undo button. */
export function ItemsByRule({ items, canTakeOut }: { items: (DigestItem & { removed?: boolean })[]; canTakeOut?: boolean }) {
  const groups = new Map<string, (DigestItem & { removed?: boolean })[]>();
  for (const item of items) groups.set(item.ruleName, [...(groups.get(item.ruleName) ?? []), item]);
  return (
    <Stack gap={4}>
      {[...groups].map(([rule, list]) => (
        <section key={rule} aria-label={rule}>
          <strong>{rule}</strong> <span className="ui-muted">{list.length} {list.length === 1 ? "email" : "emails"}</span>
          <ul style={{ listStyle: "none", margin: "var(--s-2) 0 0", padding: 0, display: "grid", gap: "var(--s-2)" }}>
            {list.map((item) => (
              <Row as="li" key={item.id} gap={3}>
                <Grow style={{ flexBasis: 220, overflowWrap: "anywhere" }}>
                  <Link href={`/activity/${item.decisionId}`}>{item.subject || "(no subject)"}</Link> {item.removed && <Badge>Taken out</Badge>}
                  <div className="ui-muted">
                    {item.from} · saved <DateTime value={item.addedAt} />
                  </div>
                </Grow>
                {canTakeOut && <PutBackButton actionId={item.actionId} subject={item.subject} />}
              </Row>
            ))}
          </ul>
        </section>
      ))}
    </Stack>
  );
}

export function RunList({ runs, showName }: { runs: DigestRow[]; showName?: boolean }) {
  return (
    <Stack gap={3}>
      {runs.map((run) => (
        <Card key={run.id}>
          <Row align="start" gap={3}>
            <Grow style={{ flexBasis: 260, overflowWrap: "anywhere" }}>
              <Link href={`/digest/history/${run.id}`}>
                <strong>{run.subject ?? `${run.digest_name ?? "Digest"} for ${formatDay(run.day)}`}</strong>
              </Link>
              <div className="ui-muted">
                {showName && run.digest_name ? `${run.digest_name} · ` : ""}
                {run.kind === "test" ? "Test" : `For ${formatDay(run.day)}`} · to {run.recipient} · <DateTime value={run.sent_at ?? run.created_at} />
              </div>
              {run.note && <div className="ui-muted">{run.note}</div>}
            </Grow>
            <Row gap={2}>
              {run.kind === "test" && <Badge>Test</Badge>}
              <DigestStatus status={run.status} />
            </Row>
          </Row>
        </Card>
      ))}
    </Stack>
  );
}
