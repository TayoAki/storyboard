import { leaveCompany } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCommand } from "@/lib/company";

/** Leave the company and every mailbox in it. The owner cannot while others are there, and nobody can who still owns one of its mailboxes. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return companyCommand(request, params, z.object({}).strict(), "Try again.", ({ db, by }) => leaveCompany(db, by), "company_left");
}
