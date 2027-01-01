import { companyOfMailbox, type Db } from "@app/db";
import * as company from "@/app/api/company/[id]/route";
import * as invitations from "@/app/api/company/[id]/invitations/route";
import * as select from "@/app/api/company/[id]/select/route";
import { ACCOUNT } from "./helpers";

/** The company's part of auth-isolation-routes.test.ts: somebody of another company names this one. The routes that also name a person or an invitation, or that end something, are in company.test.ts. */
export async function companyFixtures(db: Db) {
  const companyId = (await companyOfMailbox(db, ACCOUNT))!;
  return { ownCompany: companyId };
}
export const COMPANY_ATTEMPTS = [
  { name: "rename the company", module: company, method: "PATCH", id: "ownCompany", body: { name: "Taken over" } },
  { name: "look at the company", module: select, method: "POST", id: "ownCompany" },
  { name: "invite into the company", module: invitations, method: "POST", id: "ownCompany", body: { role: "admin" } },
] as const;
