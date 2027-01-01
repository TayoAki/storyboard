import { COMPANY_ROLE_WORDS } from "@app/core";
import { getDb, readCompanyInvitation } from "@app/db";
import type { Metadata } from "next";
import { JoinCompany } from "@/components/company/Forms";
import { Alert, Card, DateTime, DescriptionList, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentUser } from "@/lib/account";

export const dynamic = "force-dynamic";
// The address of this page is the secret: never tell another site about it.
export const metadata: Metadata = { title: "Invitation · Inbox app", referrer: "no-referrer" };

/** What an invitation to a company offers. Looking at it does not use it up. */
export default async function CompanyInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const user = await currentUser();
  if (!user) return null;
  const { token } = await params;
  const offer = await readCompanyInvitation(getDb(), token, user);
  if (!offer.ok) {
    const other = offer.reason === "other_address";
    return (
      <>
        <PageHeader title="Invitation" />
        <Alert tone="warn" title={other ? "This invitation is for another email address" : "This invitation does not work any more"} actions={<LinkButton size="sm" href="/">Go to your mail</LinkButton>}>
          {other ? <>You are signed in as {user.email}. Sign out, sign in with the address the invitation was made for, and open the link again.</> : "It may have been used, withdrawn or have expired. Ask the person who sent it for a new one."}
        </Alert>
      </>
    );
  }
  return (
    <>
      <PageHeader title={`Join ${offer.company}`} description={`${offer.from} invited you to their company.`} />
      <Card>
        <Stack gap={5}>
          <DescriptionList items={[
            { term: "Company", detail: <span style={{ overflowWrap: "anywhere" }}>{offer.company}</span> },
            { term: "Your role", detail: <><strong>{COMPANY_ROLE_WORDS[offer.role].label}.</strong> {COMPANY_ROLE_WORDS[offer.role].about}</> },
            { term: "Works until", detail: <DateTime value={offer.expiresAt} /> },
            { term: "You join as", detail: <span style={{ overflowWrap: "anywhere" }}>{user.email}</span> },
          ]} />
          <p style={{ margin: 0 }}>You add your own mailboxes next, and the company’s plan pays for them. Its admins see your name and address, which mailboxes you add and how much they use of the plan. They cannot read your mail.</p>
          {offer.already ? <Stack gap={3}><Alert tone="info" title="You are already in this company">The link is still unused.</Alert><Row><LinkButton href="/company">Open the company</LinkButton></Row></Stack> : <JoinCompany token={token} />}
        </Stack>
      </Card>
    </>
  );
}
