/**
 * The actions a rule may use, and the one parameter each reads. Offer a type
 * here only once the worker can run it.
 *
 * One entry per line: this file is merged with a union driver, so only ever
 * add whole lines.
 */
export const RULE_ACTIONS = {
  label: { param: "label" },
  mark_read: { param: null },
  star: { param: null },
  archive: { param: null },
  move_folder: { param: "folder" },
  mark_spam: { param: null },
  draft_reply: { param: "guidance" },
  reply: { param: "body" },
  forward: { param: "to" },
  notify: { param: "channelId" },
  add_to_digest: { param: null },
  set_category: { param: "category" },
} as const satisfies Record<string, { param: string | null }>;

export type RuleActionType = keyof typeof RULE_ACTIONS;
export const ACTION_TYPES = Object.keys(RULE_ACTIONS) as [RuleActionType, ...RuleActionType[]];
export const paramOf = (type: RuleActionType): string | null => RULE_ACTIONS[type].param;
