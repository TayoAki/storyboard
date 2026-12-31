"use client";

import { composeFollowUp, dayLabel, meetingHref } from "@app/core";
import type { ActionItem, Decision, MeetingFollowUp, MeetingNote, MeetingWho } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Badge, Button, Card, Checkbox, DateTime, Field, FormActions, Input, LinkButton, Row, Stack, TagInput, Textarea, useApi, useToast } from "@/components/ui";
import styles from "./meetings.module.css";

type Props = { meetingRef: string; title: string; day: string; people: MeetingWho[]; decisions: Decision[]; actions: ActionItem[]; notes: MeetingNote[]; signOff: string };

/**
 * The follow-up email. It is put together from what the person wrote down for
 * the meeting and ticks here, and can be changed freely. Nobody is chosen in
 * advance, and nothing from the preparation or from any email is offered.
 */
export function FollowUpForm({ meetingRef, title, day, people, decisions, actions, notes, signOff }: Props) {
  const api = useApi();
  const toast = useToast();
  const [to, setTo] = useState<string[]>([]);
  const [others, setOthers] = useState<string[]>([]);
  const standing = decisions.filter((one) => !one.reversedAt);
  const [picked, setPicked] = useState(() => new Set([...standing.map((one) => one.id), ...actions.map((one) => one.id)]));
  const write = (chosen: Set<string>) => composeFollowUp({
    title, day: dayLabel(day), signOff,
    decisions: standing.filter((one) => chosen.has(one.id)).map((one) => one.text),
    actions: actions.filter((one) => chosen.has(one.id)).map((one) => ({ text: one.text, owner: one.ownerName || one.ownerEmail || signOff || "Me", due: one.dueOn })),
    notes: notes.filter((one) => chosen.has(one.id)).map((one) => one.body),
  });
  const [text, setText] = useState(() => write(picked));
  const [edited, setEdited] = useState(false);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
    if (!edited) setText(write(next));
  };
  const pick = (id: string, label: React.ReactNode) => <Checkbox key={id} label={label} checked={picked.has(id)} onChange={(event) => toggle(id, event.target.checked)} />;
  const recipients = [...to, ...others.filter((one) => !to.includes(one))];
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(`/api${meetingHref(meetingRef, "follow-up")}`, { body: { to: recipients, cc: [], subject: text.subject, body: text.body } });
      if (result.ok) toast.success("Saving the draft", "Open it below to read it once more and send it.");
    }}>
      <Stack gap={5}>
        <Card title="Who gets it" description="Nobody is chosen for you. Everyone you choose sees the others.">
          <Stack gap={3}>
            {people.map((person) => <Checkbox key={person.email} label={person.name ? `${person.name} (${person.email})` : person.email} checked={to.includes(person.email)} onChange={(event) => setTo(event.target.checked ? [...to, person.email] : to.filter((one) => one !== person.email))} />)}
            <Field label="Other addresses" optional><TagInput value={others} onChange={setOthers} placeholder="name@example.com" /></Field>
          </Stack>
        </Card>
        <Card title="What goes in it" description="Only what you wrote down for this meeting. The preparation is private and is never offered here.">
          <Stack gap={3}>
            {standing.length + actions.length + notes.length === 0 && <span className="ui-muted">Nothing is written down yet. You can still write the email yourself, or <Link href={meetingHref(meetingRef)}>add decisions and action items</Link> first.</span>}
            {standing.map((one) => pick(one.id, <>{one.text} <span className="ui-muted">decision</span></>))}
            {actions.map((one) => pick(one.id, <>{one.text} <span className="ui-muted">action item for {one.ownerName || one.ownerEmail || "me"}</span></>))}
            {notes.map((one) => pick(one.id, <><span className="ui-muted">Whole note:</span> {one.body.length > 140 ? `${one.body.slice(0, 140)}…` : one.body}</>))}
            {notes.length > 0 && <span className="ui-muted">Notes are left out until you tick them. Read them first: they may say things meant only for you.</span>}
            {edited && <Row><span className="ui-muted">You changed the text, so ticking does not change it any more.</span><Button size="sm" icon="refresh" onClick={() => { setText(write(picked)); setEdited(false); }}>Write it again from the ticks</Button></Row>}
          </Stack>
        </Card>
        <Card title="The email">
          <Stack gap={4}>
            <Field label="Subject"><Input value={text.subject} maxLength={300} onChange={(event) => { setText({ ...text, subject: event.target.value }); setEdited(true); }} /></Field>
            <Field label="Message"><Textarea rows={16} value={text.body} onChange={(event) => { setText({ ...text, body: event.target.value }); setEdited(true); }} /></Field>
            <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy} disabled={recipients.length === 0 || !text.body.trim()}>Save as a draft</Button><span className="ui-muted">{recipients.length === 0 ? "Choose who gets it first." : "Nothing is sent now."}</span></FormActions>
          </Stack>
        </Card>
      </Stack>
    </form>
  );
}

export function FollowUps({ followUps, back }: { followUps: MeetingFollowUp[]; back: string }) {
  if (followUps.length === 0) return null;
  const waiting = followUps.some((one) => one.draft?.status === "queued" || one.draft?.status === "working");
  return (
    <Card title="Drafts made from this meeting">
      {waiting && <AutoRefresh seconds={2} />}
      <ul className={styles.lines}>
        {followUps.map((one) => (
          <li key={one.id}>
            <Row>
              <strong>{one.subject}</strong>
              {!one.draft ? <Badge>Not known any more</Badge> : one.draft.status === "done" ? <LinkButton size="sm" icon="edit" href={`/mail/compose?draft=${encodeURIComponent(one.draft.draftId!)}&returnTo=${encodeURIComponent(back)}`}>Open the draft</LinkButton> : one.draft.status === "failed" ? <Badge tone="bad">Not saved</Badge> : <Badge tone="info">Saving</Badge>}
            </Row>
            <div className="ui-muted">To {one.recipients.join(", ")}, <DateTime value={one.createdAt} /></div>
            {one.draft?.status === "failed" && <Alert tone="bad">{one.draft.error ?? "The mailbox did not accept it."}</Alert>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
