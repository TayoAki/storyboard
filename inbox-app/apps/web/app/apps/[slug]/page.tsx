import { appsFromEnv, getApp, getDb, listConnections, listToolCalls, searchActions } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionSearch, AppSettings, ConnectApp } from "@/components/apps/AppControls";
import { AppLogo } from "@/components/apps/AppLogo";
import { AutoRefresh } from "@/components/Buttons";
import { CallsTable } from "@/components/tools/CallsTable";
import { CheckButton, ConnectionName } from "@/components/tools/ConnectionControls";
import { FilterLinks, oneOf, pageHref, pageOf, text } from "@/components/tools/FilterLinks";
import { RoleNote } from "@/components/tools/RoleNote";
import { ConnectionBadge, Wrap } from "@/components/tools/status";
import { Alert, Badge, Card, EmptyState, Grid, LinkButton, PageHeader, Pagination, RelativeTime, Row, Section, SimpleTable, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "App · Inbox app" };
const PAGE = 25;
/** What the app does by itself with some of them. */
const OWN_USE: Record<string, { title: string; text: string; href: string; label: string }> = {
  microsoft_teams: { title: "The assistant can answer you in Teams", text: "In the chat you have with yourself.", href: "/channels/teams", label: "Assistant in Teams" },
  ...Object.fromEntries(["googledrive", "one_drive"].map((slug) => [slug, { title: "Attachments can go here by themselves", text: "You choose the folders and say what belongs where.", href: "/attachments", label: "Attachments" }])),
};
const HOW = { open: "There is nothing to sign in to.", sign_in: "You sign in on its own page and choose what to allow. Your password never reaches this app.", key: "You paste a key from its settings on a page of Composio, which keeps it. The key never reaches this app.", setup: "" };

