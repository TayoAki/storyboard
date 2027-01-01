import { companyPeople } from "@app/db";
import { PaidNote } from "@/components/billing/PaidNote";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { HandOver, LeaveCompany, NameForm } from "@/components/company/Forms";
import { Card, LinkButton, Section, Stack } from "@/components/ui";
import { inCompany, personName } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · Company · Inbox app" };

export default async function CompanySettingsPage() {
  const page = await inCompany();
  if (!page) return null;
  const { company, db, user } = page;
  const people = await companyPeople(db, company.id);
  const others = people.filter((person) => person.id !== user.id).map((person) => ({ id: person.id, name: personName(person) }));
  const mine = people.find((person) => person.id === user.id)?.mailboxes.filter((box) => box.role === "owner") ?? [];
  return (
    <>
      <CompanyHeader eyebrow={company.name} title="Settings" />
      <Stack gap={6}>
        <Card title="Name"><NameForm id={company.id} name={company.name} readOnly={!page.runs} /></Card>
        {page.owns && (
          <Card title="Hand over the company" description="The new owner looks after people and the plan. You stay as an admin.">
            {others.length === 0 ? <p style={{ margin: 0 }}>Nobody else is in the company yet.</p> : <Stack gap={4}><PaidNote userId={user.id} companyId={company.id} when="hand_over" /><HandOver id={company.id} people={others} /></Stack>}
          </Card>
        )}
        <Card title="Leave the company">
          {mine.length > 0 ? <Stack gap={3}><p style={{ margin: 0, overflowWrap: "anywhere" }}>You own {mine.map((box) => box.email).join(", ")}. Hand over or remove {mine.length === 1 ? "it" : "them"} first.</p><div><LinkButton size="sm" href="/accounts">Your mailboxes</LinkButton></div></Stack>
            : page.owns && others.length > 0 ? <p style={{ margin: 0 }}>You own the company. Hand it over first.</p>
            : <Stack gap={4}><PaidNote userId={user.id} companyId={company.id} when="leave" /><LeaveCompany id={company.id} name={company.name} last={others.length === 0} /></Stack>}
        </Card>
        <Section title="Another company" description="For work that is paid for separately, with its own people and plan."><Card><NameForm /></Card></Section>
      </Stack>
    </>
  );
}
