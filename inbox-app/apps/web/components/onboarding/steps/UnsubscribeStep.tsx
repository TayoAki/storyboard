"use client";

import { useState } from "react";
import { ScenePlayer } from "@/components/film/ScenePlayer";
import { Alert, Button, Checkbox, useApi } from "@/components/ui";
import { Centred, Continue, type Heading } from "./Frame";

export type Unread = { id: string; name: string; emails: number; read: number | null };

/** The senders that are hardly read, ticked and ready to stop. With none to show, it only tells what the app can do. */
export function UnsubscribeStep({ heading, senders, onNext }: { heading: Heading; senders: Unread[]; onNext: () => void }) {
  const api = useApi();
  const [off, setOff] = useState<Set<string>>(new Set());
  const [stopped, setStopped] = useState(0);
  const chosen = senders.filter((sender) => !off.has(sender.id));

  async function stop() {
    const result = await api.run("/api/senders/unsubscribe", { body: { ids: chosen.map((sender) => sender.id) }, refresh: false });
    if (result.ok) setStopped(chosen.length);
  }
  if (senders.length === 0 || stopped > 0) {
    return (
      <Centred heading={heading} art={<ScenePlayer scene="unsubscribe" />}
        title={stopped > 0 ? `${stopped} fewer ${stopped === 1 ? "sender" : "senders"} to skip past` : "Stop mail you never read"}
        text={stopped > 0 ? "The app is asking them to take you off their lists. Changed your mind? You find them all under Bulk unsubscribe." : "See who writes the most and whom you never open, then stop them in one press."}>
        <Continue onClick={onNext} />
      </Centred>
    );
  }
  return (
    <Centred heading={heading} icon="mail" title="You never read these" text="Shall the app unsubscribe you? It asks each sender for you. Untick anyone you want to keep.">
      <ul className="ob-unread">
        {senders.map((sender) => (
          <li key={sender.id}>
            <Checkbox checked={!off.has(sender.id)} disabled={api.busy} label={<><strong>{sender.name}</strong><span>{sender.emails} {sender.emails === 1 ? "email" : "emails"}{sender.read === null ? "" : `, ${sender.read} read`}</span></>}
              onChange={(event) => setOff((now) => { const next = new Set(now); if (event.target.checked) next.delete(sender.id); else next.add(sender.id); return next; })} />
          </li>
        ))}
      </ul>
      {api.error && <Alert tone="bad" title="That did not work">{api.error}</Alert>}
      {chosen.length > 0 && <Button variant="primary" size="lg" className="ob-go" loading={api.busy} onClick={() => void stop()}>Unsubscribe from {chosen.length}</Button>}
      <Button variant="ghost" onClick={onNext}>{chosen.length > 0 ? "Not now" : "Keep them all"}</Button>
    </Centred>
  );
}
