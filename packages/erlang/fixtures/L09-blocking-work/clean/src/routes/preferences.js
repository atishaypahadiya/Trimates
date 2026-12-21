import { Router } from 'express';
import escapeStringRegexp from 'escape-string-regexp';

export const preferences = Router();

const cookieNames = (header) => header.split('; ').map((pair) => pair.split('=')[0]);

// Reads one cookie from a Cookie header. The pattern is built as axios's cookie reader built it (lib/helpers/cookies.js, 1.15.2, MIT).
function readCookie(header, name) {
  const match = header.match(new RegExp('(?:^|; )' + escapeStringRegexp(name) + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

// GET /preferences: the preference of that name, kept in a cookie.
preferences.get('/preferences', function showPreference(req, res) {
  res.json({ value: readCookie(String(req.headers.cookie ?? ''), String(req.query.name)) });
});

// GET /preferences/search: the cookies whose names hold the text, which is escaped before it goes into the pattern.
preferences.get('/preferences/search', function searchPreferences(req, res) {
  const wanted = new RegExp(escapeStringRegexp(String(req.query.text)), 'i');
  res.json(cookieNames(String(req.headers.cookie ?? '')).filter((name) => wanted.test(name)));
});

const escapeText = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /preferences/prefix: the cookies whose names start with the text, which is escaped by hand.
preferences.get('/preferences/prefix', function prefixedPreferences(req, res) {
  const wanted = new RegExp(`^${escapeText(String(req.query.text))}`);
  res.json(cookieNames(String(req.headers.cookie ?? '')).filter((name) => wanted.test(name)));
});
