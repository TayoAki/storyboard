import { COMPANY_ROLE_WORDS } from "@app/core";
import { companyPeople, openCompanyInvitations } from "@app/db";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { PersonActions, WithdrawInvitation } from "@/components/company/Forms";
import { Avatar, Badge, Card, DateTime, Grow, LinkButton, RelativeTime, Row, Section, Stack } from "@/components/ui";
import { inCompany, personName } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "People · Company · Inbox app" };
const TONE = { owner: "accent", admin: "info", member: "neutral" } as const;

export default async function CompanyPeoplePage() {
  const page = await inCompany();
  if (!page) return null;
  const { company, db } = page;
  const [people, open] = await Promise.all([companyPeople(db, company.id), page.runs ? openCompanyInvitations(db, company.id) : []]);
  return (
    <>
      <CompanyHeader eyebrow={company.name} title="People" description="Everybody in the company, and the mailboxes they work in." actions={page.runs && <LinkButton href="/company/people/invite" variant="primary" icon="plus">Invite someone</LinkButton>} />
      <Stack gap={6}>
        <Card flush>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {people.map((person, index) => {
              const me = person.id === page.user.id;
              return (
                <li key={person.id} style={{ padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>
                  <Row gap={3} align="start">
                    <Avatar name={personName(person)} />
                    <Grow style={{ minWidth: 0, flexBasis: 220 }}>
                      <Row gap={2}><strong style={{ overflowWrap: "anywhere" }}>{personName(person)}</strong>{me && <span className="ui-muted">you</span>}<Badge tone={TONE[person.role]}>{COMPANY_ROLE_WORDS[person.role].label}</Badge></Row>
                      <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{person.name ? `${person.email} · ` : ""}{person.lastSeenAt ? <>last here <RelativeTime value={person.lastSeenAt} /></> : "has not signed in lately"}</div>
                      <div style={{ overflowWrap: "anywhere" }}>{person.mailboxes.length ? person.mailboxes.map((box) => box.email).join(", ") : <span className="ui-muted">No mailbox yet, so not counted for the plan</span>}</div>
                    </Grow>
                    {!me && person.role !== "owner" && <PersonActions id={company.id} person={{ id: person.id, name: personName(person), role: person.role }} boxes={person.mailboxes.length} mayRole={page.owns} mayRemove={page.owns || (page.runs && person.role === "member")} />}
                  </Row>
                </li>
              );
            })}
          </ul>
        </Card>
        {open.length > 0 && (
          <Section title="Open invitations" description="Each link works for one person until it is used, withdrawn or too old.">
            <Stack gap={3}>
              {open.map((invitation) => (
                <Card key={invitation.id}>
                  <Row gap={3} align="start">
                    <Grow style={{ flexBasis: 220 }}>
                      <Row gap={2}><strong style={{ overflowWrap: "anywhere" }}>{invitation.email ?? "Anyone with the link"}</strong><Badge tone={TONE[invitation.role]}>{COMPANY_ROLE_WORDS[invitation.role].label}</Badge></Row>
                      <div className="ui-muted">{invitation.createdBy ? `By ${invitation.createdBy}. ` : ""}Works until <DateTime value={invitation.expiresAt} dateOnly />.</div>
                    </Grow>
                    <WithdrawInvitation id={company.id} invitation={invitation.id} />
                  </Row>
                </Card>
              ))}
            </Stack>
          </Section>
        )}
      </Stack>
    </>
  );
}
