import { may, NEED_WORDS, NEEDS, ROLE_WORDS, ROLES } from "@app/core";
import { TeamHeader } from "@/components/team/TeamHeader";
import { ROLE_TONE } from "@/components/team/text";
import { Badge, Card, Grid, Icon, LinkButton, SimpleTable, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Roles · Team · Inbox app" };

/** Drawn from the same function the server asks on every request, with this team's settings. */
export default async function RolesPage() {
  const page = await teamPage();
  if (!page) return null;
  const roles = [...ROLES].reverse();
  const policy = page.actor.policy;
  return (
    <>
      <TeamHeader eyebrow="Team" title="What each role may do" description="The same everywhere: in the app, with an API key and from Telegram." actions={page.can("team") && <LinkButton href="/team/settings">Change what members may do</LinkButton>} />
      <Stack gap={5}>
        <Grid min={200}>{roles.map((role) => <Card key={role} fill title={<Badge tone={ROLE_TONE[role]}>{ROLE_WORDS[role].label}</Badge>}>{ROLE_WORDS[role].about}{role === page.actor.role && <strong> This is you.</strong>}</Card>)}</Grid>
        <Card flush>
          <SimpleTable caption="What each role may do" columns={[{ header: "May" }, ...roles.map((role) => ({ header: ROLE_WORDS[role].label, align: "center" as const }))]}
            rows={NEEDS.map((need) => ({ key: need, cells: [
              <div key="need" style={{ minWidth: 180 }}><strong>{NEED_WORDS[need].about}</strong></div>,
              ...roles.map((role) => (may({ role, policy }, need) ? <Icon key={role} name="check" label="Yes" /> : <span key={role} className="ui-muted" aria-label="No">–</span>)),
            ] }))} />
        </Card>
        <p className="ui-muted" style={{ margin: 0 }}>An API key can do no more than the person who made it, at that moment. Rules an admin has locked cannot be changed by members, whatever this table says.</p>
      </Stack>
    </>
  );
}
