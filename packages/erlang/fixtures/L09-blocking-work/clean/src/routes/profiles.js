import { Router } from 'express';
import { store } from '../store.js';

export const profiles = Router();

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLAN_NAMES = /^(\w+\s?)*$/;
const PLANS = ['free', 'team plan', 'enterprise'];

// PUT /profile/handle: changes the handle.
profiles.put('/profile/handle', async function saveHandle(req, res) {
  if (!HANDLE.test(req.body.handle)) return res.status(400).json({ error: 'handle' });
  await store.updateProfile(req.body.id, { handle: req.body.handle });
  res.status(204).end();
});

// PUT /profile/name: saves the display name and the tagline.
profiles.put('/profile/name', async function saveName(req, res) {
  const name = String(req.body.name).trimEnd();
  const tagline = String(req.body.tagline).slice(0, 140).replace(/\s+$/, '');
  await store.updateProfile(req.body.id, { name, tagline });
  res.status(204).end();
});

// PUT /profile/bio: saves the bio as text, with its word count.
profiles.put('/profile/bio', async function saveBio(req, res) {
  const bio = String(req.body.bio).replace(/<[^>]*>/g, '');
  const words = String(req.body.bio).split(/\s+/).length;
  await store.updateProfile(req.body.id, { bio, words });
  res.status(204).end();
});

// POST /profiles/search: the profiles with at least that many followers.
profiles.post('/profiles/search', async function searchProfiles(req, res) {
  if (!/^\d+(?:\.\d+)?$/.test(req.body.min)) return res.status(400).json({ error: 'min' });
  res.json(await store.profilesAbove(Number(req.body.min)));
});

// GET /profiles/:id: one profile; the id is digits only.
profiles.get('/profiles/:id', async function showProfile(req, res) {
  if (!/^\d+$/.test(req.params.id)) return res.status(404).end();
  res.json(await store.profile(Number(req.params.id)));
});

// POST /profiles/referral: records where a signup came from.
profiles.post('/profiles/referral', async function saveReferral(req, res) {
  const code = req.body.code;
  if (typeof code !== 'string' || code.length > 64) return res.status(400).json({ error: 'code' });
  const amount = /^\d+\.?\d*$/.test(code) ? Number(code) : 0;
  await store.saveReferral({ code, amount });
  res.status(204).end();
});

// GET /plans: the plans on offer; the names are the code's own.
profiles.get('/plans', function listPlans(req, res) {
  res.json(PLANS.filter((plan) => PLAN_NAMES.test(plan)));
});

// POST /profiles/filter: saves a filter, which must hold an assignment.
profiles.post('/profiles/filter', async function saveFilter(req, res) {
  if (!String(req.body.filter).includes('=')) return res.status(400).json({ error: 'filter' });
  await store.updateProfile(req.body.id, { filter: req.body.filter });
  res.status(204).end();
});

const LAUGHTER = /\bj+[aeiou]+(?:j+[aeiou]+)*j*\b/i;

// POST /profiles/comment: saves a comment, marked when it is only laughter.
profiles.post('/profiles/comment', async function saveComment(req, res) {
  const laughter = LAUGHTER.test(req.body.text);
  await store.updateProfile(req.body.id, { comment: req.body.text, laughter });
  res.status(204).end();
});

// GET /profiles/:id/filter: whether the stored filter is an assignment; the pattern runs on what the store holds.
profiles.get('/profiles/:id/filter', async function showFilter(req, res) {
  const profile = await store.profile(Number(req.params.id));
  res.json({ assignment: /^\w+=\w+$/.test(profile?.filter ?? '') });
});

// RFC 2397, data:[<mediatype>][;base64],<data>. The pattern is axios's (lib/helpers/fromDataURI.js, MIT).
const DATA_URL_PATTERN = /^([^,;/]+\/[^,;/]+)?((?:;[^,;=]+=[^,;]+)*)(;base64)?,([\s\S]*)$/;

// POST /profiles/picture: saves a picture sent as a data: URL.
profiles.post('/profiles/picture', async function savePicture(req, res) {
  const match = DATA_URL_PATTERN.exec(String(req.body.picture).slice('data:'.length));
  if (!match) return res.status(400).json({ error: 'picture' });
  await store.updateProfile(req.body.id, { picture: { type: match[1] ?? 'text/plain', base64: Boolean(match[3]) } });
  res.status(204).end();
});

// PUT /profile/website: saves the website's host without the dots a fully qualified name ends in.
profiles.put('/profile/website', async function saveWebsite(req, res) {
  const host = trimTrailingDots(String(req.body.host).toLowerCase());
  await store.updateProfile(req.body.id, { website: host });
  res.status(204).end();
});

// axios's own replacement for /\.+$/ (lib/helpers/shouldBypassProxy.js, MIT): one pass from the end.
function trimTrailingDots(value) {
  let end = value.length;
  while (end && value.charCodeAt(end - 1) === 46) end--;
  return end === value.length ? value : value.slice(0, end);
}
