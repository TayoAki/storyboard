"use client";

import type { TeamComment } from "@app/db";
import { useEffect, useState } from "react";
import { apiRequest, Avatar, Badge, Button, Card, EmptyState, Field, FormActions, Grow, MultiSelect, RelativeTime, Row, Stack, Textarea, useApi, useConfirm, useToast } from "@/components/ui";
import type { Colleague } from "./MemberActions";

const TEXT = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 } as const;

function CommentForm({ initial, colleagues, busy, error, submitLabel, onSubmit, onCancel }: {
  initial?: TeamComment; colleagues: Colleague[]; busy: boolean; error: string | null; submitLabel: string; onSubmit: (body: string, mentions: string[]) => Promise<boolean>; onCancel?: () => void;
}) {
  const [body, setBody] = useState(initial?.body ?? "");
  const [mentions, setMentions] = useState<string[]>(initial?.mentions.map((person) => person.userId) ?? []);
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if (await onSubmit(body, mentions)) { setBody(""); setMentions([]); } }}>
      <Stack gap={3}>
        <Field label={initial ? "Your comment" : "Add a comment"} hint="Only your team sees this. It is never part of an email."><Textarea rows={3} maxLength={4000} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
        {colleagues.length > 0 && <Field label="Mention" optional hint="They find it under “For you”."><MultiSelect label="People" options={colleagues.map((person) => ({ value: person.id, label: person.name }))} value={mentions} onChange={setMentions} placeholder="Nobody" /></Field>}
        <FormActions error={error}><Button type="submit" variant="primary" loading={busy} disabled={!body.trim()}>{submitLabel}</Button>{onCancel && <Button onClick={onCancel}>Cancel</Button>}</FormActions>
      </Stack>
    </form>
  );
}

export function Comments({ threadId, comments, colleagues, me }: { threadId: string; comments: TeamComment[]; colleagues: Colleague[]; me: { id: string; canAct: boolean; admin: boolean } }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const others = colleagues.filter((person) => person.id !== me.id);
  const mentioned = comments.some((comment) => comment.mentions.some((person) => person.userId === me.id));
  // Opening the conversation is reading what was said to you there.
  useEffect(() => { if (mentioned) void apiRequest("/api/team/mentions/seen", { body: { threadId } }); }, [mentioned, threadId]);
  const send = async (url: string, method: "POST" | "PATCH", body: string, mentions: string[]) => (await api.run(url, { method, body: { body, mentions } })).ok;
  return (
    <Card title="Team comments" description="Internal. Not visible to anyone outside the team.">
      <Stack gap={4}>
        {comments.length === 0 && <EmptyState compact icon="edit" title="No comments yet" />}
        {comments.map((comment) => (
          <Row key={comment.id} align="start" gap={3} nowrap id={comment.id}>
            <Avatar name={comment.authorName} size={28} />
            <Grow style={{ minWidth: 0 }}>
              <Row gap={2}><strong style={{ overflowWrap: "anywhere" }}>{comment.authorName}</strong><span className="ui-muted"><RelativeTime value={comment.createdAt} />{comment.editedAt && !comment.deleted ? ", edited" : ""}</span></Row>
              {comment.deleted ? <p className="ui-muted" style={TEXT}>This comment was deleted.</p> : editing === comment.id ? (
                <CommentForm initial={comment} colleagues={others} busy={api.busy} error={api.error} submitLabel="Save" onCancel={() => setEditing(null)} onSubmit={async (body, mentions) => { const ok = await send(`/api/team/comments/${comment.id}`, "PATCH", body, mentions); if (ok) setEditing(null); return false; }} />
              ) : (
                <>
                  <p style={TEXT}>{comment.body}</p>
                  {comment.mentions.length > 0 && <Row gap={1} style={{ marginTop: "var(--s-1)" }}>{comment.mentions.map((person) => <Badge key={person.userId} tone={person.userId === me.id ? "accent" : "neutral"} icon="user">{person.name}</Badge>)}</Row>}
                  {me.canAct && (comment.authorId === me.id || me.admin) && (
                    <Row gap={1} style={{ marginTop: "var(--s-1)" }}>
                      {comment.authorId === me.id && <Button size="sm" variant="ghost" onClick={() => setEditing(comment.id)}>Edit</Button>}
                      <Button size="sm" variant="ghost" onClick={async () => {
                        if (!(await confirm({ title: "Delete this comment?", message: "The words are removed for good. That there was a comment stays visible.", confirmLabel: "Delete", danger: true }))) return;
                        const result = await api.run(`/api/team/comments/${comment.id}`, { method: "DELETE" });
                        if (!result.ok) toast.error("Not deleted", result.error);
                      }}>Delete</Button>
                    </Row>
                  )}
                </>
              )}
            </Grow>
          </Row>
        ))}
        {me.canAct && editing === null && <CommentForm colleagues={others} busy={api.busy} error={api.error} submitLabel="Comment" onSubmit={(body, mentions) => send(`/api/team/conversations/${encodeURIComponent(threadId)}/comments`, "POST", body, mentions)} />}
      </Stack>
    </Card>
  );
}
