import { savePeopleSettings } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ addFrom: z.enum(["everyone", "two_way", "off"]), ignoredDomains: z.array(z.string().max(300)).max(1000) });

/** Who mail adds to the address book, and which domains are no company. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return savePeopleSettings(db, accountId, await body(request, schema, "Choose who is added."));
  });
}
