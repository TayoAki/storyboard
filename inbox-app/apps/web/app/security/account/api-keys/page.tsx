import { may } from "@app/core";
import { getDb, listApiKeys, listMembers } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { RevokeButton } from "@/components/security/Actions";
import { SecurityHeader } from "@/components/security/Headers";
import { plural, SCOPE } from "@/components/security/words";
import { Badge, Card, DateTime, DescriptionList, EmptyState, LinkButton, RelativeTime, Section, SimpleTable, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "API keys · Security · Inbox app" };
const DAY = 86_400_000;

export default async function ApiKeysPage() {
  const member = await currentMember();
  const header = <SecurityHeader title="API keys" description={member ? <>Programs that can reach <span style={{ overflowWrap: "anywhere" }}>{member.account.email}</span> without signing in.</> : undefined} actions={<><HelpLink article="connections-and-keys" /><LinkButton href="/developers" icon="key">Make or change keys</LinkButton></>} />;
  if (!member) return <>{header}<EmptyState icon="inbox" title="No mailbox yet" description="Keys belong to a mailbox." action={<LinkButton href="/accounts">Add a mailbox</LinkButton>} /></>;
  const db = getDb();
  const [keys, people] = await Promise.all([listApiKeys(db, member.account.id), listMembers(db, member.account.id)]);
  const names = new Map(people.map((person) => [person.id, person.name?.trim() || person.email]));
  const active = keys.filter((key) => key.state === "active");
  const ended = keys.filter((key) => key.state !== "active");
  const idle = (key: (typeof keys)[number]) => (key.lastUsedAt ?? key.createdAt).getTime() < Date.now() - 60 * DAY;
  return (
    <>
      {header}
      <Stack gap={6}>
        <Section title={active.length ? `${plural(active.length, "key")} in use` : "Keys in use"}>
          <Stack gap={3}>
            {active.length === 0 && <EmptyState compact icon="key" title="No key works right now" description="Nothing outside the app can reach this mailbox’s records with a key." />}
            {active.map((key) => {
              const mine = key.createdBy === member.user.id;
              return (
                <Card key={key.id} title={key.name} actions={mine || may(member.actor, "team") ? <RevokeButton url={`/api/security/keys/${encodeURIComponent(key.id)}`} title={`Revoke “${key.name}”?`} message="Whatever uses this key stops working at once. A revoked key cannot be turned back on." done="Key revoked" /> : undefined}>
                  <Stack gap={3}>
                    {(idle(key) || !key.expiresAt) && <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap" }}>{idle(key) && <Badge tone="warn" icon="clock">Not used for 60 days</Badge>}{!key.expiresAt && <Badge tone="warn">No end date</Badge>}</div>}
                    <DescriptionList items={[
                      { term: "May", detail: key.scopes.map((scope) => SCOPE[scope] ?? scope).join(", ") },
                      { term: "Acts for", detail: mine ? "You" : names.get(key.createdBy) ?? "Someone who left" },
                      { term: "Starts with", detail: <code>{key.prefix}</code> },
                      { term: "Last used", detail: key.lastUsedAt ? <><RelativeTime value={key.lastUsedAt} />, {plural(key.useCount, "request")} in all</> : "Never" },
                      { term: "Ends", detail: key.expiresAt ? <DateTime value={key.expiresAt} dateOnly /> : "Never, until someone revokes it" },
                    ]} />
                  </Stack>
                </Card>
              );
            })}
          </Stack>
        </Section>
        {ended.length > 0 && (
          <Section title="Keys that no longer work">
            <Card flush><SimpleTable caption="Keys that no longer work" columns={[{ header: "Name" }, { header: "Why" }, { header: "Made" }]} rows={ended.map((key) => ({ key: key.id, cells: [key.name, key.state === "revoked" ? "Revoked" : "Reached its end date", <DateTime key="made" value={key.createdAt} dateOnly />] }))} /></Card>
          </Section>
        )}
      </Stack>
    </>
  );
}
