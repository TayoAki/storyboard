import { NOTETAKER, NOTETAKER_REGIONS } from "./notetaker";

/**
 * The configuration check. It says whether each setting is there and looks
 * right, and what depends on it. It never returns a value, or any part of one.
 */
type Env = Record<string, string | undefined>;
export type ConfigState = "good" | "missing" | "wrong" | "off" | "risky";
export type ConfigFinding = { name: string; state: ConfigState; needed: boolean; says: string; affects: string };

const set = (env: Env, name: string) => !!env[name]?.trim();
const isUrl = (value: string | undefined, protocols: string[]) => {
  try {
    return protocols.includes(new URL(value ?? "").protocol);
  } catch {
    return false;
  }
};
const is32Bytes = (value: string) => /^[0-9a-f]{64}$/i.test(value.trim()) || /^[A-Za-z0-9+/]{43}=$/.test(value.trim());

type Check = { name: string; affects: string; needed: (env: Env) => boolean; problem?: (value: string, env: Env) => string | null; off?: string };
const production = (env: Env) => env.NODE_ENV === "production";
const google = (env: Env) => ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"].some((name) => set(env, name));

const slack = (env: Env) => ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET"].some((name) => set(env, name));

const CHECKS: Check[] = [
  { name: "DATABASE_URL", affects: "Everything. Nothing works without the database.", needed: () => true, problem: (value) => (isUrl(value, ["postgres:", "postgresql:"]) ? null : "It is not a PostgreSQL address.") },
  { name: "APP_URL", affects: "Google sign-in, connecting a mailbox, links in notifications, search engines.", needed: production, problem: (value, env) => (!isUrl(value, ["http:", "https:"]) ? "It is not a web address." : production(env) && !isUrl(value, ["https:"]) ? "It should start with https in production." : null) },
  { name: "ADMIN_EMAILS", affects: "Who can open these screens.", needed: () => false },
  { name: "GOOGLE_CLIENT_ID", affects: "Google sign-in.", needed: google },
  { name: "GOOGLE_CLIENT_SECRET", affects: "Google sign-in.", needed: google },
  { name: "AUTH_SECRET", affects: "Google sign-in.", needed: google, problem: (value) => (value.trim().length >= 32 ? null : "It is shorter than 32 characters.") },
  { name: "LLM_API_KEY", affects: "Everything the AI does: rules in plain English, drafts, the assistant.", needed: () => true },
  { name: "LLM_BASE_URL", affects: "Which AI service is called.", needed: () => false, off: "Not set. The built-in address is used.", problem: (value) => (isUrl(value, ["http:", "https:"]) ? null : "It is not a web address.") },
  { name: "CONFIDENCE_THRESHOLD", affects: "How sure the AI must be before a reversible action runs by itself.", needed: () => false, off: "Not set. The built-in 0.7 is used.", problem: (value) => (Number(value) >= 0 && Number(value) <= 1 ? null : "It must be a number from 0 to 1.") },
  { name: "COMPOSIO_API_KEY", affects: "Connecting Gmail and Outlook, and every app on the Apps screen.", needed: (env) => env.MAIL_PROVIDER === "composio" },
  { name: "COMPOSIO_WEBHOOK_SECRET", affects: "Being told about new mail.", needed: () => false, off: "Not set. It is read from Composio with the key above." },
  { name: "APP_ENCRYPTION_KEY", affects: "Notifications on phones, Slack and Telegram channels, and keys of tool servers.", needed: () => false, off: "Not set. Nobody can turn on notifications or connect a channel.", problem: (value) => (is32Bytes(value) ? null : "It is not 32 bytes in base64 or hex.") },
  { name: "SITE_CONTACT_EMAIL", affects: "The address on the public contact page.", needed: () => false, off: "Not set. The page says there is no address yet." },
  { name: "SITE_PLANS_JSON", affects: "The public pricing page.", needed: () => false, off: "Not set. The page shows no prices.", problem: (value) => { try { return Array.isArray(JSON.parse(value)) ? null : "It is not a JSON list."; } catch { return "It is not valid JSON."; } } },
  { name: "STRIPE_SECRET_KEY", affects: "Selling plans.", needed: (env) => set(env, "STRIPE_WEBHOOK_SECRET"), off: "Not set. Nobody can buy, and nothing is limited.", problem: (value) => (/^(sk|rk)_(test|live)_/.test(value.trim()) ? null : "It is not a Stripe secret key.") },
  { name: "STRIPE_WEBHOOK_SECRET", affects: "Hearing from Stripe that somebody paid or cancelled.", needed: (env) => set(env, "STRIPE_SECRET_KEY"), problem: (value) => (value.trim().startsWith("whsec_") ? null : "It is not a Stripe signing secret.") },
  ...["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET"].map((name): Check => ({ name, affects: "The assistant in Slack.", needed: slack })),
  { name: "RECALL_API_KEY", affects: "The notetaker that joins video calls.", needed: (env) => set(env, "RECALL_REGION"), off: "Not set. People record their calls themselves." },
  { name: "RECALL_REGION", affects: "Where the notetaker runs. It has to be the region the key is from.", needed: () => false, off: `Not set. ${NOTETAKER_REGIONS[0]} is used.`, problem: (value) => ((NOTETAKER_REGIONS as readonly string[]).includes(value.trim()) ? null : `It must be one of ${NOTETAKER_REGIONS.join(", ")}.`) },
  { name: "NOTETAKER_HOURS", affects: "How many hours of calls the notetaker joins in a month, for each mailbox.", needed: () => false, off: `Not set. ${NOTETAKER.hoursPerMonth} hours are used.`, problem: (value) => (Number(value) >= 0 ? null : "It must be a number.") },
];
/** Switches that are fine while developing and a danger on a public server. */
const SWITCHES = [
  { name: "ALLOW_DEV_LOGIN", affects: "Lets anyone sign in as any address without a password. It never opens these screens in production." },
  { name: "ALLOW_SANDBOX_MAILBOX", affects: "Lets people add built-in test mailboxes." },
  { name: "LOAD_SAMPLE_DATA", affects: "Fills an empty database with the sample mailbox." },
  { name: "ENABLE_KIT", affects: "Shows the developer pages." },
];

