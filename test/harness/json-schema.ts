// A small JSON Schema (draft-04) checker for the vendored SARIF 2.1.0 schema (test only; never in
// the bundle). It implements every keyword that schema uses: $ref (to #/definitions), type,
// properties, required, additionalProperties, items, enum, minimum, maximum, minItems,
// uniqueItems, pattern, format (uri, uri-reference, date-time), anyOf and oneOf. `default`,
// `description`, `title` and `id` do not constrain. A keyword it does not know is a test failure,
// so the checker can never pass a document by ignoring part of the schema.

type Schema = Record<string, unknown>;

const KNOWN = new Set(["$ref", "type", "properties", "required", "additionalProperties", "items", "enum", "minimum", "maximum", "minItems", "uniqueItems", "pattern", "format", "anyOf", "oneOf", "default", "description", "title", "id", "$schema", "definitions"]);

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function typeMatches(want: string, got: string): boolean {
  return want === got || (want === "number" && got === "integer");
}

function formatOk(format: string, v: string): boolean {
  switch (format) {
    case "uri":
      return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(v) && !/\s/.test(v);
    case "uri-reference":
      return !/\s/.test(v);
    case "date-time":
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v);
    default:
      throw new Error(`format not implemented: ${format}`);
  }
}

export function validate(root: Schema, value: unknown): string[] {
  const errors: string[] = [];
  const defs = (root["definitions"] ?? {}) as Record<string, Schema>;
  const check = (schema: Schema, v: unknown, at: string): void => {
    for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`schema keyword not implemented: ${k} at ${at}`);
    const ref = schema["$ref"];
    if (typeof ref === "string") {
      const m = /^#\/definitions\/(.+)$/.exec(ref);
      if (m === null || defs[m[1] as string] === undefined) throw new Error(`unresolved $ref ${ref}`);
      check(defs[m[1] as string] as Schema, v, at);
    }
    const t = typeOf(v);
    const type = schema["type"];
    if (type !== undefined) {
      const types = Array.isArray(type) ? (type as string[]) : [type as string];
      if (!types.some((w) => typeMatches(w, t))) {
        errors.push(`${at}: expected ${types.join("|")}, got ${t}`);
        return;
      }
    }
    if (Array.isArray(schema["enum"]) && !(schema["enum"] as unknown[]).some((e) => JSON.stringify(e) === JSON.stringify(v))) errors.push(`${at}: ${JSON.stringify(v)} not in enum`);
    if (typeof v === "number") {
      if (typeof schema["minimum"] === "number" && v < schema["minimum"]) errors.push(`${at}: ${v} < minimum ${schema["minimum"]}`);
      if (typeof schema["maximum"] === "number" && v > schema["maximum"]) errors.push(`${at}: ${v} > maximum ${schema["maximum"]}`);
    }
    if (typeof v === "string") {
      if (typeof schema["pattern"] === "string" && !new RegExp(schema["pattern"], "u").test(v)) errors.push(`${at}: "${v}" does not match ${schema["pattern"]}`);
      if (typeof schema["format"] === "string" && !formatOk(schema["format"], v)) errors.push(`${at}: "${v}" is not a ${schema["format"]}`);
    }
    if (Array.isArray(v)) {
      if (typeof schema["minItems"] === "number" && v.length < schema["minItems"]) errors.push(`${at}: fewer than ${schema["minItems"]} items`);
      if (schema["uniqueItems"] === true && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) errors.push(`${at}: items are not unique`);
      if (schema["items"] !== undefined) v.forEach((x, i) => check(schema["items"] as Schema, x, `${at}[${i}]`));
    }
    if (t === "object") {
      const o = v as Record<string, unknown>;
      const props = (schema["properties"] ?? {}) as Record<string, Schema>;
      for (const r of (schema["required"] ?? []) as string[]) if (!(r in o)) errors.push(`${at}: missing required "${r}"`);
      for (const [k, x] of Object.entries(o)) {
        if (props[k] !== undefined) check(props[k] as Schema, x, `${at}.${k}`);
        else if (schema["additionalProperties"] === false) errors.push(`${at}: property "${k}" is not allowed`);
        else if (typeof schema["additionalProperties"] === "object") check(schema["additionalProperties"] as Schema, x, `${at}.${k}`);
      }
    }
    for (const key of ["anyOf", "oneOf"] as const) {
      const list = schema[key];
      if (!Array.isArray(list)) continue;
      const passing = (list as Schema[]).filter((s) => validate({ ...s, definitions: defs }, v).length === 0).length;
      if (key === "anyOf" ? passing === 0 : passing !== 1) errors.push(`${at}: ${key} matched ${passing} of ${list.length}`);
    }
  };
  check(root, value, "$");
  return errors;
}
