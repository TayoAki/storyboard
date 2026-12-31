import { qrSvgPath } from "@app/core";
import { base32Encode, beginTwoStepSetup, getDb, getTwoStep, otpauthUri, readableKey, twoStepAvailable } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { SecurityHeader } from "@/components/security/Headers";
import { SetUpTwoStep, TurnOffButton } from "@/components/security/TwoStep";
import { Alert, Card, DateTime, DescriptionList, LinkButton, Row, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-step sign-in · Inbox app" };

export default async function TwoStepPage() {
  const session = await currentSession();
  if (!session) return null;
  const db = getDb();
  const status = await getTwoStep(db, session.user.id);
  const header = <SecurityHeader title="Two-step sign-in" description="After your normal sign-in, the app also asks for a code from your phone. Someone who gets into your sign-in account still cannot get in here." actions={<HelpLink article="two-step-sign-in" />} />;
  if (status.enabled) {
    return (
      <>
        {header}
        <Card title="Two-step sign-in is on" tone="good">
          <Stack gap={4}>
            <DescriptionList items={[
              { term: "On since", detail: <DateTime value={status.enabledAt!} /> },
              { term: "Recovery codes left", detail: `${status.recoveryLeft} of ${status.recoveryTotal}` },
              { term: "Asked for", detail: "At every sign-in, and again before you change this, make an export, set a removal or close your account." },
            ]} />
            <Row><LinkButton href="/security/account/recovery-codes">Recovery codes</LinkButton><TurnOffButton /></Row>
            <p className="ui-muted" style={{ margin: 0 }}>New phone? Turn this off and set it up again with the new one.</p>
          </Stack>
        </Card>
      </>
    );
  }
  if (!twoStepAvailable()) {
    return <>{header}<Alert tone="info" title="Not available on this server">The key for your authenticator app has to be stored encrypted, and this server has no encryption key set (APP_ENCRYPTION_KEY). Whoever runs it can add one. Until then your account is as safe as the account you sign in with, so turn on two-step sign-in there.</Alert></>;
  }
  const { secret } = await beginTwoStepSetup(db, session.user.id);
  const uri = otpauthUri({ secret, issuer: "Inbox app", account: session.user.email });
  return <>{header}<SetUpTwoStep qr={qrSvgPath(uri)} readable={readableKey(secret)} plain={base32Encode(secret)} /></>;
}
