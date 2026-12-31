import { findTwoStepChallenge, getDb } from "@app/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { VerifyForm } from "@/components/security/VerifyForm";
import { Alert, Card, LinkButton, Stack } from "@/components/ui";
import { safeNextPath } from "@/lib/auth/policy";
import { challengeCookieName } from "@/lib/security/sign-in";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Enter your code · Inbox app" };

/** Between the two steps of signing in. Shows nothing about the account but its address, and only to the browser that passed the first step. */
export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  const challenge = await findTwoStepChallenge(getDb(), (await cookies()).get(challengeCookieName())?.value);
  return (
    <Card>
      <Stack gap={5}>
        <div>
          <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Enter your code</h1>
          {challenge && <p className="ui-muted" style={{ margin: "var(--s-1) 0 0", overflowWrap: "anywhere" }}>Signing in as {challenge.user.email}</p>}
        </div>
        {challenge ? <VerifyForm next={safeNextPath(Array.isArray(next) ? next[0] : next)} /> : <Alert tone="info" title="This sign-in has expired" actions={<LinkButton size="sm" variant="primary" href="/login">Start again</LinkButton>}>You have ten minutes to enter the code after the first step.</Alert>}
      </Stack>
    </Card>
  );
}
