import { MAX_ARGUMENTS } from "./tool-schema";

/** Apps connected through Composio: what can be said about them without asking anybody. */

/** open: nothing to sign in to. sign_in: the service's own page. key: the person pastes a key on Composio's page. setup: whoever runs this app must register with the service first. */
export type AppWay = "open" | "sign_in" | "key" | "setup";
const KEY_SCHEMES = ["API_KEY", "BEARER_TOKEN", "BASIC", "BASIC_WITH_JWT", "GOOGLE_SERVICE_ACCOUNT"];
export type SignIn = { way: AppWay; scheme: string | null; managed: boolean };

/** The easiest way in that a service offers. */
export function signInFor(app: { noAuth: boolean; schemes: readonly string[]; managed: readonly string[] }): SignIn {
  if (app.noAuth || (app.schemes.length === 1 && app.schemes[0] === "NO_AUTH")) return { way: "open", scheme: null, managed: false };
  if (app.managed.length) return { way: "sign_in", scheme: app.managed[0]!, managed: true };
  // The service registers this app by itself, when somebody signs in.
  if (app.schemes.includes("DCR_OAUTH")) return { way: "sign_in", scheme: "DCR_OAUTH", managed: false };
  const key = KEY_SCHEMES.find((scheme) => app.schemes.includes(scheme));
  if (key) return { way: "key", scheme: key, managed: false };
  return { way: "setup", scheme: app.schemes[0] ?? null, managed: false };
}

/** Composio's tools for running Composio itself: they could reach every connection of the project, those of other customers too. */
export const appIsBlocked = (slug: string) => !/^[a-z0-9_-]{1,80}$/i.test(slug) || slug === "composio" || (slug.startsWith("composio") && slug !== "composio_search");

/** What an action is marked with. Composio sets these marks as well as it can, so the name has to agree. Anything that is not plainly for reading only counts as a change. */
export const CHANGING_WORDS = "(^|_)(SEND|CREATE|ADD|UPDATE|DELETE|REMOVE|POST|REPLY|INVITE|UPLOAD|WRITE|INSERT|APPEND|ARCHIVE|CANCEL|MOVE|PATCH|PUT|SET|TRIGGER|EXECUTE|RUN|PAY|REFUND|CHARGE|FORWARD|PUBLISH|SHARE|REVOKE|MERGE|CLOSE|APPROVE|SUBSCRIBE|UNSUBSCRIBE|ASSIGN|COPY|DUPLICATE|RENAME|REPLACE|SCHEDULE|SUBMIT|STAR|FOLLOW|UPSERT|CLEAR|BOOK)(_|$)";
const CHANGING = new RegExp(CHANGING_WORDS, "i");
export const readsOnly = (marks: unknown, name = ""): boolean => {
  if (typeof marks !== "object" || marks === null || CHANGING.test(name)) return false;
  const given = marks as Record<string, unknown>;
  return given.readOnlyHint === true && !["createHint", "updateHint", "deleteHint", "destructiveHint"].some((hint) => given[hint] === true);
};

/** "SLACK_SEND_MESSAGE" in words, for an action without a name of its own. */
export const actionWords = (app: string, name: string) => {
  const bare = name.toUpperCase().startsWith(`${app.toUpperCase()}_`) ? name.slice(app.length + 1) : name;
  const words = bare.replaceAll("_", " ").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const fits = (types: readonly unknown[], value: unknown) => types.some((type) =>
  type === "array" ? Array.isArray(value) : type === "object" ? isObject(value) : type === "integer" ? Number.isInteger(value) : type === "null" ? value === null : typeof value === type);

/** What is wrong with values that the assistant filled in. Checks names and kinds; the service checks the rest. */
export function argumentProblems(schema: unknown, values: unknown): string[] {
  if (!isObject(values)) return ["The values must be an object."];
  if (JSON.stringify(values).length > MAX_ARGUMENTS) return ["The values are too long."];
  const shape = isObject(schema) ? schema : {};
  const properties = isObject(shape.properties) ? shape.properties : {};
  const required = (Array.isArray(shape.required) ? shape.required : []).filter((name): name is string => typeof name === "string");
  const problems = required.filter((name) => !Object.hasOwn(values, name)).map((name) => `“${name}” is missing.`);
  for (const [name, value] of Object.entries(values)) {
    if (!Object.hasOwn(properties, name)) {
      problems.push(`There is no value called “${name.slice(0, 60)}”.`);
      continue;
    }
    const property = properties[name];
    const types = isObject(property) ? [property.type].flat().filter((type) => typeof type === "string") : [];
    if (types.length && !fits(types, value)) problems.push(`“${name}” must be ${types.join(" or ")}.`);
  }
  return problems;
}
