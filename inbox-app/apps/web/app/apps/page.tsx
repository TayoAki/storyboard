import { appsFromEnv, catalogueFacts, getApp, getDb, listConnections, refreshCatalogue, searchApps } from "@app/db";
import { AppSearch } from "@/components/apps/AppControls";
import { AppTile, YourApp } from "@/components/apps/AppTile";
import { AutoRefresh } from "@/components/Buttons";
import { pageHref, pageOf, text } from "@/components/tools/FilterLinks";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, EmptyState, LinkButton, PageHeader, Pagination, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apps · Inbox app" };
const PAGE = 24;

export default async function AppsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const query = await searchParams;
  const words = text(query.q) ?? "";
  const category = text(query.category) ?? "";
  const page = pageOf(query.page);
  const set = appsFromEnv() !== null;
  const [facts, found, all] = await Promise.all([catalogueFacts(db), searchApps(db, { words, category: category || undefined, limit: PAGE, offset: (page - 1) * PAGE }), listConnections(db, account.id)]);
  if (set) await refreshCatalogue(db, facts.listedAt);
  const yours = all.filter((entry) => entry.app);
  const logos = new Map(await Promise.all([...new Set(yours.map((entry) => entry.app!))].map(async (slug) => [slug, (await getApp(db, slug))?.logo ?? null] as const)));
  const looking = Boolean(words || category);
  return (
    <>
      {(yours.some((entry) => entry.status === "checking") || (set && !facts.total)) && <AutoRefresh seconds={3} />}
      <PageHeader title="Apps" description="Connect the services you work with. Your rules and the assistant can then use them, and you see every change before it is made." actions={<LinkButton href="/tools">Connected tools</LinkButton>} />
      <RoleNote need="mailbox" />
      <Stack gap={6}>
        {text(query.problem) && <Alert tone="bad" title="It was not connected">{text(query.problem)}</Alert>}
        {!set && <Alert tone="warn" title="Apps are not set up on this server">Whoever runs it has to set COMPOSIO_API_KEY.</Alert>}
        {yours.length > 0 && !looking && page === 1 && <Section title="Your apps"><ul className="app-grid">{yours.map((entry) => <YourApp key={entry.id} connection={entry} logo={logos.get(entry.app!) ?? null} />)}</ul></Section>}
        {facts.total > 0 ? (
          <Section title={looking ? `${found.total.toLocaleString("en")} ${found.total === 1 ? "app" : "apps"} found` : `All ${facts.total.toLocaleString("en")} apps`}>
            <Stack gap={4}>
              <AppSearch key={`${words}|${category}`} words={words} category={category} categories={facts.categories} />
              {found.apps.length ? <ul className="app-grid">{found.apps.map((app) => <AppTile key={app.slug} app={app} connected={yours.some((entry) => entry.app === app.slug)} />)}</ul>
                : <EmptyState icon="search" title="No app is called that" description="Try one word of its name, or another category." action={<LinkButton href="/apps">Show all apps</LinkButton>} />}
              {found.total > PAGE && <Pagination page={page} pageCount={Math.ceil(found.total / PAGE)} hrefFor={pageHref("/apps", { q: words, category })} />}
            </Stack>
          </Section>
        ) : set && <EmptyState icon="refresh" title="Fetching the list of apps" description="This takes a few seconds the first time. The page fills by itself." />}
      </Stack>
    </>
  );
}
