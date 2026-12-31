import { answerHeld, getEnrollment, PeopleError, settleDraft, stopEnrollments } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ do: z.enum(["stop", "went_out", "try_again", "skip", "draft_sent", "draft_skip"]) });

/** What the user decides about one person in a sequence: take them out, answer for a step that failed or may have gone out, or go on after a draft. */
export async function POST(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const { id } = await params;
    const { do: what } = await body(request, schema, "Choose what to do.");
    const detail = await getEnrollment(db, accountId, id);
    if (!detail) throw new PeopleError("That person was not found in a sequence.", 404);
    const done =
      what === "stop" ? (await stopEnrollments(db, accountId, [id], userId)) > 0
      : what === "draft_sent" || what === "draft_skip" ? detail.person.status === "drafted" && detail.person.sendId !== null && (await settleDraft(db, accountId, detail.person.sendId, what === "draft_sent" ? "sent" : "skip", { userId }))
      : await answerHeld(db, accountId, id, what, userId);
    if (!done) throw new PeopleError("This has changed in the meantime. Reload the page to see where they are now.", 409);
    return {};
  });
}
