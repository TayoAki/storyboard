import { getDb } from "@app/db";
import { DevLoginForm, ProviderButton } from "@/components/accounts/LoginForm";
import { Alert, Card, Divider, Stack } from "@/components/ui";
import { availableSignInMethods } from "@/lib/auth/methods";
import { safeNextPath } from "@/lib/auth/policy";

export const metadata = { title: "Sign in · Inbox app" };
export const dynamic = "force-dynamic";

// Plain words for each reason a sign-in can be sent back here.
const ERRORS: Record<string, string> = {
  google_unavailable: "Google sign-in is not set up here.",
  google_cancelled: "Google sign-in was cancelled. Nothing was changed.",
  google_state: "That sign-in attempt had expired or did not start in this browser. Please try again.",
  google_exchange: "Google did not confirm the sign-in. Please try again.",
  google_taken: "That email address is already used here with a different Google account. Sign in with that account instead.",
  google_token: "Google's answer could not be verified, so you were not signed in. Check that your Google address is verified, then try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;
  const next = safeNextPath(one(query.next));
  const error = one(query.error);
  const methods = availableSignInMethods();
  const google = methods.find((method) => method.id === "google");
  const dev = methods.find((method) => method.id === "dev");
  // Offer the oldest user's address in the development form, so a fresh checkout can sign in with one click.
  const suggestion = dev ? ((await getDb().query<{ email: string }>("select email from users order by created_at, id limit 1").catch(() => []))[0]?.email ?? null) : null;

  return (
    <Card>
      <Stack gap={5}>
        <div>
          <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Sign in</h1>
          <p className="ui-muted" style={{ margin: "var(--s-1) 0 0" }}>
            Email rules you can trust and undo.
          </p>
        </div>
        {error && (
          <Alert tone="bad" title="You were not signed in">
            {ERRORS[error] ?? "Something went wrong. Please try again."}
          </Alert>
        )}
        {google && (
          <Stack gap={2}>
            <ProviderButton href={`${google.path}?next=${encodeURIComponent(next)}`}>{google.label}</ProviderButton>
            <p className="ui-muted" style={{ margin: 0 }}>
              Google is asked only who you are (name and email address), not for access to your mail. You connect a mailbox afterwards.
            </p>
          </Stack>
        )}
        {google && dev && <Divider />}
        {dev && <DevLoginForm next={next} suggestion={suggestion} />}
        {methods.length === 0 && (
          <Alert tone="warn" title="No way to sign in is set up">
            Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SECRET and APP_URL on the server to turn on Google sign-in.
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
