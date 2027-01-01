import { templateWords } from "./template-words";
import type { Conditions, LeadSourceConfig, RuleAction, TrustLevel } from "./types";

/**
 * Starter rules, as data. Each one is a complete rule the user can add with
 * one click; a few ask for a value first (see `fields`).
 *
 * Safety: no template sends mail by itself except the lead-source one, and
 * that one has no built-in sender or text: the user must supply both.
 */

/** The body accepted by POST /api/rules. */
export type TemplateRule = {
  name: string;
  kind: "standard" | "lead_source";
  instructions?: string | null;
  conditions: Conditions;
  matchMode: "all" | "any";
  trustLevel: TrustLevel;
  actions: RuleAction[];
  leadSource?: LeadSourceConfig | null;
};

export type TemplateField = {
  key: string;
  label: string;
  hint: string;
  kind: "senders" | "text" | "textarea" | "number";
  /** Pre-filled value the user can change. A field without one must be filled in by the user. */
  defaultValue?: string;
  min?: number;
  max?: number;
};

export type TemplateCategory = "Money" | "Reading" | "Schedule" | "Security" | "Deliveries" | "Work" | "Sales";

export type RuleTemplate = {
  id: string;
  category: TemplateCategory;
  /** A name from the UI kit's icon set. */
  icon: string;
  /** Becomes the rule's name; also how the gallery knows the template was added. */
  name: string;
  description: string;
  /** What the rule does to a matching email, one plain sentence per step. */
  does: string[];
  /** "fixed": decided by sender or subject text, no AI. "ai": the AI reads the email. */
  decidedBy: "fixed" | "ai";
  /** In plain words, what makes an email match. */
  matches: string;
  rule: TemplateRule;
  fields?: TemplateField[];
  /** An email this rule should catch: shown in the gallery and used as the onboarding test email. */
  example: { from: string; fromName?: string; subject: string; body: string };
};

