import type { ToolSpec } from '../brain/brain.js';

const NAME_KEYS = ['name', 'function', 'tool'];
const INPUT_KEYS = ['arguments', 'parameters', 'input', 'args'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// A reply that is nothing but one call to a tool Trimates has, written as JSON text by a model that does not
// call tools natively: its tool's name and input, or undefined. Anything around the JSON but one code fence,
// a name no tool has, or an input without what the tool requires, keeps the reply as text.
export function callInText(text: string, specs: readonly ToolSpec[]): { name: string; input: Record<string, unknown> } | undefined {
  const body = text.trim().replace(/^```(?:json)?\n([\s\S]*)\n```$/, '$1').trim();
  if (!body.startsWith('{') || !body.endsWith('}')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isObject(parsed)) return undefined;
  const nameKey = NAME_KEYS.filter((k) => typeof parsed[k] === 'string');
  const inputKey = INPUT_KEYS.filter((k) => k in parsed);
  if (nameKey.length !== 1 || inputKey.length > 1 || Object.keys(parsed).length !== nameKey.length + inputKey.length) return undefined;
  const spec = specs.find((s) => s.name === parsed[nameKey[0]!]);
  if (!spec) return undefined;
  let input: unknown = inputKey.length ? parsed[inputKey[0]!] : {};
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return undefined;
    }
  }
  if (!isObject(input)) return undefined;
  const required = Array.isArray(spec.parameters.required) ? (spec.parameters.required as unknown[]) : [];
  if (required.some((k) => typeof k !== 'string' || !(k in input))) return undefined;
  return { name: spec.name, input };
}
