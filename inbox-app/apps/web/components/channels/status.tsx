// What a channel's state is called on every screen. Server-safe.
import type { Channel } from "@app/db";
import { Badge, type Tone } from "@/components/ui";

export const KIND_NAME = { slack: "Slack", telegram: "Telegram", push: "Phones and computers" } as const;

export function ChannelStatus({ channel }: { channel: Pick<Channel, "status" | "pausedBy"> }) {
  if (channel.status === "active") return <Badge tone="good" icon="check">Working</Badge>;
  if (channel.status === "linking") return <Badge tone="warn" icon="clock">Not linked yet</Badge>;
  return channel.pausedBy === "failures" ? <Badge tone="bad" icon="alert">Paused after failures</Badge> : <Badge icon="clock">Paused by you</Badge>;
}

export const DELIVERY: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Waiting", tone: "info" },
  sending: { label: "Sending", tone: "info" },
  sent: { label: "Sent", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  unknown: { label: "May have been sent", tone: "warn" },
  cancelled: { label: "Not sent", tone: "neutral" },
};

export function DeliveryBadge({ status }: { status: string }) {
  const known = DELIVERY[status];
  return <Badge tone={known?.tone ?? "neutral"}>{known?.label ?? status}</Badge>;
}
