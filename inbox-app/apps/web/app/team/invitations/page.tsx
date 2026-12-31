import { ROLE_WORDS } from "@app/core";
import { getDb, listInvitations } from "@app/db";
import { RevokeInvitation } from "@/components/team/SeenButton";
import { TeamHeader } from "@/components/team/TeamHeader";
import { ROLE_TONE } from "@/components/team/text";
import { Badge, Card, DateTime, EmptyState, Grow, LinkButton, RelativeTime, Row, Stack, type Tone } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitations · Team · Inbox app" };

const STATE: Record<string, { label: string; tone: Tone }> = { open: { label: "Open", tone: "info" }, accepted: { label: "Accepted", tone: "good" }, revoked: { label: "Withdrawn", tone: "neutral" }, expired: { label: "Expired", tone: "neutral" } };

export default async function InvitationsPage() {
  const page = await teamPage();
  if (!page) return null;
  const manage = page.can("team");
  const invitations = manage ? await listInvitations(getDb(), page.account.id) : [];
  return (
    <>
      <TeamHeader eyebrow="Team" title="Invitations" description="Links that let someone join this mailbox. A link is shown once, works for one person, and stops working when it expires or you withdraw it." actions={manage && <LinkButton href="/team/invitations/new" variant="primary" icon="plus">Invite someone</LinkButton>} />
      {!manage ? <EmptyState icon="lock" title="Only the owner and admins invite people" /> : invitations.length === 0 ? <EmptyState icon="mail" title="No invitations yet" action={<LinkButton href="/team/invitations/new">Invite someone</LinkButton>} /> : (
        <Stack gap={3}>
          {invitations.map((invitation) => (
            <Card key={invitation.id}>
              <Row gap={3} align="start">
                <Grow style={{ flexBasis: 240 }}>
                  <Row gap={2}><strong style={{ overflowWrap: "anywhere" }}>{invitation.email ?? "Anyone with the link"}</strong><Badge tone={ROLE_TONE[invitation.role]}>{ROLE_WORDS[invitation.role].label}</Badge><Badge tone={STATE[invitation.state]!.tone}>{STATE[invitation.state]!.label}</Badge></Row>
                  <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>
                    {invitation.createdBy ? `By ${invitation.createdBy}, ` : ""}<RelativeTime value={invitation.createdAt} />.{" "}
                    {invitation.state === "open" && <>Works until <DateTime value={invitation.expiresAt} />.</>}
                    {invitation.state === "accepted" && <>Used by {invitation.acceptedBy ?? "someone"} on <DateTime value={invitation.acceptedAt!} dateOnly />.</>}
                    {invitation.note && <> “{invitation.note}”</>}
                  </div>
                </Grow>
                {invitation.state === "open" && <RevokeInvitation id={invitation.id} />}
              </Row>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
