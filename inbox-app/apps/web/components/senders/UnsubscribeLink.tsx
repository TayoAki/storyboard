"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button, Grow, Icon, LinkButton, Row } from "@/components/ui";
import { displayName, type SenderRow } from "./types";
import type { SenderActions } from "./useSenderActions";

const PAGE = { target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer", iconEnd: "external" } as const;

/**
 * Unsubscribing in one press. Where the sender can be asked, the app asks.
 * Where there is only a page, the person's own click opens it in a new tab
 * that is told nothing about this app; the app itself never opens it.
 */
export function UnsubscribeButton({ sender, actions, archiveOld, size, variant = "primary" }: { sender: SenderRow; actions: SenderActions; archiveOld: boolean; size?: "sm" | "md"; variant?: "primary" | "secondary" }) {
  if (sender.unsubscribeWay === "none") return null;
  if (sender.unsubscribeWay === "page") {
    return (
      <LinkButton {...PAGE} href={sender.unsubscribeUrl!} variant={variant} size={size} data-do="unsubscribe" title={`Opens ${sender.unsubscribeHost} in a new tab`} onClick={() => void actions.unsubscribed(sender, archiveOld)}>
        Unsubscribe
      </LinkButton>
    );
  }
  return <Button variant={variant} size={size} data-do="unsubscribe" onClick={() => void actions.unsubscribe([sender], archiveOld)}>Unsubscribe</Button>;
}

/** The senders who cannot be asked by the app: a short list to go through, each gone after one press. */
export function NeedsYou({ senders, actions }: { senders: SenderRow[]; actions: SenderActions }) {
  const router = useRouter();
  const asking = senders.some((sender) => sender.unsubscribeState === "asking");
  // While the worker is asking, reload so that whoever said no shows up here.
  useEffect(() => {
    if (!asking) return;
    const timer = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(timer);
  }, [asking, router]);

  const left = senders.filter((sender) => sender.unsubscribeState === "needs_you" && !sender.blocked);
  if (left.length === 0) return null;
  return (
    <section className="bulk-left" aria-labelledby="bulk-left">
      <h2 id="bulk-left"><Icon name="alert" size={16} />{left.length === 1 ? "1 sender needs you to finish" : `${left.length} senders need you to finish`}</h2>
      <ul>
        {left.map((sender) => (
          <li key={sender.id}>
            <Grow style={{ flexBasis: 200 }}>
              <strong>{displayName(sender)}</strong>
              <div className="ui-muted">{sender.unsubscribeNote ?? "They have only a page for it."}</div>
            </Grow>
            <Row gap={2}>
              {sender.unsubscribeHost && <LinkButton {...PAGE} href={sender.unsubscribeUrl!} size="sm" title={`Opens ${sender.unsubscribeHost} in a new tab`} onClick={() => void actions.act([sender], "unsubscribe")}>Open their page</LinkButton>}
              <Button size="sm" variant="ghost" onClick={() => void actions.act([sender], "block")}>Stop seeing them instead</Button>
            </Row>
          </li>
        ))}
      </ul>
    </section>
  );
}
