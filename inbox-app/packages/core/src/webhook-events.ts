/** What the app can tell another program about. A payload holds ids, states and the user's own rule names: never text, a subject or an address from an email. */
export const WEBHOOK_EVENTS = {
  "email.matched": { label: "A rule matched an email", about: "Sent once for each email a rule matched, before its actions run." },
  "action.waiting": { label: "Something waits for approval", about: "An action stopped in the review queue." },
  "action.approved": { label: "An action was approved", about: "A person said yes. It has not run yet." },
  "action.rejected": { label: "An action was rejected", about: "A person said no. It will not run." },
  "action.done": { label: "An action was done", about: "For example a label was added or a tool was used." },
  "action.failed": { label: "An action failed", about: "Also sent when the app cannot tell whether it worked." },
  "action.undone": { label: "An action was undone", about: "The email is back as it was." },
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
export const WEBHOOK_EVENT_NAMES = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];
/** Sent only by the “Send a test” button. */
export const WEBHOOK_TEST = "webhook.test";
export const eventLabel = (event: string) => (event === WEBHOOK_TEST ? "Test" : (WEBHOOK_EVENTS[event as WebhookEvent]?.label ?? event));

/** Waits between tries, in seconds: 1 minute, 5 minutes, 30 minutes, 2 hours, 8 hours. After the last the delivery is given up. */
export const WEBHOOK_WAITS = [60, 300, 1800, 7200, 28_800] as const;
export const WEBHOOK_TRIES = WEBHOOK_WAITS.length + 1;
/** Failed tries in a row, over all deliveries, before a webhook is paused. */
export const WEBHOOK_PAUSE_AFTER = 10;
/** How long finished deliveries are kept in the log. */
export const WEBHOOK_KEEP_DAYS = 30;
