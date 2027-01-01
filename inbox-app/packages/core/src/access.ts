/**
 * Who may do what in a mailbox several people share. This file is the only
 * place where a role is turned into a yes or no. The web app's gate
 * (apps/web/proxy.ts), API keys, Telegram buttons, the commands that queue
 * mailbox changes and the worker all ask `may()`.
 */

/** Weakest first. */
export const ROLES = ["viewer", "member", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

/** What a request does. A route is given one of these in apps/web/lib/auth/access.ts. */
export const NEEDS = ["read", "act", "send", "approve", "rules", "replies", "mailbox", "team", "owner"] as const;
export type Need = (typeof NEEDS)[number];

/** The part of the team's settings that moves the line between members and admins. */
export type AccessPolicy = { send: "member" | "admin"; rules: "member" | "admin"; replies: "member" | "admin" };
export const DEFAULT_POLICY: AccessPolicy = { send: "member", rules: "member", replies: "member" };
export type Access = { role: string; policy?: AccessPolicy | null };

const FIXED: Record<Exclude<Need, keyof AccessPolicy>, Role> = { read: "viewer", act: "member", approve: "member", mailbox: "admin", team: "admin", owner: "owner" };

/** The weakest role that may do this. A policy value that is not known counts as "admin". */
export function roleNeeded(need: Need, policy: AccessPolicy | null | undefined = DEFAULT_POLICY): Role {
  if (need === "send" || need === "rules" || need === "replies") return (policy ?? DEFAULT_POLICY)[need] === "member" ? "member" : "admin";
  return FIXED[need] ?? "owner";
}

/** True when this person may do it. No access, an unknown role or an unknown need: no. */
export function may(access: Access | null | undefined, need: Need): boolean {
  if (!access || !NEEDS.includes(need)) return false;
  const held = ROLES.indexOf(access.role as Role);
  return held >= 0 && held >= ROLES.indexOf(roleNeeded(need, access.policy));
}

export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);

/** What each need means, for the refusal and for the "what each role may do" screen. */
export const NEED_WORDS: Record<Need, { does: string; about: string }> = {
  read: { does: "look at this mailbox", about: "Read mail, rules, reports and history." },
  act: { does: "change anything in this mailbox", about: "Archive, label, write drafts, undo, assign conversations and comment." },
  send: { does: "send email from this mailbox", about: "Send, schedule and resend email, and approve actions that send." },
  approve: { does: "approve or reject waiting actions", about: "Decide what is in the review queue." },
  rules: { does: "change rules", about: "Make, edit, reorder and delete rules, categories and digests." },
  replies: { does: "change saved replies and facts", about: "Edit the texts and facts that drafts are written from." },
  mailbox: { does: "manage this mailbox", about: "Settings, channels, export and the connection to the mail provider." },
  team: { does: "manage the team", about: "Invite and remove people, change roles, lock rules, decide who approves." },
  owner: { does: "do this", about: "Hand over ownership, delete the mailbox’s data or remove the mailbox." },
};

const ROLE_PLURAL: Record<Role, string> = { viewer: "Viewers", member: "Members", admin: "Admins", owner: "The owner" };
export const ROLE_WORDS: Record<Role, { label: string; about: string }> = {
  owner: { label: "Owner", about: "Everything, including handing over or removing the mailbox. Exactly one person." },
  admin: { label: "Admin", about: "Runs the mailbox and the team. Cannot remove the owner or the mailbox." },
  member: { label: "Member", about: "Works on mail: replies, approves and organises." },
  viewer: { label: "Viewer", about: "Looks at everything, changes nothing." },
};

/** Plain words for a refusal: who may do it instead. */
export function refusal(access: Access | null | undefined, need: Need): string {
  const who = roleNeeded(need, access?.policy);
  const allowed = who === "owner" ? "Only the owner can" : who === "admin" ? "Only the owner and admins can" : "Viewers can look but not";
  return `${allowed} ${NEED_WORDS[need].does}.${who === "member" ? " Ask an admin for the member role." : ""}`;
}
export const rolePlural = (role: Role) => ROLE_PLURAL[role];

/** What a scope of an API key lets it do, in the same words. A scope nobody listed here counts as changing the mailbox. */
export function scopeNeed(scope: string): Need {
  return ({ read: "read", "rules:write": "rules", "review:write": "approve" } as Record<string, Need>)[scope] ?? "act";
}

/** Roles this person may give to someone else, and to whom: never above their own, and ownership is only ever handed over. */
export function grantableRoles(role: string): Role[] {
  return role === "owner" || role === "admin" ? ["admin", "member", "viewer"] : [];
}
/** Whether `actor` may change or remove a person with role `target`. The owner is out of reach for everyone. */
export const mayManage = (actor: Access | null | undefined, target: string): boolean => may(actor, "team") && target !== "owner";

// ---- the company ------------------------------------------------------------
// Apart from the roles above on purpose: running the company is about people, mailboxes as such and the bill. It opens nobody's mail.

export const COMPANY_ROLES = ["member", "admin", "owner"] as const;
export type CompanyRole = (typeof COMPANY_ROLES)[number];
/** May look after people, mailboxes and the plan. */
export const runsCompany = (role: string | null | undefined): boolean => role === "owner" || role === "admin";
export const COMPANY_ROLE_WORDS: Record<CompanyRole, { label: string; about: string }> = {
  owner: { label: "Owner", about: "Does everything an admin does, and can hand the company over. There is always one." },
  admin: { label: "Admin", about: "Invites and removes people, adds mailboxes, and looks after the plan and the bill." },
  member: { label: "Member", about: "Works in their own mailboxes and in those shared with them." },
};
