// Kerckhoffs fixture. Local only, never deployed, never installed.
// Timers handed code as a string run it; timers handed a function call it.
// The first decoy below came from a self-scan of lib/live.js.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

const notify = (email) => console.log('notify', email);
const poll = (id) => console.log('poll', id);

app.post('/api/reminders', requireUser, async (req, res) => {
  setTimeout(`notify('${req.body.email}')`, Number(req.body.delayMs) || 0);
  res.json(202, { ok: true });
});

app.post('/api/watch/:id', requireUser, async (req, res) => {
  setInterval('poll(' + req.params.id + ')', 60000);
  res.json(202, { ok: true });
});

const deadline = (req, timeoutMs) => setTimeout(() => req.destroy(new Error(`no complete answer in ${timeoutMs / 1000} s`)), timeoutMs);
const retry = (n, run) => setTimeout(function () { console.log(`retry ${n}`); run(); }, 1000 * n);
const ready = (id) => setTimeout(async () => { console.log(`order ${id} ready`); }, 0);
const echo = (id) => setInterval((x) => console.log(`echo ${x}`), 1000, id);
const tick = (id) => setTimeout(id => console.log(`tick ${id}`), 0, id);

app.listen(3000, '127.0.0.1');
