"use client";

import { useEffect, useState } from "react";
import { apiRequest, Button, Drawer, ErrorState, LinkButton, Row, Skeleton, Stack } from "@/components/ui";
import { CategoryPicker, type Choice } from "@/components/categories/CategoryPicker";
import { SenderBadges } from "./SenderBadges";
import { displayName, type DetailData, type SenderRow } from "./types";
import { SenderActivity, SenderButtons, SenderFacts } from "./SenderParts";
import type { SenderActions } from "./useSenderActions";

/** A quick look at one sender without leaving the list. Their own page (/senders/[id]) has the same and more. */
export function SenderDrawer({ sender, categories, onClose, actions, onUnsubscribe }: { sender: SenderRow | null; categories: Choice[]; onClose: () => void; actions: SenderActions; onUnsubscribe: (sender: SenderRow) => void }) {
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const id = sender?.id;

  useEffect(() => {
    if (!id) return;
    let current = true;
    setDetail(null);
    setError(null);
    apiRequest<DetailData>(`/api/senders/${id}`, { method: "GET" }).then((result) => {
      if (!current) return;
      if (result.ok) setDetail(result.data);
      else setError(result.error);
    });
    return () => {
      current = false;
    };
  }, [id, attempt]);

  if (!sender) return null;

  return (
    <Drawer open onClose={onClose} title={displayName(sender)} description={sender.name ? sender.email : `From ${sender.domain}`}>
      <Stack gap={5}>
        <Stack gap={3}>
          <SenderBadges sender={sender} />
          {sender.suggestion && <div className="ui-muted">{sender.suggestion.reasons.join(" · ")}</div>}
          <SenderButtons sender={sender} actions={actions} onUnsubscribe={() => onUnsubscribe(sender)} />
          <CategoryPicker key={sender.id} sender={sender} categories={categories} />
          <Row><LinkButton size="sm" href={`/senders/${sender.id}`} iconEnd="arrow-right">Open their page</LinkButton></Row>
        </Stack>

        <SenderFacts sender={sender} />

        {error && <ErrorState compact message={error} action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />}
        {!detail && !error && <Skeleton lines={6} />}
        {detail && (
          <SenderActivity sender={sender} detail={detail} />
        )}
      </Stack>
    </Drawer>
  );
}
