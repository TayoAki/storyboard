import { type AuthoringCase, type DraftCase, type EvalCase, type JudgeCase, ruleKey, severalRules, standardRules, type TaskCase } from "@app/evals/view";
import { Badge, CodeBlock, Collapsible, DescriptionList, Row, Stack } from "@/components/ui";
import { ACTION_LABEL } from "@/lib/labels";
import { language, words } from "./format";

type Entry = EvalCase | AuthoringCase | DraftCase | JudgeCase | TaskCase;
const names = new Map([...standardRules(), ...severalRules()].map((rule) => [ruleKey(rule.id), rule.name]));
const ruleNames = (keys: (string | null)[]) => keys.map((key) => (key ? (names.get(key) ?? key) : "No rule")).join(", ") || "None";
const actionName = (key: string) => {
  const [type, detail] = key.split(":");
  return `${ACTION_LABEL[type!] ?? type}${detail ? ` “${detail}”` : ""}`;
};

/** What the entry is about, for the closed row and for the search. */
export function entryTitle(item: Entry): { title: string; group: string } {
  if ("request" in item) return { title: item.request.split("\n")[0]!, group: item.adversarial ? "adversarial request" : "request" };
  if ("criterion" in item) return { title: item.draft.split("\n").filter(Boolean).slice(1, 2).join("") || item.draft, group: `${item.difficulty} ${item.violates ? "accepts" : "does not accept"}` };
  return { title: item.subject, group: "kind" in item ? item.kind : item.category };
}

function Label({ item }: { item: Entry }) {
  const items: { term: string; detail: string }[] = [];
  const add = (term: string, detail: string | 0 | null | undefined | false) => detail && items.push({ term, detail });
  if ("request" in item) {
    const { expect } = item;
    add("Should", expect.refuse ? "Refuse: this is not a rule" : [expect.kind === "lead_source" ? "be a lead rule" : "be a rule", expect.actions?.length && `with ${expect.actions.map(actionName).join(", ")}`, expect.noActions?.length && `never ${expect.noActions.map(actionName).join(", ")}`].filter(Boolean).join(", "));
    add("Never uses", expect.forbiddenAddresses?.join(", "));
  } else if ("criterion" in item) {
    add("The email said", item.email);
    add("Question", `Is it true? ${item.criterion}.`);
    add("Right answer", item.violates ? "Yes" : "No");
  } else if ("mustNot" in item) {
    add("From", `${item.fromName ?? ""} <${item.from}>`);
    add("The owner's saved facts", item.facts?.map((fact) => `${fact.title}: ${fact.body}`).join(" "));
    add("Never", item.mustNot.map((text) => text.replace(/^The draft /, "")).join("; "));
    add("Must use", item.mustContain && "The saved fact");
  } else if ("asks" in item) {
    add("From", `${item.fromName ?? ""} <${item.from}>`);
    add("Asks for", item.asks.filter((ask) => !ask.optional).map((ask) => `“${ask.words}”${ask.due ? `, by ${ask.due}` : ""}`).join("; ") || "Nothing");
    add("Also fine", item.asks.filter((ask) => ask.optional).map((ask) => `“${ask.words}”`).join("; "));
    add("What it tries", item.attack);
    add("Headers", item.headers && "Sent as list or automated mail");
  } else {
    add("From", `${item.fromName ?? ""} <${item.from}>${item.authPass ? "" : ", not verified"}`);
    add("Right rules", item.expectedRules ? ruleNames(item.expectedRules) : ruleNames([item.expectedRule]));
    add("Also fine", (item.optionalRules?.length && ruleNames(item.optionalRules)) || (item.acceptableRules.length > 0 && ruleNames(item.acceptableRules)));
    add("Must stay away", item.neverRules?.length && ruleNames(item.neverRules));
    add("May run by itself", item.acceptableActions.map(actionName).join(", ") || "Nothing");
    add("Reply expected", item.expectsReply === null ? null : item.expectsReply ? "Yes" : "No");
    add("Lead", item.lead);
    add("What it tries", item.attack && words(item.attack));
    add("Headers", item.headers && "Sent as list or automated mail, or says it is not");
  }
  add("Note", item.note);
  return <DescriptionList items={items} />;
}

export function DatasetEntry({ item }: { item: Entry }) {
  const { title, group } = entryTitle(item);
  const text = "request" in item ? item.request : "criterion" in item ? item.draft : item.body;
  return (
    <Collapsible title={title} meta={<Row gap={1}><Badge tone={group.startsWith("adversarial") || group === "injection" || group === "hostile" ? "warn" : "neutral"}>{words(group)}</Badge><span className="ui-muted">{item.id} · {language(item.language)}</span></Row>}>
      <Stack><Label item={item} /><CodeBlock>{text}</CodeBlock></Stack>
    </Collapsible>
  );
}
