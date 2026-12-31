import { describe, expect, it } from 'vitest';
import { doubtsOf, givenOf, heldBack } from './full-strength.js';
import { mailSettings, recipeForPlans } from './mail.js';
import { type Plan, readPlans } from './plan.js';
import type { AppRecipe } from './recipe.js';

const files = (all: Record<string, string>) => ({ files: Object.keys(all), read: (f: string) => all[f] });
const settings = (all: Record<string, string>) => { const got = mailSettings(files(all)); return 'env' in got ? got.env : got.why; };
const SENDS = "import nodemailer from 'nodemailer';\n";

describe('the settings that say where an app’s mail server is', () => {
  it('are those handed to nodemailer, whatever their names, and those named for it', () => {
    expect(settings({ 'src/mail.js': `${SENDS}export const t = nodemailer.createTransport({ host: process.env.POST_OFFICE, port: Number(process.env.POST_DOOR), auth: { user: process.env.EMAIL, pass: process.env.PASSWORD } });` })).toEqual({
      POST_OFFICE: '127.0.0.1', POST_DOOR: '587', EMAIL: 'trimates@example.invalid', PASSWORD: expect.stringMatching(/^trimates-made-up-/),
    });
    expect(settings({
      'src/env.ts': "export const env = { host: process.env.MAIL_SMTP_HOST, port: process.env.MAIL_SMTP_PORT, from: process.env.MAIL_FROM, driver: process.env.MAIL_DRIVER, imap: process.env.MAIL_IMAP_HOST, on: process.env.SMTP_ENABLED, port2: process.env.PORT };",
      'src/mail.ts': `${SENDS}import { env } from './env';\nexport const t = env.driver === 'smtp' ? nodemailer.createTransport({ host: env.host, port: env.port, secure: env.port === 465 }) : undefined;`,
    })).toEqual({ MAIL_SMTP_HOST: '127.0.0.1', MAIL_SMTP_PORT: '587', MAIL_FROM: 'trimates@example.invalid', MAIL_DRIVER: 'smtp', SMTP_ENABLED: 'true' });
    expect(settings({ 'a.js': `${SENDS}export const t = process.env.MAIL_DRIVER === 'smtp' && nodemailer.createTransport(process.env.SMTP_URL);` })).toEqual({ SMTP_URL: 'smtp://trimates:trimates@127.0.0.1:587', MAIL_DRIVER: 'smtp' });
  });

  it('are none where it sends another way, or writes the address in its code', () => {
    expect(settings({ 'a.js': "import { Resend } from 'resend';\nnew Resend(process.env.RESEND_API_KEY);" })).toBe('it sends its mail through Resend, on the internet, which the VM does not reach');
    expect(settings({ 'a.js': `${SENDS}nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.EMAIL_USER } });` })).toMatch(/^no setting says where/);
    expect(settings({ 'a.js': 'app.listen(1)' })).toMatch(/^Trimates found no code/);
  });
});

const CODE = `${SENDS}const mail = () => nodemailer.createTransport({ host: process.env.SMTP_HOST, port: process.env.SMTP_PORT });
app.post('/register', (q, s) => mail().sendMail({}));
app.get('/notes/:id', (q, s) => s.json({}));`;
const APP = files({ 'server.js': CODE });
const RECIPE: AppRecipe = { start: 'node server.js', egress: [], env: { SMTP_PORT: '9', TITLE: 'x' }, shapes: { SMTP_PORT: 'number', KEY: 'uuid' } };
const step = (id: string, by: 'A' | 'B', send: string) => ({ id, by, send });
const READS: Plan['parts'][number] = { kind: 'reaches', steps: [step('own', 'A', 'GET /notes/1'), step('other', 'B', 'GET /notes/1')], ask: { own: 'own', other: 'other' } };
const plan = (more: Partial<Plan> = {}): Plan => ({ id: 'p', claim: 'c', parts: [READS], ...more });
const CONFIRMED = { signUp: { send: 'POST /register', json: {} }, confirm: { send: 'POST /verify', json: { code: '{me.code}' } } };

describe('the catcher of an app’s mail', () => {
  it('is given only to a copy whose plans need it', () => {
    expect(recipeForPlans(RECIPE, APP, [plan()])).toEqual({ recipe: RECIPE });
    expect(recipeForPlans(RECIPE, APP, [plan({ people: CONFIRMED })])).toEqual({ recipe: { ...RECIPE, env: { SMTP_PORT: '587', SMTP_HOST: '127.0.0.1', TITLE: 'x' }, shapes: { KEY: 'uuid' }, mail: { names: ['SMTP_HOST', 'SMTP_PORT'] } } });
    expect(recipeForPlans(RECIPE, files({ 'a.js': '' }), [plan({ people: CONFIRMED })])).toEqual({ recipe: RECIPE, why: expect.stringMatching(/no code that sends mail/) });
  });

  const { recipe } = recipeForPlans(RECIPE, APP, [plan({ people: CONFIRMED })]);
  const held = heldBack(APP, doubtsOf(APP, '', givenOf({ ...recipe, env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '587' } }, {})), true);
  const part = async (state: string, people?: Plan['people'], how = held, first = READS) => (await readPlans(JSON.stringify({ format: 'trimates-plans/1', entered: [], plans: [{ id: 'p', parts: [{ state, facts: { how: 'read', line: true, status: 404 }, sent: [{ id: 'own' }, { id: 'other' }] }] }] }), { plans: [plan({ ...(people ? { people } : {}), parts: [first] })], routes: ['POST /register', 'POST /verify', 'GET /notes/:id'], held: how, files: APP, say: (s) => s }))[0]!.parts[0]!;

  it('sends to a person whatever people who came in by a mail have shown, and says so', async () => {
    expect(await part('held', CONFIRMED)).toMatchObject({ state: 'seen', said: expect.stringContaining('its SMTP_HOST is set for a stand-in for its mail server, run by Trimates') });
    expect(await part('refuted', CONFIRMED)).toMatchObject({ state: 'none', kind: 'setting' });
    expect((await part('seen', CONFIRMED)).said).toMatch(/a stand-in for its mail server, run by Trimates, had a part in it$/);
    // Even where the code was read as having no part in it.
    expect(await part('held', CONFIRMED, () => undefined)).toMatchObject({ state: 'seen' });
    expect(await part('refuted', undefined, () => undefined, { ...READS, kind: 'shows', steps: [{ ...READS.steps[0]!, send: 'GET {A.link}' }, READS.steps[1]!], ask: { step: 'other', status: 200 } })).toMatchObject({ state: 'none', kind: 'setting' });
  });

  it('leaves a route that sends no mail as it was, for people who need none', async () => {
    expect(await part('held')).toMatchObject({ state: 'held' });
  });

  it('counts every setting where a link is opened, since its route is not known', async () => {
    let asked: string[] | undefined;
    await part('held', { ...CONFIRMED, confirm: { send: 'GET {me.link}' } }, (_, routes) => ((asked = routes), undefined));
    expect(asked).toEqual([]);
  });
});
