"use client";

import { useState } from "react";
import { Avatar, Badge, DateTime, DropdownMenu, IconButton, Row } from "@/components/ui";
import { AttachmentList } from "./AttachmentList";
import { CodeBar } from "./CodeButton";
import { FormattedBody } from "./FormattedBody";
import { useMailPrefs } from "./MailPrefs";
import { hasRichMarks } from "@app/core";
import { MessageBody } from "./MessageBody";
import { RichBody } from "./RichBody";
import { useMailRights } from "./Rights";
import type { Writing } from "@/components/compose/InlineComposer";
import { messageHref, type MailMessage } from "./types";
import { useBlockSender } from "./useBlockSender";

/** One message of a conversation. Older, read messages start folded to a single line. */
export function MessageCard({ message, startOpen, returnTo, onNavigate, onWrite }: { message: MailMessage; startOpen: boolean; returnTo: string; onNavigate: (href: string) => void; onWrite: (writing: Writing) => void }) {
  const [open, setOpen] = useState(startOpen);
  const prefs = useMailPrefs();
  const [formatted, setFormatted] = useState(prefs.bodyFormat === "formatted");
  const block = useBlockSender();
  const { act } = useMailRights();
  const sender = message.isOutbound ? "You" : (message.from.name ?? message.from.email);
  const preview = message.snippet ?? message.bodyText.replace(/\s+/g, " ").slice(0, 140);
  return (
    <article className="mail-message" aria-label={`Message from ${sender}`}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--s-2)" }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={{ display: "flex", gap: "var(--s-3)", alignItems: "flex-start", flex: 1, minWidth: 0, cursor: "pointer", borderRadius: "var(--radius-sm)", background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textAlign: "left" }}
        >
          <Avatar name={message.isOutbound ? "You" : (message.from.name ?? message.from.email)} size={32} />
          <span style={{ flex: 1, minWidth: 0, display: "grid", gap: 2 }}>
            <span style={{ display: "flex", flexWrap: "wrap", gap: "0 var(--s-2)", alignItems: "baseline" }}>
              <strong style={{ fontWeight: message.isRead === false ? 700 : 600 }}>{sender}</strong>
              {!message.isOutbound && message.from.name && <span className="ui-muted" style={{ overflowWrap: "anywhere" }}>{message.from.email}</span>}
              {!open && message.attachments && message.attachments.length > 0 && <span className="ui-muted">{message.attachments.length === 1 ? "1 file" : `${message.attachments.length} files`}</span>}
              <span className="ui-muted mail-message-when"><DateTime value={message.receivedAt} /></span>
            </span>
            {open ? (
              <span className="ui-muted" style={{ overflowWrap: "anywhere" }}>
                To {message.to.join(", ") || "(no one)"}
                {message.cc && message.cc.length > 0 ? ` · Cc ${message.cc.join(", ")}` : ""}
              </span>
            ) : (
              <span className="ui-muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{preview}</span>
            )}
          </span>
        </button>
        <DropdownMenu
          label={`Actions for the message from ${sender}`}
          trigger={<IconButton icon="more" size="sm" label="Message actions" />}
          items={[
            ...(act ? [
            { label: "Reply", icon: "reply", onSelect: () => onWrite({ kind: "reply", id: message.id }) },
            { label: "Reply all", icon: "users", onSelect: () => onWrite({ kind: "replyAll", id: message.id }) },
            { label: "Forward", icon: "arrow-right", onSelect: () => onWrite({ kind: "forward", id: message.id }) },
            { type: "separator" },
            ] as const : []),
            { label: formatted ? "Show as plain text" : "Show formatted", icon: "eye", onSelect: () => { setOpen(true); setFormatted(!formatted); } },
            { label: act ? `Translate to ${prefs.translateTo}` : "Translations", icon: "copy", onSelect: () => onNavigate(`${messageHref(message.id)}/translate`) },
            { label: "Open this message", icon: "external", onSelect: () => onNavigate(messageHref(message.id)) },
            ...(message.isOutbound || !act ? [] : [{ type: "separator" } as const, { label: "Block this sender", icon: "shield", danger: true, onSelect: () => void block(message.from.email) } as const]),
          ]}
        />
      </div>
      {open && (
        <div className="mail-message-body">
          {!message.authPass && !message.isOutbound && (
            <Row gap={2} style={{ marginBottom: "var(--s-2)" }}>
              <Badge tone="bad" icon="alert">The sender could not be verified. Be careful with links and requests.</Badge>
            </Row>
          )}
          {!message.isOutbound && <CodeBar subject={message.subject} text={message.bodyText} />}
          {formatted ? <FormattedBody messageId={message.id} onPlain={() => setFormatted(false)} /> : <div style={{ zoom: prefs.textSize / 100 }}>{message.isOutbound && hasRichMarks(message.bodyText) ? <RichBody text={message.bodyText} /> : <MessageBody body={message.bodyText} />}</div>}
          <AttachmentList messageId={message.id} files={message.attachments} />
        </div>
      )}
    </article>
  );
}
