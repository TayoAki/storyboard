/**
 * Reading what a tool server says about its tools. The schema is written by
 * somebody else: it decides which boxes a form shows and which values are
 * refused early, and nothing more. It never changes what is approved or sent.
 */

export type ArgumentType = "text" | "number" | "integer" | "yesno" | "json";
export type ToolField = { name: string; type: ArgumentType; required: boolean; about: string; choices?: string[]; maxLength?: number };
export type ToolArguments = Record<string, unknown>;

export const MAX_TOOL_FIELDS = 40;
/** The longest arguments of one call, as JSON text. */
export const MAX_ARGUMENTS = 20_000;
export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const FIELD_NAME = /^[A-Za-z0-9_$][A-Za-z0-9_.$ -]{0,63}$/;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** "type" may be a list such as ["string", "null"]. */
function typeOf(schema: Record<string, unknown>): ArgumentType {
  const listed = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((entry) => entry !== "null");
  const types: Record<string, ArgumentType> = { string: "text", number: "number", integer: "integer", boolean: "yesno" };
  if (listed.length === 1 && typeof listed[0] === "string") return types[listed[0]] ?? "json";
  return Array.isArray(schema.enum) && schema.enum.every((entry) => typeof entry === "string") ? "text" : "json";
}

/** The boxes a person or a saved step fills in. A field the app cannot offer safely is named in `skipped`. */
export function toolFields(schema: unknown): { fields: ToolField[]; skipped: string[] } {
  if (!isObject(schema) || !isObject(schema.properties)) return { fields: [], skipped: [] };
  const required = Array.isArray(schema.required) ? schema.required : [];
  const fields: ToolField[] = [];
  const skipped: string[] = [];
  for (const name of Object.keys(schema.properties)) {
    const property = schema.properties[name];
    if (!FIELD_NAME.test(name) || UNSAFE.has(name) || fields.length >= MAX_TOOL_FIELDS) {
      skipped.push(name.slice(0, 64));
      continue;
    }
    const about = isObject(property) ? property : {};
    const type = typeOf(about);
    const choices = type === "text" && Array.isArray(about.enum) ? about.enum.filter((entry): entry is string => typeof entry === "string").slice(0, 100) : undefined;
    fields.push({
      name, type, required: required.includes(name), about: typeof about.description === "string" ? about.description : "",
      ...(choices?.length ? { choices } : {}), ...(typeof about.maxLength === "number" && about.maxLength > 0 ? { maxLength: about.maxLength } : {}),
    });
  }
  return { fields, skipped };
}

export type ValueCheck = { ok: true; value: unknown } | { ok: false; problem: string };
const bad = (problem: string): ValueCheck => ({ ok: false, problem });

/** Turn the text of one box into the value to send. Empty text means "leave it out" and is the caller's to handle. */
export function readValue(field: ToolField, text: string): ValueCheck {
  if (field.type === "text") {
    if (field.choices && !field.choices.includes(text)) return bad(`“${field.name}” must be one of the values the tool lists.`);
    if (field.maxLength && [...text].length > field.maxLength) return bad(`“${field.name}” can be at most ${field.maxLength} characters.`);
    return { ok: true, value: text };
  }
  if (field.type === "yesno") return text === "true" ? { ok: true, value: true } : text === "false" ? { ok: true, value: false } : bad(`“${field.name}” must be yes or no.`);
  if (field.type === "json") {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return bad(`“${field.name}” is not valid JSON.`);
    }
  }
  const number = Number(text.trim());
  if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text.trim()) || !Number.isFinite(number)) return bad(`“${field.name}” must be a number.`);
  if (field.type === "integer" && !Number.isSafeInteger(number)) return bad(`“${field.name}” must be a whole number.`);
  return { ok: true, value: number };
}

/** Build the arguments from text by field name. Every problem is listed. Fields the tool does not have are refused. */
export function buildArguments(schema: unknown, values: Readonly<Record<string, string>>): { ok: true; text: string } | { ok: false; problems: string[] } {
  const { fields } = toolFields(schema);
  const problems = Object.keys(values).filter((name) => !fields.some((field) => field.name === name)).map((name) => `The tool has no “${name}”.`);
  const args: ToolArguments = {};
  for (const field of fields) {
    const text = Object.hasOwn(values, field.name) ? values[field.name]! : "";
    if (text === "") {
      if (field.required) problems.push(`“${field.name}” is needed.`);
      continue;
    }
    const read = readValue(field, text);
    if (read.ok) args[field.name] = read.value;
    else problems.push(read.problem);
  }
  const text = JSON.stringify(args);
  if (text.length > MAX_ARGUMENTS) problems.push("That is more than one call may send.");
  return problems.length ? { ok: false, problems } : { ok: true, text };
}

const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
type HeaderPath = { header: string; path: string[] };
/**
 * Fields the protocol wants repeated as a header ("x-mcp-header"). Null when
 * an annotation breaks the protocol's rules: such a tool must be left out.
 */
export function mirroredHeaders(schema: unknown): HeaderPath[] | null {
  const found: HeaderPath[] = [];
  let valid = true;
  const walk = (node: unknown, path: string[], reachable: boolean, depth: number): void => {
    if (depth > 12) return void (valid = false);
    if (Array.isArray(node)) return node.forEach((entry) => walk(entry, path, false, depth + 1));
    if (!isObject(node)) return;
    if (Object.hasOwn(node, "x-mcp-header")) {
      const header = node["x-mcp-header"];
      const type = node.type;
      if (!reachable || path.length === 0 || typeof header !== "string" || !TOKEN.test(header) || !["string", "integer", "boolean"].includes(String(type))) valid = false;
      else found.push({ header, path });
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "properties" && isObject(child)) for (const [name, property] of Object.entries(child)) walk(property, [...path, name], reachable, depth + 1);
      else if (!["enum", "const", "default", "examples", "x-mcp-header"].includes(key)) walk(child, path, false, depth + 1);
    }
  };
  walk(schema, [], true, 0);
  const names = found.map((entry) => entry.header.toLowerCase());
  return valid && new Set(names).size === names.length ? found : null;
}

/** A header value the protocol's way: as it is when it is plain ASCII, base64 otherwise. */
export function headerValue(value: string): string {
  const plain = /^[\x20-\x7e]*$/.test(value) && value.trim() === value && !(value.startsWith("=?base64?") && value.endsWith("?="));
  if (plain) return value;
  let binary = "";
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return `=?base64?${btoa(binary)}?=`;
}

/** The headers that repeat these arguments. */
export function argumentHeaders(schema: unknown, args: ToolArguments): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const { header, path } of mirroredHeaders(schema) ?? []) {
    let value: unknown = args;
    for (const step of path) value = isObject(value) && Object.hasOwn(value, step) ? value[step] : undefined;
    if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") headers[`mcp-param-${header.toLowerCase()}`] = headerValue(String(value));
  }
  return headers;
}
