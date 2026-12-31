/**
 * A small JSON Schema checker for the API tests: enough of the 2020-12
 * vocabulary for the OpenAPI document (type, enum, properties, required,
 * additionalProperties, items, anyOf, $ref, simple bounds and date-time).
 * Returns the problems found; an empty list means the value fits.
 */
type Schema = Record<string, any>;

const typeOf = (value: unknown): string => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? (Number.isInteger(value) ? "integer" : "number") : typeof value);

export function validate(root: Schema, schema: Schema, value: unknown, path = "$"): string[] {
  if (schema.$ref) {
    const target = String(schema.$ref).replace(/^#\//, "").split("/").reduce<any>((node, part) => node?.[part], root);
    return target ? validate(root, target, value, path) : [`${path}: unknown $ref ${schema.$ref}`];
  }
  const problems: string[] = [];
  if (schema.anyOf) {
    if (!schema.anyOf.some((option: Schema) => validate(root, option, value, path).length === 0)) problems.push(`${path}: matches none of anyOf`);
  }
  const actual = typeOf(value);
  if (schema.type !== undefined) {
    const allowed: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.includes(actual) && !(actual === "integer" && allowed.includes("number"))) return [...problems, `${path}: expected ${allowed.join(" or ")}, got ${actual}`];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);

  if (typeof value === "string") {
    if (schema.format === "date-time" && (Number.isNaN(Date.parse(value)) || !/^\d{4}-\d{2}-\d{2}T/.test(value))) problems.push(`${path}: not a date-time`);
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, index) => problems.push(...validate(root, schema.items, item, `${path}[${index}]`)));
  }
  if (actual === "object") {
    const record = value as Record<string, unknown>;
    const properties: Record<string, Schema> = schema.properties ?? {};
    for (const name of schema.required ?? []) if (!(name in record)) problems.push(`${path}.${name}: missing`);
    for (const [name, item] of Object.entries(record)) {
      if (properties[name]) problems.push(...validate(root, properties[name], item, `${path}.${name}`));
      else if (schema.additionalProperties === false) problems.push(`${path}.${name}: not in the document`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") problems.push(...validate(root, schema.additionalProperties, item, `${path}.${name}`));
    }
  }
  return problems;
}
