// Server-safe: what the AI wrote into an action, for activity, review and the test lab.
import type { FilledField } from "@app/core";
import { Badge, Row } from "@/components/ui";
import { showParts } from "@/lib/labels";

const WHAT: Record<FilledField["kind"], string> = { label: "label", folder: "folder", category: "category", note: "note", guidance: "guidance for the draft" };

/** "Written by the AI: “Acme” for “the client’s name”", one line per field. Nothing when the AI wrote none. */
export function FilledNote({ filled }: { filled: FilledField[] | null | undefined }) {
  if (!filled?.length) return null;
  return (
    <div style={{ display: "grid", gap: "var(--s-1)" }}>
      {filled.map((field) => (
        <Row key={field.param} gap={2}>
          <Badge tone={field.result === null ? "neutral" : "info"} icon="zap">{field.result === null ? "Not filled in" : "Written by the AI"}</Badge>
          <span className="ui-muted" style={{ overflowWrap: "anywhere", minWidth: 0 }}>
            {field.result === null ? (
              <>The {WHAT[field.kind]} “{showParts(field.template)}”: {field.problem}.</>
            ) : (
              <>
                {field.parts.map((part, index) => <span key={index}>{index > 0 && ", "}<strong>{part.value}</strong> for “{part.instruction}”</span>)}
                {field.allowed?.length ? `, from the ${field.allowed.length} values the rule allows` : ""}
                {field.newName ? `. A new ${WHAT[field.kind]} in your mailbox` : ""}
              </>
            )}
          </span>
        </Row>
      ))}
    </div>
  );
}
