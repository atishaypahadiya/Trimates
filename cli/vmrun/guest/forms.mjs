// A form of a page, sent as a browser without scripts would send it. A server action of Next.js has no route a plan can
// name: React writes what calls it into the page, as hidden fields of a form that posts to the page itself. The plan
// names the page and what it fills in; the rest is taken from the page, so fields against forgery come along too.
import { entities } from './mail.mjs';

const PAGE = /^FORM (\S+)$/;
export const onForm = (s) => /^FORM\b/.test(s?.send ?? '');

export function checkForm(s, kept, where, { no, only, plain, checkPath, checkText, checkValue, WHO, ID, WORD }) {
  if (s.keep !== undefined) no(`${where}: a form is answered with a page, and nothing is kept from one`);
  only(s, ['id', 'by', 'send', 'form', 'press'], where);
  if (!ID.test(s.id ?? '')) no(`${where} has no short name`);
  if (!WHO.has(s.by)) no(`${where} is sent by nobody, A, B or owner`);
  const path = PAGE.exec(s.send)?.[1] ?? no(`${where} says FORM and the path of the page it is on`);
  checkPath(path.replace(WORD, 'x'));
  if (!plain(s.form) || Object.values(s.form).some((v) => typeof v !== 'string')) no(`${where} has a form of plain texts, {} where nothing is filled in`);
  if (Object.keys(s.form).some((k) => k.startsWith('$ACTION'))) no(`${where}: what calls the action is taken from the page`);
  if (s.press !== undefined && (typeof s.press !== 'string' || !s.press.trim() || s.press.length > 80)) no(`${where}: press is what the button says`);
  checkValue(s.form, kept, where);
  checkText(JSON.stringify([path, s.form, s.press]).replace(/"\{big:\d{1,7}\}"/g, '""'), kept, where);
}

const NAME = /<(\/?)([a-z][^\s/>]*)/iy;
const ATTR = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/y;
// What stands in these is text, whatever it looks like.
const TEXT = new Set(['script', 'style', 'title', 'textarea', 'iframe', 'xmp', 'noembed', 'noframes']);

function* tags(html) {
  for (let i = 0; (i = html.indexOf('<', i)) >= 0; ) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 2);
      if (end < 0) return;
      i = end + 3;
      continue;
    }
    NAME.lastIndex = i;
    const m = NAME.exec(html);
    if (!m) { i++; continue; }
    const tag = { name: m[2].toLowerCase(), close: m[1] === '/', attrs: {}, from: i };
    i = NAME.lastIndex;
    for (;;) {
      ATTR.lastIndex = i;
      const a = ATTR.exec(html);
      if (!a) break;
      i = ATTR.lastIndex;
      const k = a[1].toLowerCase();
      if (!Object.hasOwn(tag.attrs, k)) tag.attrs[k] = entities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    i = html.indexOf('>', i) + 1;
    // Cut short in the middle of a tag.
    if (!i) return;
    tag.to = i;
    if (!tag.close && TEXT.has(tag.name)) {
      const end = new RegExp(`</${tag.name}[\\s/>]`, 'gi');
      end.lastIndex = i;
      const at = end.exec(html)?.index ?? html.length;
      tag.text = html.slice(i, at);
      i = at;
    }
    yield tag;
  }
}

