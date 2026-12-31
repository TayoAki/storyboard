import { Badge, Row, Stack } from "@/components/ui";

export type SuppliedView = {
  profile: boolean;
  items: { kind: "reply" | "fact"; id: string; title: string; matched: string[]; onlyIfAsked?: boolean; stillExists?: boolean }[];
};

/** What a draft was given from the user's settings, and which shared words picked each item. Server-safe. */
export function SuppliedList({ supplied, empty }: { supplied: SuppliedView; empty?: string }) {
  if (!supplied.profile && supplied.items.length === 0) return <p className="ui-muted">{empty ?? "Nothing from your profile, saved replies or facts was given to this draft."}</p>;
  return (
    <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {supplied.profile && (
        <li>
          <Row gap={2}><Badge tone="accent" icon="user">Profile</Badge><span>Your writing profile and signature</span></Row>
        </li>
      )}
      {supplied.items.map((item) => (
        <li key={`${item.kind}:${item.id}`}>
          <Row gap={2} align="start">
            <Badge tone={item.kind === "reply" ? "info" : "neutral"} icon={item.kind === "reply" ? "reply" : "info"}>{item.kind === "reply" ? "Saved reply" : "Fact"}</Badge>
            <span>
              <strong>{item.title}</strong>
              {item.onlyIfAsked && <span className="ui-muted"> · only shared because the email asked</span>}
              {item.stillExists === false && <span className="ui-muted"> · since removed</span>}
              {item.matched.length > 0 && <div className="ui-muted">Chosen because the email also mentions: {item.matched.join(", ")}</div>}
            </span>
          </Row>
        </li>
      ))}
    </Stack>
  );
}
