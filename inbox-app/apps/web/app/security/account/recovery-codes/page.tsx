import { getDb, getTwoStep } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { SecurityHeader } from "@/components/security/Headers";
import { NewCodes } from "@/components/security/TwoStep";
import { Alert, Card, DateTime, EmptyState, LinkButton, ProgressBar, Row, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recovery codes · Inbox app" };

export default async function RecoveryCodesPage() {
  const session = await currentSession();
  if (!session) return null;
  const status = await getTwoStep(getDb(), session.user.id);
  return (
    <>
      <SecurityHeader eyebrow="Two-step sign-in" title="Recovery codes" description="A way in when you do not have your phone. Each code works once." actions={<HelpLink article="two-step-sign-in" />} />
      {!status.enabled ? (
        <EmptyState icon="key" title="No recovery codes" description="You get them when you turn on two-step sign-in." action={<LinkButton variant="primary" href="/security/account/two-step">Set up two-step sign-in</LinkButton>} />
      ) : (
        <Stack gap={4}>
          {status.recoveryLeft < 3 && <Alert tone="warn" title={status.recoveryLeft ? "You are running out" : "You have none left"}>Make a new set before you need one.</Alert>}
          <Card title={`${status.recoveryLeft} of ${status.recoveryTotal} left`} description={status.recoveryMadeAt ? <>Made on <DateTime value={status.recoveryMadeAt} dateOnly />.</> : undefined}>
            <Stack gap={4}>
              <ProgressBar label="Recovery codes left" value={status.recoveryLeft} max={status.recoveryTotal} tone={status.recoveryLeft < 3 ? "warn" : undefined} />
              <p style={{ margin: 0 }}>The app keeps only a fingerprint of each code, so it cannot show the old ones. If you lost them, make new ones.</p>
              <Row><NewCodes left={status.recoveryLeft} /></Row>
            </Stack>
          </Card>
        </Stack>
      )}
    </>
  );
}
