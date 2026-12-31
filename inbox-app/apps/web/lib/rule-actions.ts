/**
 * The actions a rule may use, and the parameter each reads. Offer a type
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
  forward: { param: "to", extra: "note" },
  notify: { param: "channelId" },
  add_to_digest: { param: null },
  set_category: { param: "category" },
  attach_files: { param: "files" },
  create_task: { param: "templateId" },
  call_tool: { param: "toolId" },
} as const satisfies Record<string, { param: string | null; /** A second, optional parameter. */ extra?: string }>;

export type RuleActionType = keyof typeof RULE_ACTIONS;
export const ACTION_TYPES = Object.keys(RULE_ACTIONS) as [RuleActionType, ...RuleActionType[]];
export const paramOf = (type: RuleActionType): string | null => RULE_ACTIONS[type].param;
/** Every parameter an action reads, the main one first. */
export const paramsOf = (type: RuleActionType): string[] => [RULE_ACTIONS[type].param, (RULE_ACTIONS[type] as { extra?: string }).extra].filter((name): name is string => Boolean(name));
