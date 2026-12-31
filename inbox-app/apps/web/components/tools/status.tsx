// Small server-safe pieces shared by the connected-tools screens.
import type { ReactNode } from "react";
import type { CallStatus, ConnectionStatus, Definition, DeliveryStatus, Webhook } from "@app/db";
import { cleanText } from "@app/core";
import { Badge, DateTime, type Tone } from "@/components/ui";

/** A state on one line, so a narrow column cannot break it in two. */
const State = ({ words: [tone, text] }: { words: [Tone, string] }) => <span style={{ display: "inline-flex", verticalAlign: "middle", whiteSpace: "nowrap" }}><Badge tone={tone}>{text}</Badge></span>;

const CONNECTION: Record<ConnectionStatus, [Tone, string]> = { checking: ["info", "Checking"], ready: ["good", "Connected"], failed: ["bad", "Not working"], paused: ["neutral", "Paused"] };
export const ConnectionBadge = ({ status }: { status: ConnectionStatus }) => <State words={CONNECTION[status]} />;

const TOOL: Record<Definition["state"], [Tone, string]> = { new: ["neutral", "Not allowed"], allowed: ["good", "Allowed"], changed: ["bad", "Changed, look again"], gone: ["neutral", "No longer there"] };
export const ToolBadge = ({ state }: { state: Definition["state"] }) => <State words={TOOL[state]} />;

export const CALL_WORDS: Record<CallStatus, [Tone, string]> = {
  waiting: ["warn", "Waiting for you"], blocked: ["bad", "Cannot be sent"], approved: ["info", "Approved"], sending: ["info", "Sending"], done: ["good", "Done"], tool_error: ["bad", "The tool said no"], failed: ["bad", "Not sent"], unknown: ["bad", "Unclear"], rejected: ["neutral", "Rejected"],
};
export const CallBadge = ({ status }: { status: CallStatus }) => <State words={CALL_WORDS[status]} />;

export const DELIVERY_WORDS: Record<DeliveryStatus, [Tone, string]> = { queued: ["info", "Waiting"], sending: ["info", "Sending"], delivered: ["good", "Delivered"], failed: ["bad", "Given up"], cancelled: ["neutral", "Dropped"] };
export const DeliveryBadge = ({ status }: { status: DeliveryStatus }) => <State words={DELIVERY_WORDS[status]} />;

export const WebhookBadge = ({ webhook }: { webhook: Pick<Webhook, "status" | "pausedBy"> }) => <Badge tone={webhook.status === "active" ? "good" : webhook.pausedBy === "failures" ? "bad" : "neutral"}>{webhook.status === "active" ? "On" : webhook.pausedBy === "failures" ? "Stopped after failures" : "Paused"}</Badge>;

export const SampleBadge = ({ sample }: { sample: boolean }) => (sample ? <Badge tone="accent" icon="flask">Sample</Badge> : null);

/** An email's subject or sender beside the app's own words: without the characters that hide text or turn what follows around. */
export const subjectText = (subject: string) => `“${cleanText(subject, 300).trim() || "(no subject)"}”`;
export const senderText = (from: string) => cleanText(from, 254);

/** Words written by somebody else, set apart from the app's own. Always plain text. */
export const TheirWords = ({ children }: { children: ReactNode }) => (
  <blockquote style={{ margin: 0, paddingLeft: "var(--s-3)", borderLeft: "3px solid var(--line)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{children}</blockquote>
);

/** A cell whose text may be long and unbroken. */
export const Wrap = ({ children, min = 140 }: { children: ReactNode; min?: number }) => <div style={{ minWidth: min, overflowWrap: "anywhere" }}>{children}</div>;
/** A time in a table, on one line. */
export const When = ({ at }: { at: Date }) => <span style={{ whiteSpace: "nowrap" }}><DateTime value={at} /></span>;
export const protocolWords = (protocol: string | null) => (protocol ? `Model Context Protocol ${protocol}` : "Not known yet");
export const took = (ms: number | null) => (ms === null ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
