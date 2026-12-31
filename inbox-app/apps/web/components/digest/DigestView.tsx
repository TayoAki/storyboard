import type { DigestSection } from "@app/core";
import { Badge, Stack, type Tone } from "@/components/ui";

/** The sections of one digest, as they appear in the email. */
export function DigestSections({ sections }: { sections: DigestSection[] }) {
  return (
    <Stack gap={4}>
      {sections.map((section) => (
        <div key={section.id}>
          <strong>{section.title}</strong>
          <div className="ui-muted">{section.summary}</div>
          {section.groups?.map((group) => (
            <div key={group.title} style={{ marginTop: "var(--s-2)" }}>
              {group.title}
              <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "var(--s-5)" }}>
                {group.lines.map((line, index) => (
                  <li key={index} style={{ overflowWrap: "anywhere" }}>
                    {line}
                  </li>
                ))}
                {group.more > 0 && <li className="ui-muted">and {group.more} more</li>}
              </ul>
            </div>
          ))}
          {section.lines.length > 0 && (
            <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-5)" }}>
              {section.lines.map((line, index) => (
                <li key={index} style={{ overflowWrap: "anywhere" }}>
                  {line}
                </li>
              ))}
              {section.more > 0 && <li className="ui-muted">and {section.more} more</li>}
            </ul>
          )}
        </div>
      ))}
    </Stack>
  );
}

const STATUS: Record<string, { text: string; tone: Tone }> = {
  queued: { text: "Queued", tone: "neutral" },
  sending: { text: "Sending", tone: "info" },
  sent: { text: "Sent", tone: "good" },
  skipped: { text: "Skipped", tone: "neutral" },
  failed: { text: "Failed", tone: "bad" },
  unknown: { text: "Unconfirmed", tone: "warn" },
};

export function DigestStatus({ status }: { status: string }) {
  const known = STATUS[status] ?? { text: status, tone: "neutral" as Tone };
  return <Badge tone={known.tone}>{known.text}</Badge>;
}
