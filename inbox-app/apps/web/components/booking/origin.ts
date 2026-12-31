import { appOriginFromEnv } from "@/lib/auth/policy";

/** The app's address as shown to the host for copying: APP_URL, or the address they are using right now. Never used in an email. */
export function publicOrigin(headers: { get(name: string): string | null }): string {
  const host = headers.get("host") ?? "localhost";
  return appOriginFromEnv() ?? `${/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https"}://${host}`;
}
