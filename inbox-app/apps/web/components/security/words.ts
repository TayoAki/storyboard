import { RETENTION_KINDS, type AiUse, type MyEvent } from "@app/db";
import type { IconName, Tone } from "@/components/ui";

/** Words of the security screens. Plain data in, plain words out. */
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
export const METHOD: Record<string, string> = { dev: "Development sign-in", google: "Google" };
export const AREA: Record<string, string> = { account: "Account", team: "Team", rules: "Rules", mail: "Mail" };
export const SCOPE: Record<string, string> = { read: "Look at everything", "rules:write": "Change rules", "review:write": "Approve and reject" };
export const AI_USE_ORDER: AiUse[] = ["rules", "cold", "followup", "lab", "tools", "translate", "tasks"];

type Words = { title: string; detail?: string; tone: Exclude<Tone, "accent">; icon: IconName };
const text = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
const kindTitle = (value: unknown) => RETENTION_KINDS.find((entry) => entry.id === value)?.title.toLowerCase() ?? text(value);
const known = (value: unknown) => METHOD[text(value)] ?? text(value);

function accountWords(kind: string, detail: Record<string, unknown>): Words {
  const box = text(detail.mailbox);
  switch (kind) {
    case "sign_in": return { title: "You signed in", detail: `${known(detail.method)}${detail.secondStep === "recovery" ? ", with a recovery code" : detail.secondStep ? ", with a code" : ""}`, tone: "neutral", icon: "user" };
    case "sign_in_refused": return { title: "A sign-in was refused", detail: known(detail.method), tone: "warn", icon: "alert" };
    case "sign_out": return { title: "You signed out", tone: "neutral", icon: "arrow-right" };
    case "sign_out_everywhere": return { title: "You signed out everywhere", detail: plural(Number(detail.sessions ?? 0), "device"), tone: "warn", icon: "lock" };
    case "session_revoked": return { title: "You signed out another device", tone: "neutral", icon: "lock" };
    case "device_not_mine": return { title: "You said a sign-in was not yours", detail: detail.sessionEnded ? "That device was signed out." : undefined, tone: "bad", icon: "alert" };
    case "two_step_on": return { title: "You turned two-step sign-in on", tone: "good", icon: "shield" };
    case "two_step_off": return { title: "You turned two-step sign-in off", tone: "warn", icon: "shield" };
    case "recovery_codes_renewed": return { title: "You made new recovery codes", tone: "info", icon: "key" };
    case "confirmed": return { title: "You confirmed that it was you", detail: detail.with === "recovery" ? "With a recovery code" : "With a code from your app", tone: "neutral", icon: "check" };
    case "app_connected": return { title: "You connected an app", tone: "info", icon: "link" };
    case "mailbox_added": case "mailbox_connected": return { title: "You added a mailbox", tone: "info", icon: "inbox" };
    case "mailbox_removed": return { title: "You removed a mailbox and its records", tone: "warn", icon: "trash" };
    case "mailbox_access_revoked": return { title: `You withdrew the app’s access to ${box}`, detail: detail.confirmed ? undefined : "The mail provider had not confirmed it.", tone: "warn", icon: "link" };
    case "channel_revoked": return { title: `You removed the channel “${text(detail.channel)}”`, detail: box, tone: "warn", icon: "link" };
    case "tool_revoked": return { title: `You removed the ${detail.kind === "webhook" ? "webhook" : "tool server"} “${text(detail.name)}”`, detail: box, tone: "warn", icon: "link" };
    case "calendar_revoked": return { title: `You removed the calendar connection “${text(detail.calendar)}”`, detail: box, tone: "warn", icon: "link" };
    case "api_key_revoked": return { title: `You revoked the API key “${text(detail.key)}”`, detail: box, tone: "warn", icon: "key" };
    case "domain_blocked": return { title: `You blocked ${text(detail.domain)}`, detail: box, tone: "info", icon: "shield" };
    case "domain_unblocked": return { title: `You unblocked ${text(detail.domain)}`, detail: box, tone: "neutral", icon: "shield" };
    case "retention_changed": return { title: detail.enabled ? `You limited how long this is kept: ${kindTitle(detail.kind)}, ${text(detail.days)} days` : `You turned off automatic removal: ${kindTitle(detail.kind)}`, detail: box, tone: "info", icon: "clock" };
    case "retention_run": return { title: `You removed ${plural(Number(detail.count ?? 0), "old record")}`, detail: box, tone: "warn", icon: "trash" };
    case "personal_export": return { title: "You made a file of your data", tone: "info", icon: "download" };
    case "closure_requested": return { title: "You closed your account", tone: "bad", icon: "x-circle" };
    case "closure_cancelled": return { title: "Signing in cancelled the closing of your account", tone: "good", icon: "check" };
    case "team_joined": return { title: "You joined a team", tone: "good", icon: "users" };
    case "team_left": return { title: "You left a team", tone: "neutral", icon: "users" };
    case "team_removed": return { title: "You were removed from a team", tone: "warn", icon: "users" };
    case "ownership_transferred": return { title: "You handed over a mailbox", tone: "warn", icon: "key" };
    case "company_created": return { title: `You created the company ${text(detail.company)}`, tone: "info", icon: "users" };
    case "company_joined": return { title: "You joined a company", detail: text(detail.company), tone: "good", icon: "users" };
    case "company_left": return { title: "You left a company", detail: text(detail.company), tone: "warn", icon: "users" };
    case "company_person_removed": return { title: "You removed somebody from the company", detail: text(detail.company), tone: "warn", icon: "users" };
    case "company_handed_over": return { title: "You handed the company over", detail: text(detail.company), tone: "warn", icon: "key" };
    case "billing_checkout": return { title: `You went to Stripe to buy the plan ${text(detail.plan)}`, detail: box, tone: "info", icon: "star" };
    case "billing_changed": return { title: `You changed the plan to ${text(detail.plan)}`, detail: box, tone: "info", icon: "star" };
    case "billing_cancelled": return { title: "You cancelled the plan", detail: box, tone: "warn", icon: "star" };
    case "billing_resumed": return { title: "You kept the plan after all", detail: box, tone: "good", icon: "star" };
    default: return { title: kind.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase()), tone: "neutral", icon: "dot" };
  }
}

