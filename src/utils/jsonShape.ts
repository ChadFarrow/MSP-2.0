// Reads a JSON value by a JSON Schema: the schema that /api/v1/build-feed shows to a
// program is the same object that checks the request, so the two cannot differ. It knows
// only the keywords in JsonSchema below; a schema that needs another one adds it here.
import { stripXmlForbidden } from './xmlGenerator.js';

export interface JsonSchema {
  type: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean' | readonly ['string', 'null'];
  /** The name of the field in a message to a person. For an array item: the word before its number ("Song 3"). */
  title: string;
  /** What to send. It ends the message for a missing field, so write it as a full sentence. */
  description?: string;
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  pattern?: string;
  /** The only texts that fit. */
  enum?: readonly string[];
  format?: 'uri';
  minimum?: number;
  maximum?: number;
}

export interface FieldIssue {
  /** Where in the request, for example `tracks[2].title`. Empty: the whole request. */
  field: string;
  code: string;
  /** One or two plain sentences that an agent can read to a person. */
  message: string;
}

/** A request of junk must not make an answer of megabytes. */
const MAX_ISSUES = 200;

const join = (path: string, key: string) => (path ? `${path}.${key}` : key);

/** The schema of a field, and its name for a person: "Song 3: Split 1: Percent". */
function lookUp(schema: JsonSchema, path: string): { schema: JsonSchema; label: string } | null {
  let at = schema;
  let label = schema.title;
  let prefix = '';
  for (const step of path.match(/[^.[\]]+/g) ?? []) {
    const next = at.items && /^\d+$/.test(step) ? at.items : at.properties?.[step];
    if (!next) return null;
    label = prefix + next.title;
    if (next === at.items) {
      label += ` ${Number(step) + 1}`;
      prefix = `${label}: `;
    }
    at = next;
  }
  return { schema: at, label };
}

/** "Song 3: Audio file": the field as a person knows it. */
export function fieldLabel(schema: JsonSchema, field: string): string {
  return lookUp(schema, field)?.label ?? field;
}

/** The issue for a field with nothing in it, worded by the schema. */
export function missingField(schema: JsonSchema, field: string): FieldIssue {
  const found = lookUp(schema, field);
  if (!found) return { field, code: 'missing', message: `${field} is missing.` };
  const { description } = found.schema;
  return { field, code: 'missing', message: `${found.label} is missing.${description ? ` ${description}` : ''}` };
}

const typeName = (schema: JsonSchema): string => {
  if (typeof schema.type !== 'string') return 'text or null';
  return { object: 'an object', array: 'a list', string: 'text', integer: 'a whole number', number: 'a number', boolean: 'true or false' }[schema.type];
};

/**
 * The parts of `input` that fit the schema, and an issue for each part that does not.
 *
 * A part that does not fit is left out of `value`, so the caller can go on and find the
 * other mistakes too. Text comes back trimmed and without characters that XML forbids; an
 * empty text counts as missing. Only names from the schema are read, so a key such as
 * `__proto__` in the request reaches nothing.
 */
export function readShape(input: unknown, root: JsonSchema): { value: unknown; issues: FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const add = (issue: FieldIssue) => {
    if (issues.length < MAX_ISSUES) issues.push(issue);
  };

  // `label` is the name of this value, `prefix` the words before the names of its parts.
  const read = (value: unknown, schema: JsonSchema, path: string, label: string, prefix: string): unknown => {
    const refuse = (code: string, message: string): undefined => {
      add({ field: path, code, message: `${label} ${message}` });
      return undefined;
    };

    if (schema.type === 'object') {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        refuse('wrong_type', `must be ${typeName(schema)}.`);
        return {};
      }
      const given = value as Record<string, unknown>;
      const known = Object.keys(schema.properties ?? {});
      for (const key of Object.keys(given)) {
        if (known.includes(key)) continue;
        const name = key.slice(0, 60);
        add({ field: join(path, name), code: 'unknown_field', message: `${prefix}MSP does not know the field "${name}". The fields here are: ${known.join(', ')}.` });
      }
      const out: Record<string, unknown> = {};
      for (const key of known) {
        const child = schema.properties![key];
        const childPath = join(path, key);
        const present = Object.hasOwn(given, key) && given[key] !== undefined;
        const nullable = typeof child.type !== 'string';
        // null in a field that cannot be null means "nothing": the same as no field.
        const kept = present && (given[key] !== null || nullable)
          ? read(given[key], child, childPath, prefix + child.title, prefix)
          : undefined;
        if (kept !== undefined) out[key] = kept;
        else if (schema.required?.includes(key) && !issues.some(issue => issue.field === childPath)) add(missingField(root, childPath));
      }
      return out;
    }

    if (schema.type === 'array') {
      if (!Array.isArray(value)) return refuse('wrong_type', `must be ${typeName(schema)}.`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        refuse('too_many', `can have ${schema.maxItems} entries at most. This one has ${value.length}.`);
      }
      if (value.length < (schema.minItems ?? 0)) refuse('missing', `must have ${schema.minItems} or more entries.`);
      return value.slice(0, schema.maxItems).map((item, i) => {
        const itemPath = `${path}[${i}]`;
        const itemLabel = `${prefix}${schema.items!.title} ${i + 1}`;
        const kept = item === null ? undefined : read(item, schema.items!, itemPath, itemLabel, `${itemLabel}: `);
        if (kept === undefined && !issues.some(issue => issue.field === itemPath)) add(missingField(root, itemPath));
        return kept;
      });
    }

    if (schema.type === 'integer' || schema.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) {
        return refuse('wrong_type', `must be ${typeName(schema)}.`);
      }
      const { minimum = -Infinity, maximum = Infinity } = schema;
      if (value < minimum || value > maximum) return refuse('out_of_range', `must be from ${minimum} to ${maximum}.`);
      return value;
    }

    if (schema.type === 'boolean') return typeof value === 'boolean' ? value : refuse('wrong_type', `must be ${typeName(schema)}.`);

    if (value === null) return null; // only a nullable type gets here with null
    if (typeof value !== 'string') return refuse('wrong_type', `must be ${typeName(schema)}.`);
    const text = stripXmlForbidden(value).trim();
    if (!text) return undefined;
    if (schema.maxLength !== undefined && text.length > schema.maxLength) {
      return refuse('too_long', `can have ${schema.maxLength} characters at most. This one has ${text.length}.`);
    }
    if (schema.enum && !schema.enum.includes(text)) return refuse('not_in_list', `cannot be "${text}". Take one of these: ${schema.enum.join(', ')}.`);
    if (schema.pattern && !new RegExp(schema.pattern).test(text)) {
      return refuse('bad_format', `has the wrong form.${schema.description ? ` ${schema.description}` : ''}`);
    }
    return text;
  };

  return { value: read(input, root, '', root.title, ''), issues };
}
