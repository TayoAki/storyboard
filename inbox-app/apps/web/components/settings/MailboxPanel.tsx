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
              { term: "Type", detail: sandbox ? "Sandbox: a practice mailbox stored inside this app" : account.provider },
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

      <Card
        title="Gmail through Composio"
        actions={
          <Badge tone="neutral" icon="clock">
            Not available yet
          </Badge>
        }
      >
        <Stack gap={3}>
          <p style={{ margin: 0 }}>
            This will be the first way to connect a real Gmail mailbox. It cannot be used from this screen yet: the connect step has not been built, and the Gmail adapter has
            been written but never run against a live Composio project.
          </p>
          <div>
            <strong>What it will do when it is ready</strong>
            <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-4)" }}>
              <li>You approve access on a Google consent screen. That screen shows Composio’s name, not this app’s.</li>
              <li>New email reaches this app within seconds, and your rules run on it as they do in the sandbox.</li>
              <li>Labels, archiving and drafts are applied to your real mailbox and stay undoable from Activity.</li>
            </ul>
          </div>
          <div>
            <strong>What you should know before using it</strong>
            <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-4)" }}>
              <li>Your email and the access to your mailbox pass through Composio, a separate company.</li>
              <li>This app still stores no email bodies for a connected mailbox: only sender, subject and what was decided.</li>
            </ul>
          </div>
          <p className="ui-muted" style={{ margin: 0 }}>
            On this deployment a Composio API key is {deployment.composioKeyConfigured ? "set" : "not set"}. Either way there is nothing to switch on here until the connect
            step exists.
          </p>
        </Stack>
      </Card>
    </Stack>
  );
}