export default async function AppPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) return null;
  const { account } = member;
  const db = getDb();
  const slug = (await params).slug;
  const query = await searchParams;
  const [app, all] = await Promise.all([getApp(db, slug), listConnections(db, account.id)]);
  const yours = all.filter((entry) => entry.app === slug);
  if (!app && !yours.length) notFound();
  const name = app?.name ?? yours[0]!.name;
  const chosen = yours.find((entry) => entry.id === query.account) ?? yours[0];
  const words = text(query.q) ?? "";
  const kind = oneOf(query.kind, ["reads", "changes"]);
  const page = pageOf(query.page);
  const [found, recent, people] = await Promise.all([
    chosen ? searchActions(db, account.id, { connectionId: chosen.id, words, kind, limit: PAGE, offset: (page - 1) * PAGE }) : null,
    chosen ? listToolCalls(db, account.id, { connectionId: chosen.id, limit: 5 }) : null,
    db.query<{ n: number }>("select count(*)::int as n from mailbox_members where mailbox_id = $1", [account.id]),
  ]);
  const keep = { account: chosen?.id, q: words || undefined, kind };
  const problem = typeof query.problem === "string" ? query.problem.slice(0, 200) : null;
  const connect = app?.ready && appsFromEnv() !== null;
  return (
    <>
      {chosen?.status === "checking" && <AutoRefresh seconds={2} />}
      <PageHeader eyebrow={<Link href="/apps">Apps</Link>} title={<span className="app-title"><AppLogo name={name} logo={app?.logo ?? null} size={36} />{chosen ? <ConnectionName key={chosen.id} connection={{ id: chosen.id, name: chosen.name }} /> : name}</span>} description={app?.description}
        actions={chosen ? <><ConnectionBadge status={chosen.status} /><CheckButton connection={chosen} />{connect && app.way !== "open" && <ConnectApp slug={slug} name={name} way={app.way} variant="secondary">Connect another account</ConnectApp>}</> : connect && <ConnectApp slug={slug} name={name} way={app.way} size="md" />} />
      <RoleNote need="mailbox" />
      <Stack gap={5}>
        {problem && <Alert tone="bad" title="It was not connected">{problem}</Alert>}
        {app && !chosen && !app.ready && <Alert tone="info" title={`${name} only lets registered apps in`}>Whoever runs this app has to register it with {name} first. After that, everyone can connect with a press.</Alert>}
        {app && !chosen && app.ready && (
          <Card title={`Connect ${name}`} description={HOW[app.way]}>
            <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
              <li>The assistant can find things in {name} for you, and prepare {app.actions.toLocaleString("en")} kinds of action.</li>
              <li>A rule can use it when an email arrives.</li>
              <li>Nothing is changed in {name} until you have seen what would be sent and pressed the button.</li>
            </ul>
          </Card>
        )}
        {OWN_USE[slug] && (chosen || app?.ready) && <Alert tone="info" title={OWN_USE[slug].title} actions={<LinkButton size="sm" href={OWN_USE[slug].href}>{OWN_USE[slug].label}</LinkButton>}>{OWN_USE[slug].text}</Alert>}
        {yours.length > 1 && <Row gap={1}>{yours.map((entry) => <LinkButton key={entry.id} size="sm" href={`/apps/${slug}?account=${entry.id}`} variant={entry.id === chosen?.id ? "secondary" : "ghost"} aria-current={entry.id === chosen?.id ? "true" : undefined}>{entry.name}</LinkButton>)}</Row>}
        {chosen?.error && <Alert tone="bad" title="It is not working"><Stack gap={3}><span>{chosen.error}</span>{connect && chosen.appAccountId && <div><ConnectApp slug={slug} name={name} way={app.way} again={chosen.id}>Sign in again</ConnectApp></div>}</Stack></Alert>}
        {chosen && found && (
          <>
            <Section title="What it can do" description="Ask the assistant in your own words, or press one to try it or put it in a rule.">
              <Stack gap={3}>
                <Row gap={3}><ActionSearch key={`${chosen.id}|${words}`} base={`/apps/${slug}?account=${chosen.id}${kind ? `&kind=${kind}` : ""}`} words={words} /><FilterLinks label="Kind" base={`/apps/${slug}`} name="kind" value={kind} options={[{ value: "reads", label: "Looks up" }, { value: "changes", label: "Changes" }]} keep={{ account: chosen.id, q: words || undefined }} /></Row>
                <Card flush>
                  <SimpleTable caption={`What ${name} can do`} columns={[{ header: "Action" }, { header: "What it does" }, { header: "" }]}
                    rows={found.actions.map((action) => ({ key: action.id, cells: [
                      <Wrap key="n" min={170}><Link href={`/tools/connections/${chosen.id}/tools/${action.id}`}>{action.title}</Link></Wrap>,
                      <Wrap key="d" min={220}>{action.description.slice(0, 160)}{action.description.length > 160 && "…"}</Wrap>,
                      <Row key="k" gap={1} style={{ whiteSpace: "nowrap" }}><Badge tone={action.reads ? "neutral" : "info"}>{action.reads ? "Looks up" : "Changes"}</Badge>{!action.allowed && <Badge tone="warn">Switched off</Badge>}</Row>,
                    ] }))}
                    empty={<EmptyState compact icon="search" title={chosen.status === "checking" ? "Finding out what it can do" : chosen.status === "paused" ? "It is paused" : words || kind ? "Nothing fits" : "Nothing known yet"} />} />
                </Card>
                {found.total > PAGE && <Pagination page={page} pageCount={Math.ceil(found.total / PAGE)} hrefFor={pageHref(`/apps/${slug}`, keep)} />}
              </Stack>
            </Section>
            <Grid min={320} gap={5} style={{ alignItems: "start" }}>
              <AppSettings key={chosen.id} connection={chosen} appName={name} team={people[0]!.n > 1} />
              <Card title="Checked"><span className="ui-muted">{chosen.lastCheckedAt ? <>Last looked at <RelativeTime value={chosen.lastCheckedAt} />.</> : "Not looked at yet."} {chosen.leftOut.length > 0 && `Left out because they are too large: ${chosen.leftOut.join(", ")}.`}</span></Card>
            </Grid>
            <Section title="Latest calls" actions={<LinkButton size="sm" href={`/tools/calls?connection=${chosen.id}`}>All {recent!.total}</LinkButton>}><Card flush><CallsTable caption="Latest calls to this app" calls={recent!.calls} empty="Nothing has been asked of it yet" /></Card></Section>
          </>
        )}
      </Stack>
    </>
  );
}
