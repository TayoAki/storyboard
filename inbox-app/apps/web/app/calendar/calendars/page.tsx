import { getDb, listCalendars } from "@app/db";
import Link from "next/link";
import { NewCalendarButton, VisibleSwitch } from "@/components/calendar/controls";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { ColorDot } from "@/components/calendar/Views";
import { Badge, Card, EmptyState, PageHeader, SectionNav, SimpleTable } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function CalendarsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const calendars = await listCalendars(getDb(), account.id);
  return (
    <>
      <PageHeader title="Calendars" eyebrow="Calendar" description="Keep different parts of your life apart, and choose which of them make you busy." actions={<NewCalendarButton />} />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      {calendars.length === 0 ? <EmptyState icon="calendar" title="No calendars yet" description="One is made for you with your first event. You can also add your own now." /> : (
        <Card flush>
          <SimpleTable caption="Calendars" columns={[{ header: "Calendar" }, { header: "Events", align: "right" }, { header: "Makes you busy" }, { header: "In the views" }]} rows={calendars.map((calendar) => ({
            key: calendar.id, cells: [
              <span key="n" style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><ColorDot color={calendar.color} /><Link href={`/calendar/calendars/${calendar.id}`}>{calendar.name}</Link>{calendar.isDefault && <Badge tone="accent">New events</Badge>}{calendar.readOnly && <Badge>Outside, read only</Badge>}</span>,
              calendar.events, calendar.countsBusy ? "Yes" : "No", <VisibleSwitch key="v" id={calendar.id} name={calendar.name} visible={calendar.visible} />,
            ],
          }))} />
        </Card>
      )}
    </>
  );
}
