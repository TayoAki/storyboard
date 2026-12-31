import type { LearningItem } from "@app/db";
import Link from "next/link";
import { Badge, Card, Grow, Row, Stack } from "@/components/ui";
import { DecisionButtons } from "./DecisionButtons";
import { because, effect, HOW, STATE } from "./text";

/** Things the app could learn or has learned, each with why and what can be done about it. */
export function ItemList({ items }: { items: LearningItem[] }) {
  return (
    <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {items.map((item) => (
        <li key={item.id}>
          <Card>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 260 }}>
                <Row gap={2}>
                  <Link href={`/learning/${item.id}`} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{item.sender}</Link>
                  <Badge tone={STATE[item.state].tone}>{STATE[item.state].text}</Badge>
                </Row>
                <div>{effect(item)}</div>
                <div className="ui-muted">
                  {because(item)}
                  {item.state === "noticed" && ` It is suggested after ${item.needed}.`}
                  {item.state === "learned" && item.how && ` ${HOW[item.how]}.`}
                  {item.state === "suggested" && item.ruleSends && !item.exclude && " This rule can send email, so only you can decide this."}
                </div>
              </Grow>
              <DecisionButtons id={item.id} state={item.state} kind={item.kind} exclude={item.exclude} sender={item.sender} effect={effect(item)} ruleSends={item.ruleSends} />
            </Row>
          </Card>
        </li>
      ))}
    </Stack>
  );
}
