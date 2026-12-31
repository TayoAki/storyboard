import type { Metadata } from "next";
import { z } from "zod";
import { appOriginFromEnv } from "@/lib/auth/policy";

type Env = Record<string, string | undefined>;

/** The working name. Change it here and in the app's shell together. */
export const SITE_NAME = "Inbox app";

/** Search engines are let in only once the operator has set a public address (APP_URL). A private installation stays out of search results. */
export const siteOrigin = (env: Env = process.env) => appOriginFromEnv(env);

/** Where people can write to whoever runs this site, from SITE_CONTACT_EMAIL. Null when unset or not an address: the page then says so. */
export function contactEmail(env: Env = process.env): string | null {
  const parsed = z.email().max(254).safeParse(env.SITE_CONTACT_EMAIL?.trim());
  return parsed.success ? parsed.data : null;
}

const planSchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** Exactly as it should read, for example with its currency. Never worked out or invented here. */
  price: z.string().trim().min(1).max(40),
  period: z.string().trim().max(40).optional(),
  summary: z.string().trim().max(200).optional(),
  includes: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
});
export type SitePlan = z.infer<typeof planSchema>;

/** Plans to show on the pricing page, from SITE_PLANS_JSON (a list of name, price, period, summary, includes). Anything unreadable shows no plans rather than wrong ones. */
export function sitePlans(env: Env = process.env): SitePlan[] {
  if (!env.SITE_PLANS_JSON?.trim()) return [];
  try {
    const parsed = z.array(planSchema).max(6).safeParse(JSON.parse(env.SITE_PLANS_JSON));
    if (parsed.success) return parsed.data;
    console.error("[site] SITE_PLANS_JSON is not a list of plans, so none are shown:", parsed.error.issues[0]?.message);
  } catch {
    console.error("[site] SITE_PLANS_JSON is not JSON, so no plans are shown.");
  }
  return [];
}

/** Title, description, address and robots for one public page. `index: false` keeps drafts and result pages out of search engines. */
export function pageMeta(input: { title: string; description: string; path: string; index?: boolean }): Metadata {
  const title = input.path === "/" ? `${SITE_NAME}: ${input.title}` : `${input.title} · ${SITE_NAME}`;
  const index = input.index !== false && siteOrigin() !== null;
  return {
    title,
    description: input.description,
    alternates: siteOrigin() ? { canonical: input.path } : undefined,
    robots: { index, follow: index },
    openGraph: { title, description: input.description, siteName: SITE_NAME, type: "website", ...(siteOrigin() ? { url: input.path } : {}) },
  };
}
