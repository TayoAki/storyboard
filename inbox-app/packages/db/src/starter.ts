import { randomUUID } from "node:crypto";
import {
  buildTemplateRule, choiceOf, RULE_TEMPLATES, SETUP_CATEGORIES, SETUP_RULE_ORDER, SUGGESTED_CATEGORIES, withChoice,
  type CategoryChoice, type Rule, type SetupCategory,
} from "@app/core";
import { coldRuleId, getColdFilter, setColdFilter } from "./cold-email";
import { listRules, upsertRule, type Db } from "./index";
import { saveMailTab } from "./mail-tabs";
import { reorderRules } from "./rule-admin";

/** Categories that also get a tab above the inbox. A tab looks in all mail, so archived emails are in it too. */
const WITH_TAB = ["reply", "newsletters", "receipts"];

export type SetupChoices = Record<string, CategoryChoice>;

const named = (rules: Rule[], name: string) => rules.find((rule) => rule.name.toLowerCase() === name.toLowerCase());
const templateOf = (category: SetupCategory) => RULE_TEMPLATES.find((entry) => entry.id === category.template)!;
const ruleFor = (rules: Rule[], accountId: string, category: SetupCategory) =>
  category.template === null ? rules.find((rule) => rule.id === coldRuleId(accountId)) : named(rules, templateOf(category).name);

/**
 * What the setup shows for each category: what its rule does now, or the usual
 * answer while there is no rule. Once the setup was finished, no rule means
 * that the person wanted none.
 */
export function currentChoices(rules: Rule[], accountId: string, finished: boolean): SetupChoices {
  const choices: SetupChoices = {};
  for (const category of SETUP_CATEGORIES) {
    const rule = ruleFor(rules, accountId, category);
    choices[category.id] = rule || finished ? choiceOf(rule) : category.start;
  }
  for (const category of SUGGESTED_CATEGORIES) choices[category.id] = choiceOf(named(rules, category.name));
  return choices;
}

/** Whether the rule for emails that need an answer writes drafts. Null while there is no such rule. */
export function draftsReplies(rules: Rule[]): boolean | null {
  const rule = replyRule(rules);
  return rule ? rule.enabled && rule.actions.some((action) => action.type === "draft_reply") : null;
}
const REPLY = SETUP_CATEGORIES.find((category) => category.id === "reply")!;
const replyRule = (rules: Rule[]) => named(rules, templateOf(REPLY).name);

/**
 * Make the rules match the choices. A rule that is there already keeps
 * everything else that was set on it, and doing it again changes nothing.
 * The one for emails that need an answer starts without drafts: that is the
 * next question of the setup.
 */
export async function setUpCategories(db: Db, accountId: string, choices: SetupChoices): Promise<{ added: string[] }> {
  const before = await listRules(db, accountId);
  const added: string[] = [];
  const fresh: { id: string; category: string }[] = [];
  const apply = async (name: string, rule: Rule | undefined, choice: CategoryChoice, make: () => Omit<Rule, "position">, category?: string) => {
    if (choiceOf(rule) === choice) return;
    if (rule) return upsertRule(db, accountId, { ...rule, enabled: choice !== "none", actions: withChoice(rule.actions, choice) });
    const made = make();
    await upsertRule(db, accountId, { ...made, actions: withChoice(made.actions, choice) });
    added.push(name);
    if (category) fresh.push({ id: made.id, category });
  };

  for (const id of SETUP_RULE_ORDER) {
    const choice = choices[id];
    if (!choice) continue;
    const category = SETUP_CATEGORIES.find((entry) => entry.id === id)!;
    const template = templateOf(category);
    await apply(template.name, named(before, template.name), choice, () => {
      const built = buildTemplateRule(template, {});
      if (!built.ok) throw new Error(`${template.id} cannot be added without an answer`);
      return { ...built.rule, id: `rule_${randomUUID()}`, enabled: true, actions: built.rule.actions.filter((action) => action.type !== "draft_reply") };
    }, id);
    // A tab that is there already, or a mailbox at its limit of tabs, does not stop the setup.
    if (choice !== "none" && WITH_TAB.includes(id)) await saveMailTab(db, accountId, { name: category.name, search: { view: "all", label: category.label } });
  }
  for (const category of SUGGESTED_CATEGORIES) {
    const choice = choices[category.id];
    if (choice) {
      await apply(category.name, named(before, category.name), choice, () => ({
        id: `rule_${randomUUID()}`, name: category.name, enabled: true, kind: "standard", instructions: category.instructions, conditions: {}, matchMode: "all",
        trustLevel: "auto_reversible", actions: [{ type: "label", params: { label: category.name } }], leadSource: null,
      }));
    }
  }
  if (fresh.length && before.length) await inOrder(db, accountId, fresh);

  const cold = choices.cold;
  if (cold && choiceOf(before.find((rule) => rule.id === coldRuleId(accountId))) !== cold) {
    const was = await getColdFilter(db, accountId);
    await setColdFilter(db, accountId, cold === "none" ? { on: false } : { on: true, mode: cold });
    if (!was.exists) added.push("Cold email");
  }
  return { added };
}

/** New rules go where the setup would have put them: before the next one in its order, or before the first rule the AI decides. */
async function inOrder(db: Db, accountId: string, fresh: { id: string; category: string }[]): Promise<void> {
  const rules = await listRules(db, accountId);
  const order = rules.filter((rule) => !fresh.some((entry) => entry.id === rule.id));
  for (const { id, category } of fresh) {
    const rule = rules.find((entry) => entry.id === id)!;
    const later = SETUP_RULE_ORDER.slice(SETUP_RULE_ORDER.indexOf(category) + 1).map((next) => templateOf(SETUP_CATEGORIES.find((entry) => entry.id === next)!).name.toLowerCase());
    const at = order.findIndex((entry) => later.includes(entry.name.toLowerCase()) || (!rule.instructions && entry.kind === "standard" && Boolean(entry.instructions)));
    order.splice(at < 0 ? order.length : at, 0, rule);
  }
  await reorderRules(db, accountId, order.map((rule) => rule.id));
}

/** The setup's question “write drafts for me?”. Does nothing when the person wants no category for emails to answer. */
export async function setUpDrafts(db: Db, accountId: string, on: boolean): Promise<boolean> {
  const rules = await listRules(db, accountId);
  const rule = replyRule(rules);
  if (!rule || !rule.enabled || draftsReplies(rules) === on) return Boolean(rule?.enabled);
  const draft = buildTemplateRule(templateOf(REPLY), {});
  const steps = draft.ok ? draft.rule.actions.filter((action) => action.type === "draft_reply") : [];
  await upsertRule(db, accountId, { ...rule, actions: on ? [...rule.actions, ...steps] : rule.actions.filter((action) => action.type !== "draft_reply") });
  return true;
}
