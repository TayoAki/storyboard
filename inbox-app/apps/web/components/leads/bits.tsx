import type { EnrollmentView, SequenceSend } from "@app/db";
import { Badge, type Tone } from "@/components/ui";

/** Small pieces of the leads and sequences screens. No state, so they work on the server too. */

const PERSON: Record<string, [string, Tone]> = { active: ["Waiting for the next step", "info"], drafted: ["Draft for you", "warn"], held: ["Needs your answer", "bad"], finished: ["Finished", "good"] };
const STOP: Record<string, [string, Tone]> = {
  reply: ["Replied", "good"], bounce: ["Email came back", "bad"], unsubscribe: ["Asked to stop", "warn"], do_not_contact: ["Do not contact", "warn"], wrote: ["You wrote yourself", "neutral"], user: ["Taken out", "neutral"], closed: ["Lead closed", "neutral"], merged: ["Merged", "neutral"], archived: ["Archived", "neutral"], draft_gone: ["Draft deleted", "neutral"],
};
export function EnrollmentBadge({ person }: { person: Pick<EnrollmentView, "status" | "stopCode"> & { sequenceStatus?: string } }) {
  const [text, tone] = person.status === "stopped" ? (STOP[person.stopCode ?? ""] ?? ["Stopped", "neutral" as Tone]) : person.status === "active" && person.sequenceStatus === "paused" ? ["Paused", "neutral" as Tone] : PERSON[person.status]!;
  return <Badge tone={tone}>{text}</Badge>;
}

const SEND: Record<string, [string, Tone]> = {
  saving: ["Being written", "neutral"], ready: ["About to be sent", "neutral"], drafted: ["Draft for you", "warn"], sending: ["Being sent", "info"], sent: ["Sent by itself", "good"], sent_by_user: ["Sent by you", "good"], failed: ["Failed", "bad"], unknown: ["May have been sent", "bad"], dropped: ["Not needed", "neutral"], not_sent: ["Did not go out", "neutral"], skipped: ["Skipped", "neutral"],
};
export const SendBadge = ({ send }: { send: Pick<SequenceSend, "status"> }) => <Badge tone={SEND[send.status]?.[1]}>{SEND[send.status]?.[0] ?? send.status}</Badge>;

export const SEQUENCE_STATUS: Record<string, [string, Tone]> = { active: ["On", "good"], paused: ["Paused", "warn"], archived: ["Archived", "neutral"] };
export const SequenceBadge = ({ status }: { status: string }) => <Badge tone={SEQUENCE_STATUS[status]?.[1]}>{SEQUENCE_STATUS[status]?.[0] ?? status}</Badge>;
