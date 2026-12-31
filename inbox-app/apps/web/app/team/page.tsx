import { ROLE_WORDS } from "@app/core";
import { getDb, getTeamSettings, memberName } from "@app/db";
import Link from "next/link";
import { SampleButton } from "@/components/team/Forms";
import { TeamHeader } from "@/components/team/TeamHeader";
import { plural, ROLE_TONE } from "@/components/team/text";
import { Alert, Avatar, Badge, Card, Grow, LinkButton, RelativeTime, Row, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team · Inbox app" };

/** Everyone in this mailbox. */
export default async function TeamPage() {
  const page = await teamPage();
  if (!page) return null;
  const { name } = await getTeamSettings(getDb(), page.account.id);
  const manage = page.can("team");
  const alone = page.members.length === 1;
  return (
    <>
      <TeamHeader title={name ?? "Team"} description={<>People who share the mailbox <strong>{page.account.email}</strong>. Your other mailboxes have teams of their own.</>}
        actions={manage && <><LinkButton href="/team/invitations">Invitations</LinkButton><LinkButton href="/team/invitations/new" variant="primary" icon="plus">Invite someone</LinkButton></>} />
      <Stack gap={5}>
        {alone && (
          <Alert title="You are the only one here" actions={page.account.provider === "sandbox" && manage ? <SampleButton /> : undefined}>
            Invite someone to share the work: assign conversations, comment among yourselves and decide who approves what. Until then nothing about the app changes for you.
          </Alert>
        )}
        <Card flush>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {page.members.map((person, index) => (
              <li key={person.id} style={{ padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>
                <Row gap={3} align="start" nowrap>
                  <Avatar name={memberName(person)} />
                  <Grow style={{ minWidth: 0 }}>
                    <Row gap={2}><Link href={`/team/members/${encodeURIComponent(person.id)}`} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{memberName(person)}</Link>{person.id === page.user.id && <span className="ui-muted">you</span>}<Badge tone={ROLE_TONE[person.role]}>{ROLE_WORDS[person.role].label}</Badge></Row>
                    <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{person.name ? `${person.email} · ` : ""}{plural(person.assigned, "open conversation")} · {person.lastSeenAt ? <>last here <RelativeTime value={person.lastSeenAt} /></> : "has not signed in lately"}</div>
                  </Grow>
                </Row>
              </li>
            ))}
          </ul>
        </Card>
        <Row gap={2}><LinkButton href="/team/roles" size="sm" icon="info">What each role may do</LinkButton>{page.actor.role === "owner" ? !alone && <LinkButton href="/team/transfer" size="sm">Hand over ownership</LinkButton> : <LinkButton href="/team/leave" size="sm">Leave this team</LinkButton>}</Row>
      </Stack>
    </>
  );
}
