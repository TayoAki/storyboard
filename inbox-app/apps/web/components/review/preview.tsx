// What approving an item will do, shown exactly. Server-safe.
import type { ReviewItem } from "@app/db";
import { Icon } from "@/components/ui";

export type Edit = { subject?: string; body?: string; /** Another text for what the AI wrote: a label, folder, category or note. */ value?: string };
export type Preview = {
  /** send: an email leaves the mailbox. draft: a draft is saved, nothing is sent. none: a reversible change to the email. */
  kind: "send" | "draft" | "none";
  to?: string;
  subject?: string;
  body?: string;
  note?: string;
};

export function previewOf(item: ReviewItem, edit?: Edit): Preview {
  const params = item.params ?? {};
  const body = edit?.body ?? params.body;
  switch (item.type) {
    case "send_lead_email":
      return { kind: "send", to: params.to, subject: edit?.subject ?? params.subject ?? "", body: body ?? "" };
    case "reply":
      return { kind: "send", to: item.from_email, subject: `Re: ${item.subject}`, body: body ?? "", note: "Sent as a reply in the same conversation." };
    case "forward":
      if (params.note) return { kind: "send", to: params.to, subject: `Fwd: ${item.subject}`, body: `${edit?.value ?? params.note}\n\n[the original email]`, note: "The text of the original email follows your note. It is not stored here, so it is not shown. Its attachments go along." };
      return { kind: "send", to: params.to, subject: `Fwd: ${item.subject}`, note: "The original email is forwarded as it is, with its attachments. Its text is not stored here, so it is not shown." };
    case "draft_reply":
      return { kind: "draft", to: item.from_email, subject: `Re: ${item.subject}`, body: body ?? "", note: "Saved to your Drafts folder. Nothing is sent." };
    default:
      return { kind: "none" };
  }
}

/** The email exactly as it will go out: sender, recipient, subject and text. */
export function SendPreview({ preview, from, edited }: { preview: Preview; from: string; edited?: boolean }) {
  if (preview.kind === "none") return null;
  return (
    <div className="act-preview" role="group" aria-label={preview.kind === "send" ? "Email that will be sent" : "Draft that will be saved"}>
      <div className="act-preview-row">
        <span>From</span>
        <span>{from}</span>
      </div>
      <div className="act-preview-row">
        <span>To</span>
        <span>
          <strong>{preview.to || "(no recipient)"}</strong>{" "}
          <span className="ui-muted" style={{ whiteSpace: "nowrap" }}>
            <Icon name="lock" size={12} /> cannot be changed
          </span>
        </span>
      </div>
      {preview.subject !== undefined && (
        <div className="act-preview-row">
          <span>Subject</span>
          <span>{preview.subject || "(no subject)"}</span>
        </div>
      )}
      {preview.body !== undefined && <pre className="act-preview-body">{preview.body || "(empty)"}</pre>}
      {(preview.note || edited) && (
        <div className="act-preview-row" style={{ borderBottom: 0, borderTop: preview.body !== undefined ? "1px solid var(--line)" : 0 }}>
          <span>Note</span>
          <span>
            {edited && "You edited this text. "}
            {preview.note}
          </span>
        </div>
      )}
    </div>
  );
}
