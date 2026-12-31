"use client";

import type { Presence as Here } from "@app/db";
import { useEffect, useState } from "react";
import { Alert, apiRequest, Badge, LinkButton, Row } from "@/components/ui";
import { onlyLooking } from "./role";
import { teamThreadHref } from "./text";

type Answer = { alone?: boolean; others: Here[]; assignee: string | null; comments: number };
const EVERY_MS = 15_000;

/** Tells the server what this screen is doing with a conversation and keeps hearing who else is there. Stops for good when there is no team, or for someone who only looks. */
function usePresence(threadId: string | null, doing: "reading" | "replying"): Answer | null {
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    setAnswer(null);
    if (!threadId || onlyLooking()) return;
    const url = `/api/team/conversations/${encodeURIComponent(threadId)}/presence`;
    let stopped = false;
    let present = false;
    const ping = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      const result = await apiRequest<Answer>(url, { body: { doing } });
      if (stopped) return;
      if (!result.ok || result.data.alone) return void (stopped = true);
      present = true;
      setAnswer(result.data);
    };
    const leave = () => { if (present) void fetch(url, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ doing: null }) }).catch(() => {}); };
    void ping();
    const timer = setInterval(ping, EVERY_MS);
    document.addEventListener("visibilitychange", ping);
    window.addEventListener("pagehide", leave);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [threadId, doing]);
  return answer;
}

const names = (people: Here[]) => people.map((person) => person.name).join(" and ");

/** Above the composer, and on the team's page of a conversation: someone else is answering the same conversation, or it is somebody's. Shows nothing otherwise. */
export function ReplyingWarning({ threadId, doing = "replying" }: { threadId: string; /** What this screen itself is doing. */ doing?: "reading" | "replying" }) {
  const answer = usePresence(threadId, doing);
  const replying = answer?.others.filter((person) => person.doing === "replying") ?? [];
  if (replying.length > 0) return <Alert tone="warn" title={`${names(replying)} ${replying.length === 1 ? "is" : "are"} replying to this right now`} actions={doing === "replying" && <LinkButton size="sm" href={teamThreadHref(threadId)}>Team view</LinkButton>}>Two answers to one email look careless. Agree on who sends it.</Alert>;
  if (doing === "replying" && answer?.assignee) return <Alert tone="info" title={`This conversation is assigned to ${answer.assignee}`} actions={<LinkButton size="sm" href={teamThreadHref(threadId)}>Team view</LinkButton>}>You can still answer it.</Alert>;
  return null;
}

/** In the reading pane: who has the conversation, who else is there, and the way to the team's comments. Nothing for a mailbox with one person. */
export function TeamBar({ threadId }: { threadId: string }) {
  const answer = usePresence(threadId, "reading");
  if (!answer) return null;
  const replying = answer.others.filter((person) => person.doing === "replying");
  const reading = answer.others.filter((person) => person.doing === "reading");
  return (
    <Row gap={2}>
      <LinkButton size="sm" icon="users" href={teamThreadHref(threadId)}>{answer.comments ? `Team (${answer.comments})` : "Team"}</LinkButton>
      {answer.assignee && <Badge icon="user">{answer.assignee}</Badge>}
      {replying.length > 0 && <Badge tone="warn" icon="edit">{names(replying)} replying now</Badge>}
      {reading.length > 0 && <Badge tone="neutral" icon="eye">{names(reading)} reading</Badge>}
    </Row>
  );
}
