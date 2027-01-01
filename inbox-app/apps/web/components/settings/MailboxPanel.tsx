import { mailService } from "@app/core";
import { Badge, Card, DescriptionList, LinkButton, Row, Stack } from "@/components/ui";
import type { DeploymentView } from "./shared";

/** Server-safe: nothing here is clickable except plain links. */
export function MailboxPanel({ account, deployment, sandboxMessages }: { account: { email: string; provider: string; status: string }; deployment: DeploymentView; sandboxMessages: number }) {
  const sandbox = account.provider === "sandbox";
  return (
    <Stack gap={5}>
      <Card
        title="Connected now"
        actions={
          <Badge tone={account.status === "active" ? "good" : "warn"} icon={account.status === "active" ? "check" : "alert"}>
            {account.status === "active" ? "Active" : account.status}
          </Badge>
        }
      >
        <Stack gap={4}>
          <DescriptionList
            items={[
              { term: "Mailbox", detail: account.email },
              { term: "Type", detail: sandbox ? "Sandbox: a practice mailbox stored inside this app" : `${mailService(account.provider)?.name ?? account.provider} through Composio` },
              ...(sandbox ? [{ term: "Emails in it", detail: String(sandboxMessages) }] : []),
            ]}
          />
          {sandbox && (
            <>
              <p style={{ margin: 0 }}>
                The sandbox behaves like a real mailbox for your rules: emails arrive, get labelled, archived, drafted and sent. Nothing leaves this app, so “sent” emails go
                nowhere and no real inbox is touched. Use it to see exactly what a rule does before trusting it with real mail.
              </p>
              <Row>
                <LinkButton href="/sandbox" icon="flask">
                  Open the sandbox inbox
                </LinkButton>
              </Row>
            </>
          )}
        </Stack>
      </Card>

      <Card title="Gmail and Outlook">
        <Stack gap={3}>
          <p style={{ margin: 0 }}>
            {deployment.composioKeyConfigured ? "Connect a real mailbox on the Mailboxes screen." : "A real mailbox cannot be connected here yet: this server has no Composio key."} Your rules then run on it as they do in the sandbox, and what they do stays undoable from
            Activity.
          </p>
          <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
            <li>Your email and the access to your mailbox pass through Composio, a separate company.</li>
            <li>This app stores no email bodies for a connected mailbox: only sender, subject and what was decided.</li>
          </ul>
          <Row>
            <LinkButton href="/accounts" icon="inbox">Mailboxes</LinkButton>
          </Row>
        </Stack>
      </Card>
    </Stack>
  );
}
