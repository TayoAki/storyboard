import { getDb, openCustomer } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, reason } from "../shared";

const schema = z.object({ kind: z.enum(["mailbox", "person"]), id: z.string().min(1).max(200), reason });

/** Say why before looking at one customer. The screen itself is served for half an hour after this. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return asOperator(request, schema, (operator, body) => openCustomer(getDb(), operator, body));
}
