import { getDb, orderProjects } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, refuse } from "../../tasks/shared";

/** The order of the projects, here and in the sidebar. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ ids: z.array(z.string().max(100)).max(200) }));
  if (!body.ok) return body.response;
  return (await orderProjects(getDb(), account.id, body.data.ids)) ? answer({ ok: true }) : refuse(409, "The projects have changed meanwhile. Reload the page and try again.");
}
