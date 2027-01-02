import { parsePlans, plansProblem } from "./plans";

/**
 * What still stands between this server and the public. Read from the settings
 * and two facts about the database. Like the configuration check, it never
 * returns a value of a setting.
 */
type Env = Record<string, string | undefined>;
export type LaunchStep = { id: string; title: string; state: "done" | "todo" | "optional" | "by_hand"; says: string };
export type LaunchFacts = { testMailboxes: number; workerRunning: boolean; /** Notices of new mail are on their way here. */ notices: boolean };

const set = (env: Env, ...names: string[]) => names.every((name) => !!env[name]?.trim());
const on = (env: Env, name: string) => env[name] === "1";

/** A platform's own address (…up.railway.app) works, but is not one to give customers. */
function ownAddress(env: Env): boolean {
  try {
    const { protocol, hostname } = new URL(env.APP_URL ?? "");
    return protocol === "https:" && hostname.includes(".") && !/\.(railway\.app|vercel\.app|onrender\.com|fly\.dev)$/.test(hostname);
  } catch {
    return false;
  }
}

function selling(env: Env): string | null {
  if (!set(env, "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET")) return "Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. Until then nobody can buy, and nothing is limited.";
  if (/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY!.trim())) return "The Stripe key is a test key: purchases work, but no money moves.";
  if (!set(env, "SITE_PLANS_JSON")) return "Set SITE_PLANS_JSON with your plans and their Stripe prices.";
  const { plans, problem } = parsePlans(env.SITE_PLANS_JSON);
  const unusable = problem ?? plansProblem(plans);
  if (unusable) return `SITE_PLANS_JSON cannot be used: ${unusable}.`;
  // The example file has names where your own price ids belong.
  const made = plans.flatMap((plan) => [plan.stripePrice, plan.extraMailboxPrice]).every((price) => !price || /^price_[A-Za-z0-9]{14,}$/.test(price));
  return made ? null : "A price in SITE_PLANS_JSON is still the example's. Put in the ids Stripe gave your prices.";
}

export function launchSteps(env: Env, facts: LaunchFacts): LaunchStep[] {
  const step = (id: string, title: string, ok: boolean, done: string, todo: string): LaunchStep => ({ id, title, state: ok ? "done" : "todo", says: ok ? done : todo });
  const hand = (id: string, title: string, says: string): LaunchStep => ({ id, title, state: "by_hand", says });
  const noSale = selling(env);
  const slack = set(env, "SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET");
  return [
    step("ai", "The AI answers", set(env, "LLM_API_KEY"), "Its key is set.", "Set LLM_API_KEY. Without it there are no plain-English rules, drafts or assistant."),
    step("sign-in", "People can sign in with Google", set(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "AUTH_SECRET"), "Google sign-in is set up.", "Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and AUTH_SECRET."),
    step("mail", "Mailboxes can be connected, and new mail is heard of", set(env, "COMPOSIO_API_KEY") && facts.notices, "Composio is set up and sends its notices here.", set(env, "COMPOSIO_API_KEY") ? "Connect a first mailbox: that also tells Composio where to send notices of new mail." : "Set COMPOSIO_API_KEY."),
    step("worker", "The worker is running", facts.workerRunning, "It reported in a moment ago.", "No worker has reported in. Without one no email is handled."),
    step("keys", "Saved keys are encrypted", set(env, "APP_ENCRYPTION_KEY"), "APP_ENCRYPTION_KEY is set.", "Set APP_ENCRYPTION_KEY. Without it no channel or tool can be saved."),
    step("billing", "Customers can pay", noSale === null, "Stripe and the plans are set up.", noSale ?? ""),
    step("address", "The app has an address of its own", ownAddress(env), "APP_URL is your own domain, with https.", "Put your own domain on the web service, then set APP_URL to it. Change the return addresses at Google, Stripe and Slack too."),
    step("contact", "People can reach you", set(env, "SITE_CONTACT_EMAIL"), "SITE_CONTACT_EMAIL is set.", "Set SITE_CONTACT_EMAIL. The contact page says there is no address yet."),
    step("sample", "No sample data", !on(env, "LOAD_SAMPLE_DATA") && facts.testMailboxes === 0, "There is no test mailbox in the database.", facts.testMailboxes > 0 ? `There ${facts.testMailboxes === 1 ? "is 1 test mailbox" : `are ${facts.testMailboxes} test mailboxes`}. Start with a fresh database for customers, with LOAD_SAMPLE_DATA removed.` : "Remove LOAD_SAMPLE_DATA."),
    step("test-sign-in", "The test sign-in is off", !on(env, "ALLOW_DEV_LOGIN"), "ALLOW_DEV_LOGIN is off.", "Remove ALLOW_DEV_LOGIN. While it is on, anyone who gets in can sign in as any address."),
    step("test-mailboxes", "Nobody can add test mailboxes", !on(env, "ALLOW_SANDBOX_MAILBOX"), "ALLOW_SANDBOX_MAILBOX is off.", "Remove ALLOW_SANDBOX_MAILBOX."),
    { id: "slack", title: "The assistant in Slack", state: slack ? "done" : "optional", says: slack ? "Slack is set up. Turn on public distribution there so that other companies can add it." : "Not set up. Everything else works without it." },
    { id: "notetaker", title: "The notetaker for video calls", state: set(env, "RECALL_API_KEY") ? "done" : "optional", says: set(env, "RECALL_API_KEY") ? "Recall.ai is set up. Every hour it listens costs money there." : "Not set up. People record their calls themselves." },
    hand("trial", "One full run with real accounts", "Connect a Gmail and an Outlook mailbox, let a rule handle a real email, and buy a plan. docs/LAUNCH_GUIDE.md has the list."),
    hand("legal", "Terms and privacy", "Fill in what is marked as missing on both pages, and have a lawyer read them."),
    hand("alerts", "Somebody is told when it stops", "Have a monitoring service open /api/health and /api/health?strict=1 every few minutes."),
    step("open", "The preview password is off", !set(env, "PREVIEW_PASSWORD"), "Everybody can open the site.", "Remove PREVIEW_PASSWORD last, when everything above is done."),
  ];
}
