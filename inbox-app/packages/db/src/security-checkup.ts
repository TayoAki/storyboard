import { blockedDomainsRuleState } from "./blocked-domains";
import type { Queryable } from "./db";
import { listRetention } from "./retention";
import { getAccountSettings } from "./settings";
import { openDeviceNotices } from "./security-log";
import { getTwoStep, twoStepAvailable } from "./two-step";

/** What the check-up screen shows. Every line is read from the live state when the page is opened; nothing here is advice in general. */
export type CheckItem = { id: string; state: "good" | "look" | "info"; title: string; detail: string; href: string; action: string };

const DAY = 86_400_000;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export async function securityCheckup(db: Queryable, input: { userId: string; sessionId: string; accountId: string | null; now?: Date; env?: Record<string, string | undefined> }): Promise<CheckItem[]> {
  const now = input.now ?? new Date();
  const items: CheckItem[] = [];
  const add = (item: CheckItem) => void items.push(item);

  const twoStep = await getTwoStep(db, input.userId);
  if (twoStep.enabled) {
    add({ id: "two-step", state: "good", title: "Two-step sign-in is on", detail: "Signing in also asks for a code from your authenticator app.", href: "/security/account/two-step", action: "Manage" });
    add(twoStep.recoveryLeft >= 3
      ? { id: "recovery", state: "good", title: `${twoStep.recoveryLeft} recovery codes left`, detail: "They let you in if you lose your phone. Keep them somewhere safe.", href: "/security/account/recovery-codes", action: "View" }
      : { id: "recovery", state: "look", title: twoStep.recoveryLeft ? `Only ${many(twoStep.recoveryLeft, "recovery code")} left` : "No recovery codes left", detail: "Without one, losing your phone locks you out. Make a new set.", href: "/security/account/recovery-codes", action: "Make new codes" });
  } else if (twoStepAvailable(input.env)) {
    add({ id: "two-step", state: "look", title: "Two-step sign-in is off", detail: "Anyone who gets into your sign-in account gets in here too. A code from an app on your phone stops that.", href: "/security/account/two-step", action: "Set it up" });
  } else {
    add({ id: "two-step", state: "info", title: "Two-step sign-in is not available here", detail: "This server has no encryption key, so it cannot store the key for your authenticator app safely.", href: "/security/account/two-step", action: "Why" });
  }

  const notices = await openDeviceNotices(db, input.userId);
  if (notices.length) add({ id: "devices", state: "look", title: `${many(notices.length, "sign-in")} from a new device`, detail: "Check that it was you.", href: "/security/account/sign-ins", action: "Check" });
  const [sessions] = await db.query("select count(*)::int as n, count(*) filter (where last_used_at < $3)::int as idle from sessions where user_id = $1 and id <> $2 and expires_at > $4", [input.userId, input.sessionId, new Date(now.getTime() - 14 * DAY), now]);
  add(sessions.idle > 0
    ? { id: "sessions", state: "look", title: `${many(sessions.idle, "device")} still signed in but not used for two weeks`, detail: "Sign out the ones you no longer use.", href: "/accounts/sessions", action: "See devices" }
    : { id: "sessions", state: "good", title: sessions.n ? `Signed in on ${many(sessions.n, "other device")}` : "Signed in on this device only", detail: "No device has been idle for two weeks.", href: "/accounts/sessions", action: "See devices" });
  const [refused] = await db.query("select count(*)::int as n from sign_ins where user_id = $1 and kind <> 'signed_in' and at > $2", [input.userId, new Date(now.getTime() - 30 * DAY)]);
  if (refused.n) add({ id: "refused", state: "look", title: `${many(refused.n, "wrong code")} in the last 30 days`, detail: "Someone passed the first step of your sign-in and entered a wrong code. If that was not you, change the password of the account you sign in with.", href: "/security/account/sign-ins", action: "See when" });

  if (!input.accountId) return items;
  const account = input.accountId;

  const [keys] = await db.query(
    `select count(*)::int as n, count(*) filter (where expires_at is null)::int as endless, count(*) filter (where coalesce(last_used_at, created_at) < $2)::int as idle
     from api_keys where mail_account_id = $1 and revoked_at is null and (expires_at is null or expires_at > $3)`,
    [account, new Date(now.getTime() - 60 * DAY), now],
  );
  if (keys.idle) add({ id: "keys", state: "look", title: `${many(keys.idle, "API key")} not used for 60 days`, detail: "Revoke keys nothing uses any more.", href: "/security/account/api-keys", action: "Review keys" });
  else if (keys.endless) add({ id: "keys", state: "look", title: `${many(keys.endless, "API key")} without an end date`, detail: "A key that never ends keeps working until someone revokes it.", href: "/security/account/api-keys", action: "Review keys" });
  else add({ id: "keys", state: "good", title: keys.n ? `${many(keys.n, "API key")}, all in use and with an end date` : "No API keys", detail: keys.n ? "Each can do only what it was made for." : "Nothing outside the app can reach this mailbox’s records with a key.", href: "/security/account/api-keys", action: "Review keys" });

  const [people] = await db.query("select count(*)::int as n from mailbox_members where mailbox_id = $1 and user_id <> $2", [account, input.userId]);
  if (people.n) add({ id: "people", state: "info", title: `${many(people.n, "other person", "other people")} can open this mailbox here`, detail: "They see its log and rules in this app.", href: "/security/account/apps", action: "See access" });

  const [rules] = await db.query(
    `select count(*)::int as n from rules r where r.mail_account_id = $1 and r.enabled and r.trust_level = 'auto_all'
       and (r.kind = 'lead_source' or exists (select 1 from jsonb_array_elements(r.actions) a where a->>'type' in ('reply', 'forward')))`,
    [account],
  );
  const { autoMode, autoModeConfidence, autoModeDailyCap } = await getAccountSettings(db, account);
  if (autoMode) add({ id: "auto-mode", state: "info", title: "Auto mode is on", detail: `Rules that may send do so even when the AI chose them, if it is ${Math.round(autoModeConfidence * 100)}% sure, up to ${autoModeDailyCap} emails in 24 hours.`, href: "/settings?tab=automation", action: "Change it" });
  add(rules.n
    ? { id: "rules", state: "info", title: `${many(rules.n, "rule")} may send email without asking you`, detail: "Only to senders and within the limits you set. Everything else waits for your approval.", href: "/rules", action: "See rules" }
    : { id: "rules", state: "good", title: "No rule sends email without asking you", detail: "Every email a rule wants to send waits in the review queue.", href: "/rules", action: "See rules" });

  const [blocked] = await db.query("select count(*)::int as n from blocked_domains where mail_account_id = $1", [account]);
  if (blocked.n && !(await blockedDomainsRuleState(db, account)).enabled) add({ id: "blocked", state: "look", title: "Blocked domains are not being blocked", detail: "The rule behind your list was turned off or deleted.", href: "/security/account/senders", action: "Turn it back on" });

  const kept = (await listRetention(db, account)).filter((kind) => !kind.enabled && kind.oldest && kind.oldest.getTime() < now.getTime() - 365 * DAY);
  if (kept.length) add({ id: "retention", state: "info", title: "Some records are older than a year", detail: `${kept.map((kind) => kind.title).join(", ")}. You can have old ones removed.`, href: "/privacy-choices/retention", action: "Choose how long" });
  return items;
}
