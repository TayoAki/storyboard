import type { RuleAction } from "./types";

/**
 * What the guided setup offers: a few categories most inboxes share, and a
 * few that suit what a person does. Each becomes one ordinary rule.
 */

/** The screens of the setup, in the order they are shown. */
export const ONBOARDING_STEPS = ["welcome", "sorted", "chat", "voice", "drafts", "unsubscribe", "role", "categories", "replies", "custom", "sample", "done"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** What happens to the emails of a category. "none": the app leaves them alone. */
export const CATEGORY_CHOICES = ["label", "archive", "none"] as const;
export type CategoryChoice = (typeof CATEGORY_CHOICES)[number];

/** The accents a category can be drawn in; the screens turn them into the theme's colours. */
export type CategoryHue = "green" | "purple" | "orange" | "blue" | "amber" | "red";

export type SetupCategory = {
  id: string;
  name: string;
  /** What lands in it, in one plain sentence. */
  help: string;
  icon: string;
  hue: CategoryHue;
  /** The starter rule it turns on. Null: the cold-email filter, which has a rule of its own. */
  template: string | null;
  /** The label that rule adds. */
  label: string;
  start: CategoryChoice;
  /** False when putting these out of sight would be a mistake: it is then not offered. */
  canArchive: boolean;
};

/** In the order the screen lists them. */
export const SETUP_CATEGORIES: readonly SetupCategory[] = [
  { id: "reply", name: "Needs reply", help: "Somebody asks you something and is waiting for your answer.", icon: "reply", hue: "green", template: "customer-questions", label: "Needs reply", start: "label", canArchive: false },
  { id: "newsletters", name: "Newsletters", help: "Mailing lists, blogs and digests you signed up for.", icon: "mail", hue: "purple", template: "newsletters", label: "Newsletter", start: "label", canArchive: true },
  { id: "marketing", name: "Marketing", help: "Sales, discounts and offers from shops and services.", icon: "tag", hue: "orange", template: "marketing", label: "Marketing", start: "archive", canArchive: true },
  { id: "calendar", name: "Calendar", help: "Invitations, and meetings that were moved or cancelled.", icon: "calendar", hue: "blue", template: "calendar", label: "Calendar", start: "label", canArchive: true },
  { id: "receipts", name: "Receipts", help: "Invoices, order confirmations and proof of payment.", icon: "check-circle", hue: "green", template: "receipts", label: "Receipts", start: "label", canArchive: true },
  { id: "notifications", name: "Notifications", help: "Automatic updates from tools such as GitHub, Slack and Trello.", icon: "bell", hue: "amber", template: "team-notifications", label: "Notifications", start: "label", canArchive: true },
  { id: "security", name: "Security", help: "New sign-ins and password changes. They are starred and always stay in your inbox.", icon: "shield", hue: "red", template: "security", label: "Security", start: "label", canArchive: false },
  { id: "cold", name: "Cold email", help: "Sales pitches from strangers. Anyone you have written to is never counted.", icon: "filter", hue: "blue", template: null, label: "Cold email", start: "archive", canArchive: true },
];

/** The order their rules are checked in, because the first match wins: an offer also has an “unsubscribe” line, and a security alert must not count as a newsletter. */
export const SETUP_RULE_ORDER: readonly string[] = ["security", "receipts", "calendar", "notifications", "marketing", "newsletters", "reply"];

export type SuggestedCategory = { id: string; name: string; help: string; /** What the AI is told to look for. */ instructions: string };

const SUGGESTED = {
  urgent: { name: "Urgent", help: "Something has to happen today or tomorrow.", instructions: "A real person needs something from me by today or tomorrow, or something I am responsible for has stopped working. Not marketing that only claims to be urgent." },
  feedback: { name: "Customer feedback", help: "Praise, complaints and ideas from the people who use what you make.", instructions: "A customer or user gives an opinion, a complaint or an idea about our product or service." },
  investors: { name: "Investors", help: "Anything from the people who fund you, or might.", instructions: "The email is from or about an investor, a fund or fundraising for our company. Not newsletters about investing." },
  board: { name: "Board", help: "Board meetings, papers and decisions.", instructions: "The email is about our board: its meetings, papers, votes or members." },
  bugs: { name: "Bugs", help: "Reports that something is broken.", instructions: "Someone reports a fault, an error or an outage in software that I work on." },
  reviews: { name: "Code reviews", help: "Requests to look at someone's change.", instructions: "I am asked to review code, a pull request or a merge request, or someone answers such a review." },
  clients: { name: "Clients", help: "Messages from the people you work for.", instructions: "A client I already work for writes about their project, work or contract." },
  proposals: { name: "Proposals", help: "New work, quotes and contracts.", instructions: "Someone asks for a quote or proposal, answers one, or sends a contract to sign." },
  travel: { name: "Travel plans", help: "Bookings and changes to trips.", instructions: "The email confirms, changes or cancels a flight, train, hotel or car, or plans a trip." },
  buyers: { name: "Buyers and sellers", help: "People with a property to buy, sell or view.", instructions: "A person writes about buying, selling, renting or viewing a property, or makes or answers an offer on one." },
  closing: { name: "Closings", help: "Paperwork for deals under way.", instructions: "The email is about the paperwork of a property deal under way: inspection, loan, title, escrow or closing date." },
  sponsors: { name: "Sponsors", help: "Brands that want to work with you.", instructions: "A brand or agency offers or discusses a paid collaboration, a sponsorship or an affiliate deal with me." },
  orders: { name: "Order problems", help: "Late, lost, wrong or returned orders.", instructions: "A buyer writes about an order that is late, missing, wrong, damaged or to be returned or refunded." },
  suppliers: { name: "Suppliers", help: "The people you buy from.", instructions: "A supplier, manufacturer or shipping company writes about stock, prices, orders or deliveries for my business." },
  escalations: { name: "Escalations", help: "Unhappy customers who need a person now.", instructions: "A customer is angry, threatens to leave, or asks for a manager or a refund after an earlier answer did not help." },
  leads: { name: "Hot leads", help: "People who sound ready to buy.", instructions: "A possible customer asks about price, a demo, a trial or the next step to buy from us." },
  press: { name: "Press", help: "Journalists and events.", instructions: "A journalist, podcast or event organiser asks for an interview, a comment or a talk." },
  deals: { name: "Deal flow", help: "Founders who are raising.", instructions: "A founder or an introducer writes about a company that is raising money." },
  courses: { name: "Courses", help: "Teachers, deadlines and grades.", instructions: "The email is from my school or university about a course, an assignment, an exam or a grade." },
  family: { name: "Friends and family", help: "Personal mail from people you know.", instructions: "A personal message from a friend or relative. Not from a company and not about work." },
  bills: { name: "Bills", help: "Money you still have to pay.", instructions: "The email says a bill, rent, tax or subscription payment is due or overdue." },
} satisfies Record<string, Omit<SuggestedCategory, "id">>;
type SuggestedId = keyof typeof SUGGESTED;
export const SUGGESTED_CATEGORIES: readonly SuggestedCategory[] = Object.entries(SUGGESTED).map(([id, entry]) => ({ id, ...entry }));

const role = (id: string, name: string, icon: string, ...suggested: SuggestedId[]) => ({ id, name, icon, suggested: suggested as string[] });
/** What a person does, and the categories worth offering them. */
export const SETUP_ROLES = [
  role("founder", "Founder", "zap", "feedback", "investors", "urgent"),
  role("executive", "Executive", "chart", "board", "urgent"),
  role("small-business", "Small business owner", "home", "clients", "suppliers", "urgent"),
  role("engineer", "Software engineer", "flask", "bugs", "reviews"),
  role("assistant", "Assistant", "calendar", "urgent", "travel"),
  role("realtor", "Real estate", "key", "buyers", "closing"),
  role("creator", "Content creator", "star", "sponsors", "press"),
  role("consultant", "Consultant", "chat", "clients", "proposals"),
  role("shop", "Online shop", "tag", "orders", "suppliers"),
  role("support", "Customer support", "help", "escalations", "bugs"),
  role("sales", "Sales", "send", "leads", "proposals"),
  role("marketing", "Marketing", "volume", "press", "feedback"),
  role("investor", "Investor", "activity", "deals", "board"),
  role("student", "Student", "edit", "courses", "bills"),
  role("personal", "Just my own mail", "user", "family", "bills"),
  role("other", "Something else", "more", "urgent", "clients"),
];
export const SETUP_ROLE_IDS = SETUP_ROLES.map((entry) => entry.id);
export const suggestedFor = (roleId: string | null): SuggestedCategory[] =>
  (SETUP_ROLES.find((entry) => entry.id === roleId)?.suggested ?? []).map((id) => SUGGESTED_CATEGORIES.find((entry) => entry.id === id)!);

/** What a rule does now, in the words of the setup. */
export const choiceOf = (rule: { enabled: boolean; actions: RuleAction[] } | undefined): CategoryChoice =>
  !rule?.enabled ? "none" : rule.actions.some((action) => action.type === "archive") ? "archive" : "label";

/** The same steps with the archiving added or taken out; everything else a person set stays. */
export function withChoice(actions: RuleAction[], choice: CategoryChoice): RuleAction[] {
  if (choice === "none") return actions;
  const rest = actions.filter((action) => action.type !== "archive");
  if (choice === "label") return rest.length ? rest : actions;
  return actions.some((action) => action.type === "archive") ? actions : [...actions, { type: "archive" }];
}
