import { appsFromEnv, appUse, catalogueFacts, getDb, refreshCatalogue, searchApps } from "@app/db";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Text } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { FilterLinks, pageHref, pageOf, text } from "@/components/tools/FilterLinks";
import { Alert, Badge, Button, Input, Pagination, Row, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apps · Admin" };
const PAGE = 50;

export default async function AdminAppsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOperator();
  const db = getDb();
  const query = await searchParams;
  const words = text(query.q) ?? "";
  const all = query.show === "all" || undefined;
  const page = pageOf(query.page);
  const [facts, found, used] = await Promise.all([
    catalogueFacts(db), searchApps(db, { words, way: all ? undefined : "setup", limit: PAGE, offset: (page - 1) * PAGE }),
    appUse(db),
  ]);
  const set = appsFromEnv() !== null;
  if (set) await refreshCatalogue(db, facts.listedAt);
  return (
    <>
      <AdminHeader title="Apps" description="Some services only let apps in that are registered with them. Register yours there, and enter the details here once: then every customer can connect it." />
      <Stack gap={4}>
        {!set && <Alert tone="warn" title="COMPOSIO_API_KEY is not set">No app can be connected.</Alert>}
        <span className="ui-muted">{facts.ready.toLocaleString("en")} of {facts.total.toLocaleString("en")} apps can be connected now.</span>
        <Row gap={3}>
          <form action="/admin/apps"><Row gap={2}>{all && <input type="hidden" name="show" value="all" />}<Input style={{ width: 240 }} name="q" defaultValue={words} aria-label="Search apps" placeholder="Search apps" /><Button type="submit">Search</Button></Row></form>
          <FilterLinks label="Which" base="/admin/apps" name="show" all="Need registering first" value={all && "all"} options={[{ value: "all", label: "Every app" }]} keep={{ q: words || undefined }} />
        </Row>
        <SimpleTable caption="Apps" columns={[{ header: "App" }, { header: "State" }, { header: "Mailboxes", align: "right" }]}
          rows={found.apps.map((app) => ({ key: app.slug, cells: [
            <Text key="n">{app.way === "setup" || app.scheme?.startsWith("OAUTH") ? <Link href={`/admin/apps/${app.slug}`}>{app.name}</Link> : app.name} <span className="ui-muted">{app.description.slice(0, 120)}{app.description.length > 120 && "…"}</span></Text>,
            <span key="s" style={{ whiteSpace: "nowrap" }}><Badge tone={app.ready ? "good" : "neutral"}>{app.own ? "Your own registration" : app.ready ? "Ready" : "Needs registering"}</Badge></span>, used.find((entry) => entry.app === app.slug)?.n ?? 0,
          ] }))} />
        {found.total > PAGE && <Pagination page={page} pageCount={Math.ceil(found.total / PAGE)} hrefFor={pageHref("/admin/apps", { q: words, show: all && "all" })} />}
      </Stack>
    </>
  );
}
