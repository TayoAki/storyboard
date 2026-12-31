import { getDb, workload } from "@app/db";
import Link from "next/link";
import { TeamHeader } from "@/components/team/TeamHeader";
import { BarChart, Card, Grid, LinkButton, RelativeTime, SimpleTable, Stack, StatCard } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workload · Team · Inbox app" };

export default async function WorkloadPage() {
  const page = await teamPage();
  if (!page) return null;
  const { people, unassigned } = await workload(getDb(), page.account.id);
  const sum = (key: "open" | "waiting" | "doneWeek") => people.reduce((total, person) => total + person[key], 0);
  const list = (status: string, who: string) => `/team/conversations?${new URLSearchParams({ status, who })}`;
  return (
    <>
      <TeamHeader eyebrow="Team" title="Workload" description="Conversations the team has taken on. Mail nobody has assigned, commented on or given a status is not counted." />
      <Stack gap={5}>
        <Grid min={180}>
          <StatCard label="Open" value={sum("open") + unassigned.open} hint={unassigned.open ? <Link href={list("open", "none")}>{unassigned.open} with nobody</Link> : "All of them have someone"} />
          <StatCard label="Waiting on them" value={sum("waiting") + unassigned.waiting} />
          <StatCard label="Done in the last 7 days" value={sum("doneWeek")} hint="Of those still assigned to someone" />
        </Grid>
        {sum("open") > 0 && <Card title="Open conversations per person"><BarChart label="Open conversations per person" data={people.filter((person) => person.role !== "viewer").map((person) => ({ label: person.name, value: person.open }))} height={180} /></Card>}
        <Card flush>
          <SimpleTable caption="Workload per person" columns={[{ header: "Person" }, { header: "Open", align: "right" }, { header: "Oldest open" }, { header: "Waiting", align: "right" }, { header: "Done, 7 days", align: "right" }, { header: "Decided, 7 days", align: "right" }, { header: "Sent, 7 days", align: "right" }]}
            rows={people.map((person) => ({ key: person.userId, cells: [
              <Link key="name" href={`/team/members/${encodeURIComponent(person.userId)}`}>{person.name}</Link>, person.open ? <Link key="open" href={list("open", person.userId)}>{person.open}</Link> : 0,
              person.oldestOpenAt ? <RelativeTime key="old" value={person.oldestOpenAt} /> : "–", person.waiting, person.doneWeek, person.decidedWeek, person.sentWeek,
            ] }))} />
        </Card>
        {unassigned.oldestOpenAt && <Card tone="warn" title="Nobody has these"><p style={{ marginTop: 0 }}>The oldest has been open since <RelativeTime value={unassigned.oldestOpenAt} />.</p><LinkButton href={list("open", "none")}>See them</LinkButton></Card>}
      </Stack>
    </>
  );
}
