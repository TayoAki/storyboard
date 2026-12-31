import { DAY_MS, isRealDay } from "@app/core";
import type { BookedView, BookingOutcome } from "@app/db";
import { NextResponse } from "next/server";
import { appOriginFromEnv } from "@/lib/auth/policy";

/** For the guests' routes: who is calling, where links point, and answers that say no more than they must. */

type Env = Record<string, string | undefined>;
/**
 * The caller's network address, for counting only. Each proxy in front adds
 * the address it saw to the end of X-Forwarded-For, so the entry to trust is
 * counted from the end: TRUSTED_PROXY_HOPS says how many proxies there are
 * (default 1). Anything before it is the caller's own claim. With no proxy at
 * all the header can be made up; the limit per booking type still holds then.
 */
export function callerAddress(headers: { get(name: string): string | null }, env: Env = process.env): string {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  const hops = Math.min(10, Math.max(1, Math.floor(Number(env.TRUSTED_PROXY_HOPS)) || 1));
  return (chain[Math.max(0, chain.length - hops)] ?? "unknown").slice(0, 100);
}

/**
 * Where links in emails to guests point: APP_URL, or on a development machine
 * the local address in use. Never another host from a request header, which
 * the caller chooses; without either, emails go out without links.
 */
export function emailOrigin(request: Request, env: Env = process.env): string | null {
  const configured = appOriginFromEnv(env);
  if (configured || env.NODE_ENV === "production") return configured;
  const host = request.headers.get("host") ?? "";
  return /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host) ? `http://${host}` : null;
}

const STATUS = { not_found: 404, limited: 429, taken: 409, invalid: 400 } as const;
export const guestAnswer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
export function outcome(result: BookingOutcome<BookedView> | BookingOutcome<object>) {
  return result.ok ? guestAnswer(result) : guestAnswer({ error: result.error, why: result.why }, STATUS[result.why]);
}

/** The days a guest's calendar asks for, widened by a day on each side for time zones; at most six weeks. */
export function slotWindow(from: string, days: number): { from: Date; to: Date } | null {
  if (!isRealDay(from) || !Number.isInteger(days) || days < 1 || days > 40) return null;
  const start = Date.parse(`${from}T00:00:00Z`) - DAY_MS;
  return { from: new Date(start), to: new Date(start + (days + 2) * DAY_MS) };
}
