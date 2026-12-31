import { ROLE_WORDS } from "@app/core";
import { getDb, readInvitation } from "@app/db";
import type { Metadata } from "next";
import { AcceptInvitation } from "@/components/team/Invite";
import { Alert, Card, DateTime, DescriptionList, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentUser } from "@/lib/account";

export const dynamic = "force-dynamic";
// The address of this page is the secret: never tell another site about it.
export const metadata: Metadata = { title: "Invitation · Inbox app", referrer: "no-referrer" };

/** What an invitation link offers. Someone who is signed out signs in first and comes back here. Looking at it does not use it up. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const user = await currentUser();
  if (!user) return null;
  const { token } = await params;
  const offer = await readInvitation(getDb(), token, user);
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
      <PageHeader title={`Join ${offer.team ?? offer.mailbox}`} description={offer.from ? `${offer.from} invited you to share a mailbox.` : "You are invited to share a mailbox."} />
      <Card>
        <Stack gap={5}>
          <DescriptionList items={[
            { term: "Mailbox", detail: <span style={{ overflowWrap: "anywhere" }}>{offer.mailbox}</span> },
            { term: "Your role", detail: <><strong>{ROLE_WORDS[offer.role].label}.</strong> {ROLE_WORDS[offer.role].about}</> },
            ...(offer.note ? [{ term: "Note", detail: <span style={{ overflowWrap: "anywhere" }}>{offer.note}</span> }] : []),
            { term: "Works until", detail: <DateTime value={offer.expiresAt} /> },
            { term: "You join as", detail: <span style={{ overflowWrap: "anywhere" }}>{user.email}</span> },
          ]} />
          <p style={{ margin: 0 }}>The team sees your name and address, when you were last here, and what you do in this mailbox. They cannot see your own mailboxes.</p>
          {offer.already ? <Stack gap={3}><Alert tone="info" title="You are already in this team">The link is still unused.</Alert><Row><LinkButton href="/team">Open the team</LinkButton></Row></Stack> : <AcceptInvitation token={token} />}
        </Stack>
      </Card>
    </>
  );
}
