import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** A copy of the app that only some people may look at: with PREVIEW_PASSWORD set, the browser asks for it before anything else. Any user name will do. */
export function previewRefusal(authorization: string | null, env: Record<string, string | undefined> = process.env): NextResponse | null {
  const wanted = env.PREVIEW_PASSWORD;
  if (!wanted) return null;
  const given = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(authorization ?? "")?.[1] ?? "";
  const password = Buffer.from(given, "base64").toString("utf8").split(":").slice(1).join(":");
  if (timingSafeEqual(digest(password), digest(wanted))) return null;
  return new NextResponse("This preview needs a password.", { status: 401, headers: { "www-authenticate": 'Basic realm="Preview", charset="UTF-8"', "cache-control": "no-store" } });
}
