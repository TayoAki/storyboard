import { toCsv } from "@app/core";
import { listLeads } from "@app/db";
import { csvFile, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { leadFilterFromParams } from "@/components/leads/filter";

/** The leads the list shows (the same address parameters) as a CSV file. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { filter, sort } = leadFilterFromParams(Object.fromEntries(new URL(request.url).searchParams));
    const { leads } = await listLeads(db, accountId, filter, { sort, pageSize: 10_000 });
    const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";
    return csvFile("leads", toCsv(
      ["Lead", "Person", "Email", "Company", "Stage", "Value", "Currency", "Source", "Owner", "Next step", "Next step on", "Lost reason", "Came in", "Closed", "Last contact"],
      leads.map((lead) => [lead.title, lead.contactName, lead.email, lead.companyName, lead.stageName, lead.valueCents === null ? "" : lead.valueCents / 100, lead.currency, lead.source, lead.ownerName, lead.nextStep, lead.nextStepOn, lead.lostReason, day(lead.createdAt), day(lead.closedAt), day(lead.lastAt)]),
    ));
  });
}
