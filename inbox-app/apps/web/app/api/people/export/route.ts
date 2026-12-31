import { cleanPeopleFilter } from "@app/core";
import { exportPeople, getPeopleSegment, PeopleError } from "@app/db";
import { csvFile, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { filterFromParams } from "@/components/people/filter";

/** The people the list shows (the same address parameters), or a segment, as a CSV file. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const query = new URL(request.url).searchParams;
    const segmentId = query.get("segment");
    const segment = segmentId ? await getPeopleSegment(db, accountId, segmentId) : null;
    if (segmentId && !segment) throw new PeopleError("That segment was not found.", 404);
    return csvFile("people", await exportPeople(db, accountId, segment?.filter ?? cleanPeopleFilter(filterFromParams(Object.fromEntries(query)))));
  });
}
