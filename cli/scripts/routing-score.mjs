// What a call in the routing check counts as. Only input the tool itself takes is a right answer, and a request
// that got no decision, because the model could not be asked, is neither right nor wrong.

const typed = (schema, v) => {
  if (schema.type === 'array') return Array.isArray(v) && v.every((x) => typed(schema.items ?? {}, x));
  if (schema.type === 'object') return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typed(schema.additionalProperties || {}, x));
  if (schema.type === 'integer') return Number.isInteger(v);
  if (schema.type && typeof v !== schema.type) return false;
  return !schema.enum || schema.enum.includes(v);
};

// Why the tool would not take this input as it is, or undefined.
export function refuses(specs, { tool, input }) {
  const spec = specs.find((s) => s.name === tool);
  if (!spec) return `there is no tool ${tool}`;
  const { properties = {}, required = [] } = spec.parameters ?? {};
  for (const [k, v] of Object.entries(input)) {
    if (!Object.hasOwn(properties, k)) return `${tool} has no ${k}`;
    if (!typed(properties[k], v)) return `${tool} does not take ${JSON.stringify(v)?.slice(0, 80)} as ${k}`;
  }
  const missing = required.find((k) => !Object.hasOwn(input, k));
  if (missing) return `${tool} needs ${missing}`;
  // Not in its schema, since a continued run takes them from the earlier one.
  if (tool === 'start_run' && input.continue === undefined && !input.inspectors?.length) return 'start_run needs inspectors';
  return undefined;
}

const inspectorsOf = (d) => (d.tool === 'run_inspector' ? [d.input.inspector] : (d.input.inspectors ?? []));
export const runWith = (want, fix) => (d) => d.tool === 'start_run' && want.every((i) => inspectorsOf(d).includes(i)) && (fix === undefined || (d.input.fix === true) === fix);
export const inspector = (id) => (d) => (d.tool === 'run_inspector' || d.tool === 'start_run') && inspectorsOf(d).includes(id);

export function mark(specs, decision, expected) {
  if (decision.tool === 'error') return { mark: 'unasked', why: decision.text };
  if (decision.tool !== 'answer' && decision.tool !== 'none') {
    const why = refuses(specs, decision);
    if (why) return { mark: 'wrong', why };
  }
  return { mark: expected(decision) ? 'right' : 'wrong' };
}

export function tally(marks) {
  const n = (m) => marks.filter((x) => x === m).length;
  const unasked = n('unasked');
  return { ok: marks.length > 0 && !unasked, said: `${n('right')} of ${marks.length} right${unasked ? `, but ${unasked} got no decision from the model, so this is not a result` : ''}` };
}
