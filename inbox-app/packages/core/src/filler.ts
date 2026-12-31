import { canLimit, checkValue, fieldsToFill, MAX_FIELD, NEW_NAMES_PER_DAY, NOT_FILLABLE, partsOf, render, type FieldRequest, type FieldValues, type FilledField, type FillIn } from "./fill";
import type { Message, ModelUsage, PlannerDeps, Rule, RuleAction } from "./types";

/** Most fields that ride along with the question which rule applies. More than this would crowd it out, so they get a call of their own. */
const WITH_CLASSIFY = 8;
const NO_ANSWER = "The AI did not answer for this field";

export type Filled = { params: Record<string, string>; filled: FilledField[]; /** Set when a field could not be filled in: the action is left out for this reason. */ problem?: string };

/**
 * Collects the "{{…}}" fields of the rules one email may match, has them
 * filled in with one question for all of them, and checks every value before
 * it can be used.
 */
export class FieldFiller {
  private requests = new Map<string, FieldRequest>();
  private values = new Map<string, string | null>();
  private problem: string | undefined;
  private asked = false;
  private newNames = new Map<string, string>();
  private categoryNames: Promise<string[]> | undefined;

  constructor(
    private message: Message,
    private deps: PlannerDeps,
  ) {}

  private categories(): Promise<string[]> {
    return (this.categoryNames ??= this.deps.fieldSupport?.categories() ?? Promise.resolve([]));
  }

  /** What the AI may choose from, or undefined when it may write freely. */
  private async options(field: FillIn): Promise<string[] | undefined> {
    if (field.kind !== "category") return field.allowed;
    const known = await this.categories();
    return field.allowed ? known.filter((name) => field.allowed!.some((value) => value.trim().toLowerCase() === name.trim().toLowerCase())) : known;
  }

  /** The requests for these rules' fields, made once each. */
  private async requestsOf(rules: Rule[]): Promise<FieldRequest[]> {
    const found: FieldRequest[] = [];
    for (const rule of rules) {
      for (const field of fieldsToFill(rule.actions)) {
        if (!field.kind) continue;
        const options = await this.options(field);
        if (field.kind === "category" && !options?.length) continue; // nothing to choose from: no question to ask
        for (const [part, instruction] of partsOf(field.template).entries()) {
          const id = this.id(rule, field, part);
          const request = this.requests.get(id) ?? { key: `f${this.requests.size + 1}`, kind: field.kind, instruction, ...(options ? { allowed: options } : {}) };
          this.requests.set(id, request);
          found.push(request);
        }
      }
    }
    return found;
  }
  private id = (rule: Rule, field: Pick<FillIn, "action" | "param">, part: number) => `${rule.id}/${field.action}/${field.param}/${part}`;

  /** Fields to send along with the classification, or undefined when there are none or too many. */
  async withClassify(rules: Rule[]): Promise<FieldRequest[] | undefined> {
    const requests = await this.requestsOf(rules);
    return requests.length > 0 && requests.length <= WITH_CLASSIFY ? requests : undefined;
  }

  accept(requests: FieldRequest[], values: FieldValues | undefined): void {
    for (const { key } of requests) if (values && Object.hasOwn(values, key)) this.values.set(key, values[key]!);
  }

  /** Ask for whatever these rules still need, once. */
  async ask(rules: Rule[]): Promise<ModelUsage | undefined> {
    if (this.asked) return undefined;
    this.asked = true;
    const missing = (await this.requestsOf(rules)).filter((request) => !this.values.has(request.key));
    if (missing.length === 0 || !this.deps.fillFields) return undefined;
    const answer = await this.deps.fillFields(this.message, missing);
    this.problem = answer.problem;
    this.accept(missing, answer.values);
    return answer.usage;
  }

  /** The action's parameters with every field filled in and checked. */
  async fill(rule: Rule, index: number): Promise<Filled> {
    const action: RuleAction = rule.actions[index]!;
    const result: Filled = { params: { ...(action.params ?? {}) }, filled: [] };
    for (const field of fieldsToFill(rule.actions).filter((entry) => entry.action === index)) {
      if (!field.kind) return { ...result, problem: NOT_FILLABLE };
      const done = await this.fillOne(rule, field);
      result.filled.push(done);
      if (done.result === null) result.problem ??= done.problem;
      else result.params[field.param] = done.result;
    }
    return result;
  }

  private async fillOne(rule: Rule, field: FillIn): Promise<FilledField> {
    const kind = field.kind!;
    const options = await this.options(field);
    const base = { param: field.param, kind, template: field.template, ...(field.allowed ? { allowed: field.allowed } : {}) };
    const parts: FilledField["parts"] = [];
    const values: string[] = [];
    let problem: string | undefined;
    for (const [part, instruction] of partsOf(field.template).entries()) {
      const request = this.requests.get(this.id(rule, field, part));
      const answered = request && this.values.has(request.key);
      const checked = answered || kind === "category" && !options?.length ? checkValue(kind, answered ? this.values.get(request.key) : "-", options) : ({ ok: false, problem: this.problem ?? NO_ANSWER } as const);
      parts.push({ instruction, value: checked.ok ? checked.value : null });
      if (checked.ok) values.push(kind === "guidance" ? `«${checked.value}»` : checked.value);
      else problem ??= checked.problem;
    }
    if (problem) return { ...base, parts, result: null, problem };
    const text = render(field.template, values);
    if ([...text].length > MAX_FIELD[kind]) return { ...base, parts, result: null, problem: `With the AI’s text it is longer than ${MAX_FIELD[kind]} characters` };
    if ((kind === "label" || kind === "folder") && !field.allowed) return { ...base, parts, ...(await this.name(text)) };
    return { ...base, parts, result: text };
  }

  /** A label or folder name: the mailbox's own spelling when it has one, and only so many new ones a day. */
  private async name(text: string): Promise<Pick<FilledField, "result" | "problem" | "newName">> {
    const support = this.deps.fieldSupport;
    if (!support) return { result: text };
    const known = this.newNames.get(text.toLowerCase());
    if (known) return { result: known, newName: true };
    const existing = await support.existingName(text);
    if (existing) return { result: existing };
    if ((await support.newNamesLeft()) - this.newNames.size <= 0) return { result: null, problem: `The AI already added ${NEW_NAMES_PER_DAY} new names to your mailbox today, so “${text}” was not added` };
    this.newNames.set(text.toLowerCase(), text);
    return { result: text, newName: true };
  }
}

/** Does any of these rules leave a value open that a list could limit? For screens. */
export const limitable = (action: RuleAction) => fieldsToFill([action]).some((field) => canLimit(field.kind));
