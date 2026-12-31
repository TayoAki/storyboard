import { getDb, listSandbox } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { SimulateForm } from "@/components/SimulateForm";
import { Badge, Card, CodeBlock, DateTime, EmptyState, Grow, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { inbound: "Received", sent: "Sent", draft: "Draft" };

export default async function SandboxPage() {
  const account = await currentAccount();
  if (!account) return null;
  if (account.provider !== "sandbox") return <EmptyState icon="flask" title="The sandbox is off" description="This account uses a real mailbox, so the sandbox is off." />;
  const messages = await listSandbox(getDb(), account.id);

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Sandbox inbox" description="A fake mailbox for trying rules safely. Nothing here reaches a real person." />
      <Stack gap={6}>
        <SimulateForm />

        <Section title="Mailbox">
          <Stack gap={3}>
            {messages.length === 0 && <EmptyState icon="mail" title="Empty" description="Deliver a test email above and it will appear here." />}
            {messages.map((message) => (
              <Card key={message.id}>
                <Stack gap={2}>
                  <Row align="start" gap={3}>
                    <Grow style={{ flexBasis: 260 }}>
                      <strong>{message.subject}</strong>
                      <div className="ui-muted">
                        {message.kind === "inbound" ? `From ${message.fromEmail}` : `To ${message.toEmail}`} · <DateTime value={message.createdAt} />
                      </div>
                    </Grow>
                    <Row gap={1}>
                      <Badge tone={message.kind === "sent" ? "warn" : "neutral"}>{KIND[message.kind]}</Badge>
                      {message.labels.map((label) => (
                        <Badge tone="good" key={label}>{label}</Badge>
                      ))}
                      {message.archived && <Badge>Archived</Badge>}
                      {message.starred && <Badge>Starred</Badge>}
                      {message.kind === "inbound" && message.isRead && <Badge>Read</Badge>}
                      {!message.authPass && <Badge tone="bad">Failed authentication</Badge>}
                    </Row>
                  </Row>
                  <CodeBlock>{message.body}</CodeBlock>
                </Stack>
              </Card>
            ))}
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
