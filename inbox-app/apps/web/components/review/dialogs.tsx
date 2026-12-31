"use client";

import type { ReviewItem } from "@app/db";
import { useState } from "react";
import { Alert, Button, Dialog, Field, Input, Stack, Textarea } from "@/components/ui";
import { EDITABLE_FIELDS, plural } from "@/components/activity/shared";
import { previewOf, SendPreview, type Edit } from "./preview";

/** Edit the subject and text of one item. The recipient is shown but can never be changed. */
export function EditDialog(props: { item: ReviewItem; edit?: Edit; from: string; onClose: () => void; onSave: (edit: Edit | undefined) => void }) {
  const { item } = props;
  const fields = EDITABLE_FIELDS[item.type] ?? [];
  const original = { subject: item.params.subject ?? "", body: item.params.body ?? "" };
  const [subject, setSubject] = useState(props.edit?.subject ?? original.subject);
  const [body, setBody] = useState(props.edit?.body ?? original.body);
  const preview = previewOf(item);
  const changed = (fields.includes("subject") && subject !== original.subject) || body !== original.body;

  const save = () => {
    const edit: Edit = {};
    if (fields.includes("subject") && subject !== original.subject) edit.subject = subject;
    if (body !== original.body) edit.body = body;
    props.onSave(Object.keys(edit).length ? edit : undefined);
  };

  return (
    <Dialog
      open
      onClose={props.onClose}
      size="lg"
      title="Edit before approving"
      description="Your changes are kept on this screen until you approve."
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          {changed && (
            <Button
              onClick={() => {
                setSubject(original.subject);
                setBody(original.body);
              }}
            >
              Reset to original
            </Button>
          )}
          <Button variant="primary" onClick={save}>
            Keep changes
          </Button>
        </>
      }
    >
      <Stack gap={4}>
        <Field label="To" hint="The recipient was checked by the safety rules and cannot be changed here.">
          <Input value={preview.to ?? ""} readOnly disabled />
        </Field>
        {fields.includes("subject") && (
          <Field label="Subject">
            <Input value={subject} maxLength={300} onChange={(event) => setSubject(event.target.value)} />
          </Field>
        )}
        <Field label="Message text">
          <Textarea rows={10} value={body} maxLength={10000} data-autofocus onChange={(event) => setBody(event.target.value)} />
        </Field>
      </Stack>
    </Dialog>
  );
}

/** The last look before email leaves the mailbox: every outbound item, exactly as it will be sent. */
export function ApproveDialog(props: { items: ReviewItem[]; edits: Record<string, Edit>; from: string; busy: boolean; onClose: () => void; onApprove: () => void }) {
  const sending = props.items.filter((item) => previewOf(item).kind === "send");
  const others = props.items.length - sending.length;
  return (
    <Dialog
      open
      onClose={props.onClose}
      size="lg"
      dismissible={!props.busy}
      title={sending.length === 1 ? `Send this email to ${previewOf(sending[0]!).to}?` : `Send ${sending.length} emails?`}
      description="Read what will be sent and to whom. Once sent, an email cannot be undone."
      footer={
        <>
          <Button onClick={props.onClose} disabled={props.busy}>
            Cancel
          </Button>
          <Button variant="primary" icon="send" loading={props.busy} data-autofocus onClick={props.onApprove}>
            {sending.length === 1 ? "Approve and send" : `Approve and send ${sending.length}`}
          </Button>
        </>
      }
    >
      <Stack gap={4}>
        {sending.map((item) => (
          <SendPreview key={item.id} preview={previewOf(item, props.edits[item.id])} from={props.from} edited={!!props.edits[item.id]} />
        ))}
        {others > 0 && <Alert tone="info">Also approving {plural(others, "other action")} that {others === 1 ? "does" : "do"} not send anything.</Alert>}
      </Stack>
    </Dialog>
  );
}
