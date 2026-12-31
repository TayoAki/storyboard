import { getDb, securityCheckup, type CheckItem } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { SampleButton } from "@/components/security/Actions";
import { SecurityHeader } from "@/components/security/Headers";
import { plural } from "@/components/security/words";
import { Alert, Badge, Card, Grow, LinkButton, Row, Section, Stack } from "@/components/ui";
import { currentMember, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Security check-up · Inbox app" };

function Item({ item }: { item: CheckItem }) {
  return (
    <Card tone={item.state === "look" ? "warn" : undefined}>
      <Row align="start" gap={3}>
        <Grow style={{ flexBasis: 260 }}>
          <Row gap={2}><strong>{item.title}</strong>{item.state === "good" && <Badge tone="good" icon="check">Good</Badge>}{item.state === "look" && <Badge tone="warn" icon="alert">Look at this</Badge>}</Row>
          <div className="ui-muted">{item.detail}</div>
        </Grow>
        <LinkButton size="sm" href={item.href} variant={item.state === "look" ? "primary" : "secondary"}>{item.action}</LinkButton>
      </Row>
    </Card>
  );
}

export default async function CheckUpPage() {
  const session = await currentSession();
  if (!session) return null;
  const member = await currentMember();
  const items = await securityCheckup(getDb(), { userId: session.user.id, sessionId: session.id, accountId: member?.account.id ?? null });
  const look = items.filter((item) => item.state === "look");
  const rest = items.filter((item) => item.state !== "look");
  const sample = member?.account.provider === "sandbox" && (member.actor.role === "owner" || member.actor.role === "admin");
  return (
    <>
      <SecurityHeader title="Security check-up" description="Read from your account as it is right now." actions={<><HelpLink article="security-check-up" />{sample && <SampleButton />}</>} />
      <Stack gap={6}>
        {look.length ? (
          <Section title={`${plural(look.length, "thing")} to look at`}><Stack gap={3}>{look.map((item) => <Item key={item.id} item={item} />)}</Stack></Section>
        ) : <Alert tone="good" title="Nothing needs your attention">Come back after you change how people or programs get in.</Alert>}
        <Section title="Everything else"><Stack gap={3}>{rest.map((item) => <Item key={item.id} item={item} />)}</Stack></Section>
      </Stack>
    </>
  );
}
