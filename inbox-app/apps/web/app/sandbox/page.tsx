import { getDb, listLearnableLabels, listSandbox } from "@app/db";
import { sandboxFiles } from "@app/mail";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { ForgetHistory, OwnMailProgram } from "@/components/sandbox/OwnMailProgram";
import { SimulateForm } from "@/components/SimulateForm";
import { AttachmentList } from "@/components/mail/AttachmentList";
import { Badge, Card, CodeBlock, DateTime, EmptyState, Grow, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { inbound: "Received", sent: "Sent", draft: "Draft" };

export default async function SandboxPage() {
  const account = await currentAccount();
  if (!account) return null;
  if (account.provider !== "sandbox") return <EmptyState icon="flask" title="The sandbox is off" description="This account uses a real mailbox, so the sandbox is off." />;
  const [messages, labels] = await Promise.all([listSandbox(getDb(), account.id), listLearnableLabels(getDb(), account.id)]);

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Sandbox inbox" description="A fake mailbox for trying rules safely. Nothing here reaches a real person." actions={<HelpLink article="practice-mailbox" />} />
      <Stack gap={6}>
        <SimulateForm />

        <Section
          title="Mailbox"
          description="“In my mail program” changes an email directly, the way a click in Gmail would. The app is not told, and has to notice by itself (see Learning)."
          actions={<ForgetHistory />}
        >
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
                      {message.spam && <Badge tone="warn">Spam</Badge>}
                      {message.starred && <Badge>Starred</Badge>}
                      {message.kind === "inbound" && message.isRead && <Badge>Read</Badge>}
                      {!message.authPass && <Badge tone="bad">Failed authentication</Badge>}
                    </Row>
                  </Row>
                  <CodeBlock>{message.body}</CodeBlock>
                  <AttachmentList messageId={message.id} files={sandboxFiles(message)} />
                  {message.kind === "inbound" && <Row><OwnMailProgram messageId={message.id} subject={message.subject} labels={message.labels} archived={message.archived} spam={message.spam ?? false} choices={labels} /></Row>}
                </Stack>
              </Card>
            ))}
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