export function checkConfig(env: Env): ConfigFinding[] {
  const findings = CHECKS.map(({ name, affects, needed, problem, off }): ConfigFinding => {
    const need = needed(env);
    if (!set(env, name)) return { name, needed: need, affects, state: need ? "missing" : "off", says: need ? "Not set, and it is needed." : (off ?? "Not set.") };
    const wrong = problem?.(env[name]!, env) ?? null;
    return { name, needed: need, affects, state: wrong ? "wrong" : "good", says: wrong ?? "Set." };
  });
  const switches = SWITCHES.map(({ name, affects }): ConfigFinding => {
    const on = env[name] === "1";
    return { name, affects, needed: false, state: on && production(env) ? "risky" : "off", says: on ? (production(env) ? "On, in production." : "On.") : "Off." };
  });
  return [...findings, ...switches];
}

/** The settings the worker uses too, so they have to be the same there. For a worker to report which it has: true or false, nothing else. */
export const WORKER_SETTINGS = ["DATABASE_URL", "APP_URL", "LLM_API_KEY", "LLM_BASE_URL", "CONFIDENCE_THRESHOLD", "COMPOSIO_API_KEY", "APP_ENCRYPTION_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "SITE_PLANS_JSON", "RECALL_API_KEY", "RECALL_REGION", "NOTETAKER_HOURS"];
export const settingsPresent = (env: Env): Record<string, boolean> => Object.fromEntries(WORKER_SETTINGS.map((name) => [name, set(env, name)]));
