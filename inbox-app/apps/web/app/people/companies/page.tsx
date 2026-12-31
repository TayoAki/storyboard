import { COMPANY_SORTS, fieldValues, getDb, listCompanies } from "@app/db";
import Link from "next/link";
import { CompanyDialog } from "@/components/people/CompanyDialog";
import { one, type Params } from "@/components/people/filter";
import { day, plural } from "@/components/people/format";
import { CompanySearch } from "@/components/people/CompanySearch";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { PeopleNav } from "@/components/people/PeopleNav";
import { Card, EmptyState, PageHeader, Pagination, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 50;

/** Companies, by the domain people write from. */
export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = await searchParams;
  const db = getDb();
  const q = one(params.q)?.slice(0, 200) ?? "";
  const wanted = one(params.sort) ?? "last";
  const sort = (Object.hasOwn(COMPANY_SORTS, wanted) ? wanted : "last") as keyof typeof COMPANY_SORTS;
  const page = pageOf(params);
  const [{ companies, total }, fields, tz] = await Promise.all([listCompanies(db, account.id, { q, sort, page, pageSize: PAGE }), fieldValues(db, account.id, { type: "company", id: "" }), timezoneOf(account)]);
  const href = (next: number) => `/people/companies?${new URLSearchParams({ ...(q ? { q } : {}), ...(sort !== "last" ? { sort } : {}), page: String(next) })}`;
  return (
    <>
      <PageHeader title="Companies" description="Made from the domains people write from. Public mail services such as Gmail never count as a company." actions={<CompanyDialog fields={fields} />} />
      <PeopleNav />
      {total === 0 && !q ? (
        <EmptyState icon="users" title="No companies yet" description="They appear with the first person who writes from a company’s own domain." />
      ) : (
        <Stack gap={4}>
          <CompanySearch q={q} sort={sort} />
          <Card flush title={plural(total, "company", "companies")} footer={total > PAGE ? <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={href} /> : undefined}>
            <SimpleTable
              caption="Companies" columns={[{ header: "Company" }, { header: "People", align: "right" }, { header: "Open leads", align: "right" }, { header: "Emails", align: "right" }, { header: "Last contact" }]}
              empty={<EmptyState compact icon="search" title="No company matches" />}
              rows={companies.map((company) => ({
                key: company.id, cells: [
                  <div key="n" style={{ minWidth: 160, overflowWrap: "anywhere" }}><Link href={`/people/companies/${company.id}`}><strong>{company.name}</strong></Link><div className="ui-muted">{company.domain ?? "No domain"}</div></div>,
                  company.people.toLocaleString("en"), company.openLeads || "–", (company.emailsIn + company.emailsOut).toLocaleString("en"), <span key="l" style={{ whiteSpace: "nowrap" }}>{day(company.lastAt, tz)}</span>,
                ],
              }))}
            />
          </Card>
        </Stack>
      )}
    </>
  );
}
