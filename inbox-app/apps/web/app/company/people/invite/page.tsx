import { billingSetup, COMPANY_INVITE_DAYS, companyPlanStatus, paysPerPerson } from "@app/db";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { InviteToCompany } from "@/components/company/Forms";
import { EmptyState } from "@/components/ui";
import { inCompany } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invite someone · Company · Inbox app" };

export default async function InviteToCompanyPage() {
  const page = await inCompany();
  if (!page) return null;
  const { company, db } = page;
  const costs = billingSetup().on && (await paysPerPerson(db, company.id)) ? (await companyPlanStatus(db, company.id)).plan : null;
  return (
    <>
      <CompanyHeader eyebrow="People" title="Invite someone" description="They join the company and bring mailboxes of their own. Nobody sees anybody else’s mail. To share one mailbox, invite people on its Team screen instead." />
      {page.runs ? <InviteToCompany id={company.id} owner={page.owns} days={COMPANY_INVITE_DAYS} costs={costs && `${costs.name} costs ${costs.price}${costs.period ? ` ${costs.period}` : ""}. A new person counts from their first mailbox on, and Stripe charges only the days that are left.`} />
        : <EmptyState icon="lock" title="Only the owner and admins invite people" />}
    </>
  );
}
