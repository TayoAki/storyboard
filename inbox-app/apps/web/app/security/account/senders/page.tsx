import { may } from "@app/core";
import { blockedDomainsRuleState, getDb, listBlockedDomains, listColdAllowed } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { TurnRuleBackOn } from "@/components/security/Actions";
import { SecurityHeader } from "@/components/security/Headers";
import { BlockedDomains, TrustedSenders } from "@/components/security/Senders";
import { Alert, EmptyState, LinkButton, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trusted and blocked · Security · Inbox app" };

export default async function SendersPage() {
  const member = await currentMember();
  const header = <SecurityHeader title="Trusted and blocked" description={member ? <>Who gets a free pass and who is put away, in <span style={{ overflowWrap: "anywhere" }}>{member.account.email}</span>.</> : undefined} actions={<><HelpLink article="trusted-and-blocked-senders" /><LinkButton href="/senders" icon="users">Senders</LinkButton></>} />;
  if (!member) return <>{header}<EmptyState icon="inbox" title="No mailbox yet" action={<LinkButton href="/accounts">Add a mailbox</LinkButton>} /></>;
  const db = getDb();
  const [domains, trusted, rule] = await Promise.all([listBlockedDomains(db, member.account.id), listColdAllowed(db, member.account.id), blockedDomainsRuleState(db, member.account.id)]);
  const mayChange = may(member.actor, "mailbox");
  return (
    <>
      {header}
      <Stack gap={5}>
        {!mayChange && <Alert tone="info">Only the owner and admins can change these lists.</Alert>}
        {domains.length > 0 && !rule.enabled && mayChange && <TurnRuleBackOn />}
        <BlockedDomains mayChange={mayChange} domains={domains.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))} />
        <TrustedSenders mayChange={mayChange} trusted={trusted.map((row) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() }))} />
      </Stack>
    </>
  );
}
