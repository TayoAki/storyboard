import { plainAddress } from "@app/core";
import { OwnMeetingForm } from "@/components/meetings/forms";
import { loadAccount, oneParam, type Search } from "@/components/meetings/load";
import { LinkButton, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/** A meeting that is not in the calendar. ?with=<address> starts it with a person. */
export default async function NewMeetingPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const person = plainAddress(oneParam((await searchParams).with));
  return (
    <>
      <PageHeader title="Add a meeting" eyebrow="Meetings" description="For a call or a talk that is not in your calendar. It stays here and does not appear in the calendar." actions={<LinkButton href="/calendar/events/new" icon="calendar">Add it to the calendar instead</LinkButton>} />
      <OwnMeetingForm zone={base.zone.replace(/_/g, " ")} initial={{ title: "", day: base.today, startTime: "10:00", endTime: "10:30", location: "", people: person ? [person] : [] }} />
    </>
  );
}