const label = (name: string): RuleAction => ({ type: "label", params: { label: name } });
const std = { kind: "standard", matchMode: "any", instructions: null, leadSource: null } as const;

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    id: "receipts", category: "Money", icon: "tag", name: "Receipts",
    description: "Keep proof of purchase out of the inbox but easy to find at tax time.",
    does: ["Adds the label “Receipts”.", "Archives the email."],
    decidedBy: "fixed", matches: "The subject mentions a receipt, an invoice, an order confirmation or a payment. In English, German, Spanish and French.",
    rule: { ...std, name: "Receipts", trustLevel: "auto_reversible", conditions: { subject: templateWords("receipts") }, actions: [label("Receipts"), { type: "archive" }] },
    example: { from: "billing@papertrail-shop.test", fromName: "Papertrail Shop", subject: "Your receipt for order 4821", body: "Thanks for your order.\n\n1 x Desk lamp  $42.00\nTotal paid: $42.00" },
  },
  {
    id: "statements", category: "Money", icon: "chart", name: "Statements and bills",
    description: "Bank statements and bills that are due stay in the inbox, marked so they are not missed.",
    does: ["Adds the label “Bills”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The subject says a statement or bill is ready, or that a payment is due. In English, German, Spanish and French.",
    rule: { ...std, name: "Statements and bills", trustLevel: "auto_reversible", conditions: { subject: templateWords("statements") }, actions: [label("Bills"), { type: "star" }] },
    example: { from: "no-reply@northbank.test", fromName: "North Bank", subject: "Your statement is ready", body: "Your statement for the period ending 31 December is available in online banking." },
  },
  {
    id: "renewals", category: "Money", icon: "refresh", name: "Renewals and failed payments",
    description: "Catch a subscription before it renews, a trial before it ends, or a card that was declined.",
    does: ["Adds the label “Renewals”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The subject mentions a renewal, a trial ending or a failed payment. In English, German, Spanish and French.",
    rule: { ...std, name: "Renewals and failed payments", trustLevel: "auto_reversible", conditions: { subject: templateWords("renewals") }, actions: [label("Renewals"), { type: "star" }] },
    example: { from: "billing@cloudnotes.test", fromName: "Cloudnotes", subject: "Your plan renews on 14 January", body: "Your yearly plan will renew for $96.00 on 14 January. No action is needed to continue." },
  },
  {
    id: "marketing", category: "Reading", icon: "tag", name: "Marketing",
    description: "Sales, discounts and limited offers, kept apart from the newsletters you read.",
    does: ["Adds the label “Marketing”.", "Archives the email."],
    decidedBy: "fixed", matches: "The subject mentions a sale, a discount or an offer, and the text has the unsubscribe line of bulk mail. In English, German, Spanish and French.",
    rule: { ...std, matchMode: "all", name: "Marketing", trustLevel: "auto_reversible", conditions: { subject: templateWords("marketing"), body: templateWords("newsletters") }, actions: [label("Marketing"), { type: "archive" }] },
    example: { from: "offers@papertrail-shop.test", fromName: "Papertrail Shop", subject: "20% off everything until Sunday", body: "Our winter sale is on.\n\nUnsubscribe from these emails at any time." },
  },
  {
    id: "newsletters", category: "Reading", icon: "mail", name: "Newsletters",
    description: "Mailing-list email goes to one label to read when you choose, not as it arrives.",
    does: ["Adds the label “Newsletter”.", "Archives the email."],
    decidedBy: "fixed", matches: "The email text contains an unsubscribe or email-preferences line, which bulk mail must carry. In English, German, Spanish and French.",
    rule: { ...std, name: "Newsletters", trustLevel: "auto_reversible", conditions: { body: templateWords("newsletters") }, actions: [label("Newsletter"), { type: "archive" }] },
    example: { from: "hello@weeklyfield.test", fromName: "The Weekly Field", subject: "Five ideas for a slower January", body: "This week: five ideas worth your time.\n\nYou are receiving this because you signed up. Unsubscribe at any time." },
  },
  {
    id: "social", category: "Reading", icon: "users", name: "Social network updates",
    description: "Likes, follows and “you appeared in searches” from social networks, out of the way.",
    does: ["Adds the label “Social”.", "Marks the email as read.", "Archives the email."],
    decidedBy: "fixed", matches: "The sender's address is at one of the listed social networks.",
    rule: { ...std, name: "Social network updates", trustLevel: "auto_reversible", conditions: {}, actions: [label("Social"), { type: "mark_read" }, { type: "archive" }] },
    fields: [{ key: "from", kind: "senders", label: "Networks", hint: "Addresses or @domains. Remove any you want to keep seeing.", defaultValue: "@linkedin.com, @facebookmail.com, @instagram.com, @x.com, @pinterest.com, @reddit.com, @redditmail.com, @tiktok.com" }],
    example: { from: "notifications-noreply@linkedin.com", fromName: "LinkedIn", subject: "You appeared in 9 searches this week", body: "See who is looking for people like you." },
  },
  {
    id: "meeting-changes", category: "Schedule", icon: "calendar", name: "Cancelled and moved meetings",
    description: "A meeting in your calendar was cancelled or changed. These are starred, so you do not turn up at the wrong time.",
    does: ["Adds the label “Meeting change”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The email carries calendar data that updates or cancels a meeting. Words in the subject alone never count.",
    rule: { ...std, matchMode: "all", name: "Cancelled and moved meetings", trustLevel: "auto_reversible", conditions: { calendar: "update, cancellation" }, actions: [label("Meeting change"), { type: "star" }] },
    example: {
      from: "ana@partner-studio.test", fromName: "Ana Ruiz", subject: "Canceled event: Project kickoff",
      body: "This event has been canceled.\n\nBEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nUID:kickoff@partner-studio.test\nSEQUENCE:1\nSTATUS:CANCELLED\nSUMMARY:Project kickoff\nEND:VEVENT\nEND:VCALENDAR",
    },
  },
  {
    id: "calendar", category: "Schedule", icon: "calendar", name: "Calendar invites",
    description: "Invitations and changes to meetings get one label so they are easy to scan.",
    does: ["Adds the label “Calendar”. The email stays in the inbox."],
    decidedBy: "fixed", matches: "The email carries calendar data, or its subject starts the way calendar tools write it, such as “Invitation:” or “Accepted:”.",
    rule: { ...std, name: "Calendar invites", trustLevel: "auto_reversible", conditions: { calendar: "invite, update, cancellation, reply", subject: templateWords("calendar") }, actions: [label("Calendar")] },
    example: { from: "ana@partner-studio.test", fromName: "Ana Ruiz", subject: "Invitation: Project kickoff @ Tue 12 Jan 10:00", body: "Ana Ruiz has invited you to Project kickoff.\nWhen: Tuesday 12 January, 10:00 to 10:45" },
  },
  {
    id: "travel", category: "Schedule", icon: "external", name: "Travel bookings",
    description: "Tickets, itineraries and hotel confirmations, starred so they are at hand on the day.",
    does: ["Adds the label “Travel”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The subject mentions a booking confirmation, an itinerary, a ticket, a boarding pass or check-in. In English, German, Spanish and French.",
    rule: { ...std, name: "Travel bookings", trustLevel: "auto_reversible", conditions: { subject: templateWords("travel") }, actions: [label("Travel"), { type: "star" }] },
    example: { from: "bookings@skylane-air.test", fromName: "Skylane Air", subject: "Booking confirmation: Lisbon, 3 February", body: "Your booking is confirmed.\nReference: K7QW2M\nLisbon (LIS), 3 February, departs 08:15" },
  },
  {
    id: "security", category: "Security", icon: "shield", name: "Security alerts",
    description: "New sign-ins and password changes are never archived: they are starred so you see them.",
    does: ["Adds the label “Security”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The subject mentions a security alert, a new sign-in, a password change or unusual activity. In English, German, Spanish and French.",
    rule: { ...std, name: "Security alerts", trustLevel: "auto_reversible", conditions: { subject: templateWords("security") }, actions: [label("Security"), { type: "star" }] },
    example: { from: "no-reply@accounts.cloudnotes.test", fromName: "Cloudnotes", subject: "Security alert: new sign-in from Chrome on Windows", body: "We noticed a new sign-in to your account. If this was you, you can ignore this email." },
  },
  {
    id: "codes", category: "Security", icon: "key", name: "One-time codes",
    description: "Sign-in codes are useful for ten minutes and clutter for ever after. Label them so they are easy to clear.",
    does: ["Adds the label “Codes”. The email stays in the inbox so you can use the code."],
    decidedBy: "fixed", matches: "The subject mentions a verification, security or login code, or asks you to confirm your email. In English, German, Spanish and French.",
    rule: { ...std, name: "One-time codes", trustLevel: "auto_reversible", conditions: { subject: templateWords("codes") }, actions: [label("Codes")] },
    example: { from: "no-reply@cloudnotes.test", fromName: "Cloudnotes", subject: "Your verification code is 418 207", body: "Enter 418 207 to finish signing in. The code expires in 10 minutes." },
  },
  {
    id: "shipping", category: "Deliveries", icon: "inbox", name: "Shipping updates",
    description: "Follow parcels in one place from “shipped” to “delivered”.",
    does: ["Adds the label “Shipping”. The email stays in the inbox."],
    decidedBy: "fixed", matches: "The subject says something has shipped, is out for delivery or was delivered, or gives a tracking number. In English, German, Spanish and French.",
    rule: { ...std, name: "Shipping updates", trustLevel: "auto_reversible", conditions: { subject: templateWords("shipping") }, actions: [label("Shipping")] },
    example: { from: "parcels@swiftpost.test", fromName: "Swiftpost", subject: "Your parcel is out for delivery", body: "Good news: your parcel will arrive today between 13:00 and 17:00." },
  },
  {
    id: "team-notifications", category: "Work", icon: "bell", name: "Team tool notifications",
    description: "Automatic email from the tools your team works in: the same news is already in the tool.",
    does: ["Adds the label “Notifications”.", "Archives the email."],
    decidedBy: "fixed", matches: "The sender's address is one of the listed tools.",
    rule: { ...std, name: "Team tool notifications", trustLevel: "auto_reversible", conditions: {}, actions: [label("Notifications"), { type: "archive" }] },
    fields: [{ key: "from", kind: "senders", label: "Tools", hint: "Addresses or @domains. Add the tools you use and remove the rest.", defaultValue: "notifications@github.com, @atlassian.net, @linear.app, @asana.com, @trello.com, @mail.notion.so, @slack.com" }],
    example: { from: "notifications@github.com", fromName: "GitHub", subject: "[acme/site] Fix the footer links (#214)", body: "A pull request was opened in acme/site." },
  },
  {
    id: "out-of-office", category: "Work", icon: "clock", name: "Out-of-office replies",
    description: "Automatic “I am away” replies tell you nothing you need to act on.",
    does: ["Adds the label “Auto-reply”.", "Marks the email as read.", "Archives the email."],
    decidedBy: "fixed", matches: "The subject starts with an automatic-reply marker such as “Out of office” or “Automatic reply”. In English, German, Spanish and French.",
    rule: { ...std, name: "Out-of-office replies", trustLevel: "auto_reversible", conditions: { subject: templateWords("out-of-office") }, actions: [label("Auto-reply"), { type: "mark_read" }, { type: "archive" }] },
    example: { from: "jo@partner-studio.test", fromName: "Jo Marsh", subject: "Automatic reply: Draft contract", body: "I am away until Monday 11 January and will answer when I am back." },
  },
  {
    id: "job-applications", category: "Work", icon: "user", name: "Job applications",
    description: "Replies about roles you applied for, gathered and starred while you are looking.",
    does: ["Adds the label “Job search”.", "Stars the email. It stays in the inbox."],
    decidedBy: "fixed", matches: "The subject mentions your application, an interview or a next step with a recruiter. In English, German, Spanish and French.",
    rule: { ...std, name: "Job applications", trustLevel: "auto_reversible", conditions: { subject: templateWords("job-applications") }, actions: [label("Job search"), { type: "star" }] },
    example: { from: "careers@brightharbor.test", fromName: "Bright Harbor Careers", subject: "Thank you for applying to Bright Harbor", body: "We received your application for Product Designer and will be in touch within two weeks." },
  },
  {
    id: "customer-questions", category: "Work", icon: "reply", name: "Questions that need a reply",
    description: "When a customer or client asks you something, a draft answer is waiting in the thread. Nothing is sent: you edit and send it yourself.",
    does: ["Adds the label “Needs reply”.", "Writes a draft reply and saves it in your drafts. It is not sent."],
    decidedBy: "ai", matches: "The AI reads the email and decides whether a customer or client is asking a question that needs your answer.",
    rule: { ...std, matchMode: "all", name: "Questions that need a reply", trustLevel: "auto_reversible", instructions: "A customer, client or prospect asks a direct question or makes a request that needs a personal reply from me. Not newsletters, receipts, automatic notifications or sales pitches.", conditions: {}, actions: [label("Needs reply"), { type: "draft_reply", params: { guidance: "Short, friendly and specific. Answer what was asked; if information is missing, say what you need." } }] },
    example: { from: "maria@lindqvist-design.test", fromName: "Maria Lindqvist", subject: "Can we move Thursday's delivery?", body: "Hi,\n\nCould the delivery planned for Thursday come on Friday morning instead? We will not have anyone on site before then.\n\nThanks,\nMaria" },
  },
  {
    id: "cold-outreach", category: "Sales", icon: "filter", name: "Cold outreach",
    description: "Sales pitches from strangers. Each one waits for your yes before anything happens, so a real opportunity is never filed away unseen.",
    does: ["Suggests the label “Cold outreach”.", "Suggests archiving the email.", "Both wait in the review queue for your approval."],
    decidedBy: "ai", matches: "The AI reads the email and decides whether it is an unrequested sales pitch.",
    rule: { ...std, matchMode: "all", name: "Cold outreach", trustLevel: "suggest", instructions: "An unsolicited sales or marketing pitch from a person or company I have no existing relationship with, offering their product or service (lead generation, SEO, development, recruiting and similar). Not a reply in an existing conversation and not a customer asking about my own services.", conditions: {}, actions: [label("Cold outreach"), { type: "archive" }] },
    example: { from: "tom@growthrocket.test", fromName: "Tom Avery", subject: "Quick question about your lead flow", body: "Hi there,\n\nI help companies like yours book 30 more sales calls a month. Do you have 15 minutes this week for a quick chat?\n\nTom" },
  },
  {
    id: "lead-source", category: "Sales", icon: "send", name: "Website leads",
    description: "When your website form tool reports a new lead, the lead gets your follow-up email straight away, in your words.",
    does: [
      "Adds the label “Lead” and stars the notification.",
      "Emails the lead your text, automatically, only when the notification comes from the sender you list and passes authentication.",
      "Never contacts the same lead twice and stops at the daily limit; anything unusual waits in the review queue.",
    ],
    decidedBy: "fixed", matches: "The email comes from the form tool address you enter. Email from anyone else never triggers it.",
    rule: { ...std, matchMode: "all", name: "Website leads", kind: "lead_source", trustLevel: "auto_all", conditions: {}, actions: [label("Lead"), { type: "star" }], leadSource: null },
    fields: [
      { key: "trustedSenders", kind: "senders", label: "Your form tool's sending address", hint: "The exact address your form notifications come from, for example the “from” of the last one you received." },
      { key: "templateSubject", kind: "text", label: "Subject of your email to the lead", hint: "You can use {{first_name}}." },
      { key: "templateBody", kind: "textarea", label: "Your email to the lead", hint: "Sent as written. {{first_name}} and {{company}} are filled in from the form. Keep it harmless to a stranger: anyone can type an address into a web form." },
      { key: "dailyCap", kind: "number", label: "Most emails to send in one day", hint: "A limit in case something unexpected happens.", defaultValue: "20", min: 1, max: 200 },
    ],
    example: { from: "notifications@forms.example", fromName: "Form tool", subject: "New form submission", body: "New lead\nName: Dana Reyes\nEmail: dana@acme.test\nCompany: Acme\nMessage: Could you send pricing?" },
  },
];

export const TRUST_LEVEL_TEXT: Record<TrustLevel, { label: string; meaning: string }> = {
  suggest: { label: "Always asks first", meaning: "Every action waits in the review queue for your approval." },
  auto_reversible: { label: "Acts by itself, undoable", meaning: "Labels, archiving, stars and drafts happen automatically and can be undone. Anything that would send mail waits for approval." },
  auto_all: { label: "Can send by itself", meaning: "May send mail without asking, within the hard limits described on the card." },
};

export const getTemplate = (id: string): RuleTemplate | undefined => RULE_TEMPLATES.find((template) => template.id === id);

/** Split "a@x.com, @y.com" into trimmed, lower-cased entries without duplicates. */
export function splitSenders(text: string): string[] {
  return [...new Set(text.split(/[,\n;]/).map((part) => part.trim().toLowerCase()).filter(Boolean))];
}

const SENDER = /^(@[a-z0-9-]+(\.[a-z0-9-]+)+|[^\s@,]+@[a-z0-9-]+(\.[a-z0-9-]+)+)$/;

/** Field values with every default filled in: the starting point for the "add" form. */
export function templateDefaults(template: RuleTemplate): Record<string, string> {
  return Object.fromEntries((template.fields ?? []).map((field) => [field.key, field.defaultValue ?? ""]));
}

/** True when the template has a field the user must fill in (no default). */
export const templateNeedsInput = (template: RuleTemplate): boolean => (template.fields ?? []).some((field) => field.defaultValue === undefined);

export type BuiltTemplate = { ok: true; rule: TemplateRule } | { ok: false; errors: Record<string, string> };

/**
 * Turn a template and the user's field values into the rule to create.
 * A missing or unusable value is reported per field; nothing is guessed.
 */
export function buildTemplateRule(template: RuleTemplate, values: Record<string, string> = {}): BuiltTemplate {
  const errors: Record<string, string> = {};
  const merged = { ...templateDefaults(template), ...values };
  const senders = (key: string): string[] => {
    const list = splitSenders(merged[key] ?? "");
    if (list.length === 0) errors[key] = "Enter at least one address.";
    else if (list.length > 20) errors[key] = "Enter 20 addresses at most.";
    else if (list.some((entry) => !SENDER.test(entry))) errors[key] = "Each entry must be an address (name@example.com) or a domain starting with @.";
    return list;
  };
  const rule: TemplateRule = { ...template.rule, conditions: { ...template.rule.conditions }, actions: template.rule.actions.map((action) => ({ ...action })) };

  for (const field of template.fields ?? []) {
    if (field.key === "from") {
      const list = senders("from");
      const joined = list.join(", ");
      if (!errors.from && joined.length > 500) errors.from = "That list is too long. Remove a few entries.";
      rule.conditions.from = joined;
    }
  }

  if (template.rule.kind === "lead_source") {
    const trustedSenders = senders("trustedSenders");
    if (!errors.trustedSenders && trustedSenders.some((entry) => entry.startsWith("@"))) {
      errors.trustedSenders = "Enter the full address, not a whole domain: only that exact sender should be able to trigger an email.";
    }
    const subject = (merged.templateSubject ?? "").trim();
    const body = (merged.templateBody ?? "").trim();
    const cap = Number(merged.dailyCap);
    if (!subject) errors.templateSubject = "Write the subject of your email.";
    else if (subject.length > 200) errors.templateSubject = "Keep the subject under 200 characters.";
    if (!body) errors.templateBody = "Write the email the lead will receive.";
    else if (body.length > 5000) errors.templateBody = "Keep the email under 5,000 characters.";
    if (!Number.isInteger(cap) || cap < 1 || cap > 200) errors.dailyCap = "Enter a whole number from 1 to 200.";
    rule.leadSource = { trustedSenders, template: { subject, body }, dailyCap: cap };
  }

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, rule };
}
