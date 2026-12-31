import { getConnection, getDb, requestCheck } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, type Ctx } from "../../../_lib";

/** Ask the worker to look at the server and its tools again. */
export async function POST(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getConnection(getDb(), account.id, id))) return missing("connection");
  return answer(await requestCheck(getDb(), account.id, id));
}
