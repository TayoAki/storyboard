import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../../_lib";
import { readFormatted } from "../../_read";

export const dynamic = "force-dynamic";

/** What the reader shows around the HTML version of an email: its links with their real destinations, and what was left out. Never the HTML itself. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  try {
    const { clean, message, preferences, picturesTrusted } = await readFormatted(await requireAccount(), (await params).id.slice(0, 300));
    const body = clean
      ? { formatted: true, links: clean.links, removed: clean.removed, cut: clean.cut, pictures: clean.remotePictures.length, picturesAllowed: preferences.pictures === "ask", picturesTrusted, canTrust: message.authPass && !message.isOutbound, sender: message.from.email }
      : { formatted: false };
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
