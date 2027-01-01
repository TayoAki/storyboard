import { runsCompany } from "@app/core";
import { companyOf, currentCompany, getDb, myCompanies, recordAudit, type CompanyResult, type OwnCompany } from "@app/db";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { answer, readBody } from "@/app/api/team/shared";
import { currentSession } from "./account";
import { requirePerson, type Person } from "./security/person";

/** What the company screens start from. Null when signed out; `company` is null for somebody who is in none yet. */
export async function companyPage() {
  const session = await currentSession();
  if (!session) return null;
  const db = getDb();
  const [company, all] = await Promise.all([currentCompany(db, session), myCompanies(db, session.user.id)]);
  return { user: session.user, db, company, all, runs: runsCompany(company?.role), owns: company?.role === "owner" };
}
/** For the screens below the first one, which all need a company. */
export async function inCompany() {
  const page = await companyPage();
  return page?.company ? { ...page, company: page.company } : null;
}
export const personName = (person: { name: string | null; email: string }) => person.name?.trim() || person.email;

type Caller = Person & { company: OwnCompany; by: { companyId: string; userId: string; name: string } };
/**
 * For a route under /api/company/[id]: the caller and the company the address
 * names, never "the current one", so a tab that shows another company cannot
 * change this one by accident. Somebody who is not in it gets "not found".
 */
export async function companyCaller(params: Promise<{ id: string }>): Promise<Caller | NextResponse> {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const company = await companyOf(person.db, person.userId, (await params).id);
  if (!company) return NextResponse.json({ error: "That company was not found." }, { status: 404 });
  return { ...person, company, by: { companyId: company.id, userId: person.userId, name: personName(person.session.user) } };
}
/** A command about a company, from the body to the answer. What may be done is decided in packages/db/src/companies.ts. */
export async function companyCommand<T extends z.ZodType>(request: Request, params: Promise<{ id: string }>, schema: T, problem: string, run: (caller: Caller, body: z.output<T>) => Promise<CompanyResult>, kind?: string): Promise<NextResponse> {
  const caller = await companyCaller(params);
  if (caller instanceof NextResponse) return caller;
  const body = await readBody(request, schema, problem);
  if (body.refused) return body.refused;
  const result = await run(caller, body.data!);
  if (result.ok && kind) await recordAudit(caller.db, { userId: caller.userId, kind, detail: { company: caller.company.name } });
  return answer(result);
}
