import { CLOSURE_DAYS } from "@app/db";
import type { Metadata } from "next";
import { Alert, Card, LinkButton, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account closed · Inbox app" };

/** Where closing an account ends. Anyone can open it, so it says nothing about a particular account. */
export default async function ClosingPage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const started = (await searchParams).state === "started";
  return (
    <Card>
      <Stack gap={4}>
        <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>{started ? "This account is being deleted" : "Your account is closed"}</h1>
        {started ? <p style={{ margin: 0 }}>The waiting period is over and the deletion has begun, so it can no longer be stopped. Once it is finished you can sign in with the same address and start with a new, empty account.</p> : (
          <>
            <p style={{ margin: 0 }}>You are signed out everywhere, and rules in your own mailboxes no longer run. Everything is deleted {CLOSURE_DAYS} days from now.</p>
            <Alert tone="info" title="Changed your mind?">Sign in before then and the account opens again. Emails that were waiting to be sent stay cancelled.</Alert>
            <p className="ui-muted" style={{ margin: 0 }}>The emails in your mailbox are not touched. If you had connected a Google mailbox, you can also remove the access in your Google account.</p>
          </>
        )}
        <Row><LinkButton href="/login">{started ? "To the sign-in page" : "Sign in and keep my account"}</LinkButton></Row>
      </Stack>
    </Card>
  );
}
