#!/usr/bin/env node
// The rules brief: the project's system file, its overrides and the craft
// rules that must hold, as one page for an agent to read before it writes
// UI. Every value in it is the project's own or a rule's; Itten adds none.
//
// Usage:
//   node itten/inspector/brief.js --system itten.system.json [--overrides itten.overrides.json] [--out <file>]
// Prints Markdown, or writes it to --out. Without --overrides, it reads
// itten.overrides.json beside the working directory when there is one.
// Exit codes: 0 written; 64 bad usage, or a system or overrides file that
// cannot be read or is not valid.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArgs, bad, badInput, inputJSON, outputPath, startedAsCommand } from './usage.js';
import { validate } from '../scripts/lib/schema.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// The MUST rules of protocol/03-craft.md, with what verifies each.
export function craftRules(text = readFileSync(join(ROOT, 'protocol', '03-craft.md'), 'utf8')) {
  const out = [];
  for (const m of text.matchAll(/^### (CRF-\d{2}) · (.+)\nStrength: (\w+) · Verified by: (.+)$/gm)) {
    if (m[3] !== 'MUST') continue;
    const [byTool] = m[4].split(/;? ?manual:/);
    const checks = /\(inspector/.test(byTool) ? [...byTool.matchAll(/`([a-z0-9-]+)`/g)].map((x) => x[1]) : [];
    out.push({ id: m[1], title: m[2].trim(), checks, manual: /manual:/.test(m[4]) });
  }
  return out;
}

const list = (a) => a.join(', ');
const px = (v) => `${v} px`;
const easing = (e) => (Array.isArray(e) ? `cubic-bezier(${e.join(', ')})` : e);

export function brief(system, overrides = null) {
  const L = [`# Rules brief: ${system.name}`, '', `From \`itten.system.json\` (version ${system.version})${overrides ? ' and `itten.overrides.json`' : ''}. Build only from these values. A value that is not here is a departure: log it as an override with its reason, or ask.`, ''];
  const sp = system.spacing ?? {};
  L.push('## Spacing', '');
  if (sp.scale) L.push(`- Scale: ${list(sp.scale.map(String))} px.`);
  for (const f of sp.fluid ?? []) L.push(`- Fluid ${f.name}: ${px(f.min)} at ${px(f.minWidth)} to ${px(f.max)} at ${px(f.maxWidth)}.`);
  if (sp.groupRatioMin) L.push(`- The gap between groups is at least ${sp.groupRatioMin}× the largest gap inside them.`);
  L.push('- Set spacing in rem, so it follows the reader\'s text size.', '');
  const ty = system.type ?? {};
  L.push('## Type', '');
  for (const f of ty.families ?? []) L.push(`- ${f.name} (${f.role}), falling back to ${list(f.fallback ?? [])}.`);
  for (const st of ty.scale ?? []) {
    const size = st.fluid ? `${px(st.fluid.min)} at ${px(st.fluid.minWidth)} to ${px(st.fluid.max)} at ${px(st.fluid.maxWidth)}` : px(st.size);
    L.push(`- ${st.name}: ${size}, line height ${px(st.lineHeight)}, weight ${st.weight}${st.family ? `, ${st.family}` : ''}${st.tracking != null ? `, tracking ${st.tracking}` : ''}.`);
  }
  if (ty.measure) L.push(`- Running text: ${ty.measure.min ?? 0}${ty.measure.max != null ? ` to ${ty.measure.max}` : ' or more'} characters per line.`);
  if (ty.hangingPunctuation) L.push('- Opening quotes and bullets hang outside the text edge.');
  L.push('- Set sizes in rem, and only from the steps above.', '');
  if (system.grid) {
    L.push('## Grid', '');
    for (const b of system.grid.breakpoints) L.push(`- From ${px(b.minWidth)}: ${b.columns} column${b.columns === 1 ? '' : 's'}, gutter ${px(b.gutter)}, margin ${px(b.margin)}${b.maxWidth ? `, at most ${px(b.maxWidth)} wide` : ''}.`);
    L.push('');
  }
  if (system.radius) {
    L.push('## Radius', '', `- Set: 0, ${list(system.radius.scale.map(String))} px${system.radius.capsule ? ', and fully rounded ends' : ''}.`, `- Nested corners: ${system.radius.nesting === 'concentric' ? 'inner = outer − padding' : 'independent'}.`, '');
  }
  if (system.colour) {
    L.push('## Colour', '', 'Use a role, never a value. Every other colour is a departure.', '');
    for (const [name, r] of Object.entries(system.colour.roles)) L.push(`- ${name}: ${r.light}${r.dark ? ` (dark ${r.dark})` : ''}${typeof r.share === 'number' ? `, at most ${Math.round(r.share * 100)}% of the screen` : ''}.`);
    for (const p of system.colour.pairs ?? []) L.push(`- ${p.fg} on ${p.bg}: at least ${p.min}:1${p.use ? ` (${p.use})` : ''}.`);
    L.push('');
  }
  if (system.motion) {
    const m = system.motion;
    L.push('## Motion', '', `- Durations: ${list(Object.entries(m.durations).map(([k, v]) => `${k} (${v} ms)`))}.`, `- Easings: ${list(Object.entries(m.easings).map(([k, v]) => `${k} (${easing(v)})`))}.`, `- Under Reduce Motion: ${m.reducedMotion}.`, '');
  }
  if (system.targets || system.hairline) {
    L.push('## Targets and hairlines', '');
    if (system.targets) L.push(`- Targets at least ${px(system.targets.minimum ?? 24)}${system.targets.comfortable ? `, ${px(system.targets.comfortable)} where there is room` : ''}.`);
    if (system.hairline) L.push(`- Hairlines ${px(system.hairline.width)}, on whole device pixels at ${list((system.hairline.dpr ?? [1]).map((d) => `${d}x`))}.`);
    L.push('');
  }
  if (overrides?.overrides?.length) {
    L.push('## Overrides', '', 'Departures already decided. Each holds only where it says.', '');
    for (const o of overrides.overrides) {
      const where = [o.check && `\`${o.check}\``, o.selector && `\`${o.selector}\``, o.scope].filter(Boolean).join(', ');
      L.push(`- ${o.rule}${where ? ` (${where})` : ''}: ${o.instead ? `${o.instead} instead of ${o.value ?? 'the rule'}. ` : ''}${o.reason}`);
    }
    L.push('');
  }
  L.push('## Craft rules that must hold', '', 'From `protocol/03-craft.md`. The inspector checks those with a check named; read the rest there.', '');
  for (const r of craftRules()) {
    const by = [...(r.checks.length ? [`\`${r.checks.join('`, `')}\``] : []), ...(r.manual ? ['by hand'] : [])].join(', and ');
    L.push(`- ${r.id} ${r.title} (${by}).`);
  }
  L.push('', 'Then run the fast tier on each change: `node itten/inspector/inspect.js <url> --fast --system itten.system.json`.', '');
  return L.join('\n');
}

export const SPEC = { name: 'brief.js', usage: 'node itten/inspector/brief.js --system itten.system.json [--overrides itten.overrides.json] [--out <file>]', flags: { system: 'value', overrides: 'value', out: 'value' }, docs: 'docs/reference/brief.md' };

if (startedAsCommand(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), SPEC);
  if (!args.system) bad(SPEC, '--system is required: the brief is the project\'s own system');
  const system = inputJSON(SPEC, '--system', args.system);
  const { systemErrors } = await import('./inspect.js');
  const errors = systemErrors(system);
  if (errors.length) badInput(SPEC, `--system ${args.system} is not a valid system file: ${errors.join('; ')}`);
  const oPath = args.overrides ?? (existsSync('itten.overrides.json') ? 'itten.overrides.json' : null);
  let overrides = null;
  if (oPath) {
    overrides = inputJSON(SPEC, '--overrides', oPath);
    const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'overrides.schema.json'), 'utf8'));
    const oErrors = validate(schema, overrides);
    if (oErrors.length) badInput(SPEC, `--overrides ${oPath} is not a valid overrides file: ${oErrors.join('; ')}`);
  }
  if (args.out) outputPath(SPEC, '--out', args.out, { folder: false });
  const text = brief(system, overrides);
  if (args.out) writeFileSync(args.out, text);
  else process.stdout.write(text);
}
