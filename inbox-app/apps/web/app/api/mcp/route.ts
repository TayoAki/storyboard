import { getDb, verifyApiKey } from "@app/db";
import { refusal, serveKey } from "./_server/server";

/**
 * This app as a tool server for other AI tools. An API key is the only way
 * in: no session cookie is read, so a page in a browser cannot act as the
 * person using it. A key can do no more than its maker may do today: that is
 * looked up again for every request. A request that names a web page as its origin is refused.
 */
export async function POST(request: Request): Promise<Response> {
  if (request.headers.get("origin") !== null) return refusal(403, "Web pages cannot use this address.");
  const sent = /^Bearer +(\S+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  const checked = sent ? await verifyApiKey(getDb(), sent[1]!) : null;
  if (!checked?.ok) {
    const why = checked?.reason === "revoked" ? "That key was revoked." : checked?.reason === "expired" ? "That key has expired." : "Send an API key: Authorization: Bearer <key>.";
    return refusal(401, why, { "www-authenticate": 'Bearer realm="tools"' });
  }
  return serveKey(getDb(), checked, request);
}

/** There is no stream to open and no session to end. */
const notAllowed = () => refusal(405, "Use POST.", { allow: "POST" });
export { notAllowed as DELETE, notAllowed as GET };