const RULE: Record<string, string> = { created: "You made", edited: "You changed", turned_on: "You turned on", turned_off: "You turned off", moved: "You moved", deleted: "You deleted", restored: "You brought back" };
const MAIL: Record<string, string> = { send_draft: "You sent or scheduled an email", ops: "You changed emails", save_draft: "You saved a draft" };
const TEAM: Record<string, string> = {
  invited: "You invited someone", invitation_revoked: "You withdrew an invitation", joined: "You joined", role_changed: "You changed a role", removed: "You removed someone", left: "You left", ownership_moved: "You handed over ownership", handed_over: "You handed over someone’s work",
  assigned: "You assigned a conversation", unassigned: "You took a conversation off someone", status_changed: "You changed a conversation’s status", commented: "You commented", comment_edited: "You changed a comment", comment_deleted: "You deleted a comment",
  approved: "You approved an action", approved_first: "You gave the first of two approvals", rejected: "You rejected an action", settings_changed: "You changed the team’s settings", rule_locked: "You locked a rule", rule_unlocked: "You unlocked a rule",
  approval_rule_added: "You added an approval rule", approval_rule_changed: "You changed an approval rule", approval_rule_removed: "You removed an approval rule",
};

export function myEventWords(event: MyEvent): Words {
  const { area, kind, detail } = event;
  if (area === "account") return accountWords(kind, detail);
  const box = event.mailbox ?? undefined;
  if (area === "rules") return { title: `${RULE[kind] ?? "You changed"} the rule “${text(detail.name)}”`, detail: [box, detail.assistant ? "suggested by the assistant" : ""].filter(Boolean).join(" · "), tone: kind === "deleted" || kind === "turned_off" ? "warn" : "neutral", icon: "filter" };
  if (area === "mail") return { title: MAIL[kind] ?? "You asked for a change to your mail", detail: [text(detail.label), box, detail.status === "cancelled" ? "cancelled" : ""].filter(Boolean).join(" · "), tone: "neutral", icon: kind === "send_draft" ? "send" : "mail" };
  return { title: TEAM[kind] ?? `Team: ${kind.replace(/_/g, " ")}`, detail: [detail.self ? "" : text(detail.subject), box].filter(Boolean).join(" · "), tone: "neutral", icon: "users" };
}
