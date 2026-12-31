import { cleanEmailHtml, EMAIL_FRAME_HEADERS, emailDocument } from "@app/core";
import { fetchPictures } from "@app/mail";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../../_lib";
import { readFormatted } from "../../_read";

export const dynamic = "force-dynamic";

/**
 * The cleaned HTML of one email as a document of its own, for the reader's
 * sandboxed frame. It is just as harmless opened by itself: the headers put
 * it in a sandbox without scripts, forms, windows or an origin, and allow it
 * no request at all (see packages/core/src/email-frame.ts).
 *
 * `?pictures=1` is the reader asking for outside pictures. This server
 * fetches them (packages/mail/src/pictures.ts) and puts them in as data, so
 * the reader's browser never contacts the sender. Without it nothing is
 * fetched, unless the user has said to always show this sender's.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  try {
    const { source, clean, preferences, picturesTrusted } = await readFormatted(await requireAccount(), (await params).id.slice(0, 300));
    if (!clean || source === null) return new Response(emailDocument({ html: "<p>This email was sent as plain text only.</p>" }), { headers: EMAIL_FRAME_HEADERS });
    // A link on another site must not be able to make this server fetch anything.
    const elsewhere = ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "none");
    const asked = !elsewhere && new URL(request.url).searchParams.get("pictures") === "1";
    const wanted = preferences.pictures === "ask" && !elsewhere && (asked || picturesTrusted) && clean.remotePictures.length > 0;
    const shown = wanted ? cleanEmailHtml(source, { pictures: (await fetchPictures(clean.remotePictures)).pictures }) : clean;
    return new Response(emailDocument(shown, preferences.textSize), { headers: EMAIL_FRAME_HEADERS });
  } catch (error) {
    return mailError(error);
  }
}
