/** What the panel says while a tool runs, what it offers to start with, and where it may take a person. Pure. */
export const WORKING: Record<string, string> = {
  find_mail: "Looking through your mail", read_mail: "Reading the conversation", what_happened: "Looking up what was done", waiting_for_approval: "Looking at the review queue", list_rules: "Looking at your rules",
  list_tasks: "Looking at your tasks", list_leads: "Looking at your leads", look_at_page: "Looking at this screen", point_at: "Showing you", go_to: "Opening the screen",
  suggest_mail_change: "Preparing a card", suggest_cleanup: "Preparing a card", suggest_task: "Preparing a card", suggest_email: "Writing", suggest_rule: "Preparing a card", suggest_rule_switch: "Preparing a card", suggest_browsing: "Preparing a card",
  list_apps: "Looking at your apps", find_app_actions: "Finding the right app", look_up_in_app: "Looking it up in your app", suggest_app_action: "Preparing a card", suggest_app: "Preparing a card",
};

const STARTERS: [RegExp, string[]][] = [
  [/^\/mail\/thread\//, ["Sum this conversation up", "Write a reply", "Make a task of this"]],
  [/^\/mail/, ["What needs an answer from me?", "Archive all newsletters", "Show me how to snooze an email"]],
  [/^\/rules/, ["Make a rule for receipts", "Which rules sent something lately?", "Show me how to test a rule"]],
  [/^\/review/, ["What is waiting, and why?", "Show me how to approve several at once"]],
  [/^\/leads/, ["Which leads went quiet?", "Look up a company on the web"]],
  [/^\/tasks/, ["What is due this week?", "Add a task for tomorrow"]],
];
export const startersFor = (path: string): string[] => STARTERS.find(([pattern]) => pattern.test(path))?.[1] ?? ["Help me with today's inbox", "What did the app do today?", "Show me how to make a rule"];

/** Only screens of this app: one from the menu, something below one, or a conversation. Never another site, a file or an API address. */
export function reachable(address: string, nav: { href: string }[]): boolean {
  if (!/^\/(?![/\\])[^\s\\]*$/.test(address) || address.includes("..")) return false;
  const path = address.split(/[?#]/)[0]!;
  if (/^\/(api|_next)(\/|$)/.test(path)) return false;
  return nav.some(({ href }) => path === href || (href !== "/" && path.startsWith(`${href}/`)));
}