const words = (html) => entities(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
function formsOf(html) {
  const forms = [];
  const all = [];
  let [open, select, button, inert, base] = [undefined, undefined, undefined, 0, undefined];
  for (const { name, close, attrs, from, to, text } of tags(html)) {
    if (name === 'template') inert = Math.max(0, inert + (close ? -1 : 1));
    if (inert) continue;
    if (name === 'base' && attrs.href !== undefined) base ??= attrs.href;
    if (name === 'form') {
      if (close) open = undefined;
      else if (!open) forms.push((open = { attrs, controls: [] }));
    }
    if (button && (name === 'button' || (name === 'form' && close))) { button.says = words(html.slice(button.to, from)); button = undefined; }
    if (close) { if (name === 'select') select = undefined; continue; }
    if (name === 'option' && select) {
      const end = html.indexOf('<', to);
      select.options.push({ value: attrs.value ?? words(html.slice(to, end < 0 ? undefined : end)), chosen: 'selected' in attrs, off: 'disabled' in attrs });
    }
    if (!['input', 'select', 'textarea', 'button'].includes(name)) continue;
    const given = (attrs.type ?? '').toLowerCase();
    const type = name === 'button' ? (['reset', 'button'].includes(given) ? given : 'submit') : name === 'input' ? given || 'text' : name;
    const c = { type, to, name: attrs.name || undefined, value: name === 'textarea' ? entities(text).replace(/^\r?\n/, '') : attrs.value, attrs, off: 'disabled' in attrs, options: [], in: open };
    if (name === 'select') select = c;
    if (name === 'button') button = c;
    all.push(c);
  }
  for (const c of all) ('form' in c.attrs ? forms.find((f) => f.attrs.id === c.attrs.form) : c.in)?.controls.push(c);
  return { forms, base };
}

const BUTTONS = ['submit', 'image'];
const isField = (c) => c.name && ![...BUTTONS, 'reset', 'button', 'file'].includes(c.type);
const holds = (form, names) => names.every((n) => form.controls.some((c) => isField(c) && c.name === n));
export const hasForm = (html, names) => formsOf(html).forms.some((f) => holds(f, names));

const low = (t) => (t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const says = (c, press) => [c.says, c.attrs['aria-label'], c.name, c.value].some((t) => low(t) === low(press));
// What sending by this button changes.
const differs = (c) => JSON.stringify([c.name, c.name && c.value, ...['formaction', 'formmethod', 'formenctype'].map((k) => c.attrs[k])]);

function valuesOf(form, given, pressed) {
  const [fields, files, set] = [[], {}, new Set()];
  for (const c of form.controls) {
    if (!c.name) continue;
    // One the page has shut is filled in all the same: whoever sends it need not mind.
    if (isField(c) && Object.hasOwn(given, c.name)) {
      if (!set.has(c.name)) fields.push([c.name, String(given[c.name])]);
      set.add(c.name);
    } else if (c.off && c !== pressed) continue;
    else if (BUTTONS.includes(c.type)) { if (c === pressed) fields.push([c.name, c.value ?? '']); }
    else if (c.type === 'file') files[c.name] = { name: '', type: 'application/octet-stream', bytes: Buffer.alloc(0) };
    else if (c.type === 'checkbox' || c.type === 'radio') { if ('checked' in c.attrs) fields.push([c.name, c.value ?? 'on']); }
    else if (c.type === 'select') {
      const chosen = c.options.filter((o) => o.chosen && !o.off);
      const many = 'multiple' in c.attrs;
      const first = c.options.find((o) => !o.off);
      for (const o of many ? chosen : chosen.length ? chosen.slice(-1) : first ? [first] : []) fields.push([c.name, o.value]);
    } else if (isField(c)) fields.push([c.name, c.value ?? '']);
  }
  return { fields, files };
}

// The one form of the page that has these fields, as it is to be sent; no(why) where there is none, or more than one.
export function formOf(html, { form: given, press }, at, no) {
  const { forms, base } = formsOf(html);
  if (!forms.length) no('the page holds no form as it comes from the server');
  const names = Object.keys(given);
  const fits = forms.filter((f) => holds(f, names) && (press === undefined || f.controls.some((c) => BUTTONS.includes(c.type) && says(c, press))));
  const asked = [names.join(', '), press === undefined ? '' : `a button that says ${press}`].filter(Boolean).join(' and ');
  if (!fits.length) no(`no form of the page has ${asked}`);
  if (fits.length > 1) no(`more than one form of the page ${asked ? `has ${asked}` : 'could be meant'}`);
  const [form] = fits;
  const buttons = form.controls.filter((c) => BUTTONS.includes(c.type) && (press === undefined || says(c, press)));
  if (new Set(buttons.map(differs)).size > 1) no('the form has several buttons that send different things, and press does not say which');
  const pressed = buttons[0];
  const how = (k) => pressed?.attrs[`form${k}`] ?? form.attrs[k];
  const action = how('action')?.trim() || undefined;
  if (/^javascript:/i.test(action ?? '') || (how('method') ?? '').trim().toLowerCase() !== 'post') no('the form is sent by a script of the page, and not as a POST by itself');
  const kind = (how('enctype') ?? '').trim().toLowerCase();
  if (kind === 'text/plain') no('the form is sent as plain text');
  const from = action && base !== undefined && URL.canParse(base, at) ? new URL(base, at) : at;
  if (action && !URL.canParse(action, from)) no('the form leads to no address');
  const to = action ? new URL(action, from) : new URL(at);
  if (to.origin !== new URL(at).origin) no('the form leads to another address than the app\'s own');
  const { fields, files } = valuesOf(form, given, pressed);
  const missing = form.controls.find((c) => c.name && c.type !== 'hidden' && 'required' in c.attrs && !c.off && !Object.hasOwn(given, c.name) && !fields.some(([k, v]) => k === c.name && v !== ''));
  if (missing) no(`the form asks for ${missing.name.slice(0, 60)} as well`);
  return { path: to.pathname + to.search, type: kind === 'multipart/form-data' ? kind : 'application/x-www-form-urlencoded', fields, files, names };
}

const cookiesIn = (line) => new Map((line ?? '').split('; ').filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
// What an answer sets, by name; undefined for a cookie it takes away.
function cookiesOf(r) {
  return new Map([r.headers?.['set-cookie'] ?? []].flat().flatMap((line) => {
    const [first, ...more] = line.split(';').map((p) => p.trim());
    const m = /^([^=\s]+)=([\x21-\x7e]*)$/.exec(first);
    if (!m) return [];
    const of = (k) => more.find((p) => p.toLowerCase().startsWith(`${k}=`))?.slice(k.length + 1);
    const over = of('max-age') !== undefined ? Number(of('max-age')) <= 0 : Date.parse(of('expires') ?? '') <= Date.now();
    return [[m[1], m[2] && !over ? m[2] : undefined]];
  }));
}
// A browser's cookies after an answer.
export function jar(session, r) {
  const all = cookiesIn(session?.cookie);
  for (const [k, v] of cookiesOf(r)) if (v === undefined) all.delete(k); else all.set(k, v);
  const { cookie: _, ...rest } = session ?? {};
  return { ...rest, ...(all.size ? { cookie: [...all].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) };
}

// Cookies that open nothing: against forgery, of a message shown once, of where to go next.
const ASIDE = /csrf|xsrf|flash|toast|notice|error|message|callback|redirect|return|locale|theme/i;
// Whether a form signed somebody in. A page can say 200 to a wrong password, or lead back to itself, and hand out a new
// cookie with every answer: back at the same form, only a cookie that the page had not given before counts.
export function letsIn(r, had, { at, names }) {
  if (!(r.status >= 200 && r.status < 400)) return false;
  const before = cookiesIn(had.cookie);
  const fresh = [...cookiesOf(r)].filter(([k, v]) => v !== undefined && v.length >= 16 && !ASIDE.test(k) && before.get(k) !== v).map(([k]) => k);
  const to = r.status >= 300 && URL.canParse(r.to, at) ? new URL(r.to, at) : undefined;
  if (to && /(?:log|sign)[-_]?in|error|fail|invalid/i.test(to.pathname + to.search)) return false;
  const back = to ? to.pathname === new URL(at).pathname : hasForm(r.text, names);
  return back ? fresh.some((k) => !before.has(k)) : fresh.length > 0;
}
