// A run opens the same app many times, each time in a browser that knows
// nothing of it, and so asked for every stylesheet and picture anew. What was
// sent once in a run is given again from here. The pages themselves and their
// data are asked for each time.

const TYPES = new Set(['stylesheet', 'script', 'font', 'image']);
// Of the answer it came with and no other: how it was packed, and how many requests were left then.
const OF_ONE = /^(content-encoding|content-length|transfer-encoding|connection|keep-alive|date|age|retry-after|(x-)?rate-?limit.*|x-rate-limit.*)$/;

// One for a run. take: what a context is sent is kept; give: it is sent what is kept.
export function shared(url) {
  const { origin } = new URL(url), kept = new Map();
  const ours = (r) => TYPES.has(r.resourceType()) && r.method() === 'GET' && r.url().startsWith(`${origin}/`) && !r.headers().range;
  const take = (ctx) => ctx.on('response', async (res) => {
    const r = res.request(), headers = res.headers(), at = r.url();
    if (!ours(r) || kept.has(at) || res.status() !== 200 || headers['set-cookie']) return;
    const vary = (headers.vary ?? '').toLowerCase().split(',').map((v) => v.trim()).filter(Boolean);
    // A picture can be a live one. A dev server says no-store of every script, and a run reads one state of the app.
    if (vary.includes('*') || vary.includes('cookie') || (r.resourceType() === 'image' && /no-store/.test(headers['cache-control'] ?? ''))) return;
    const asked = r.headers();
    try {
      const body = await res.body();
      kept.set(at, { body, headers: Object.fromEntries(Object.entries(headers).filter(([k]) => !OF_ONE.test(k))), vary: vary.map((v) => [v, asked[v]]) });
    } catch { /* the page closed first: asked for again next time */ }
  });
  const give = (ctx) => ctx.route((u) => u.origin === origin, (route) => {
    const r = route.request(), has = ours(r) ? kept.get(r.url()) : null;
    if (!has || has.vary.some(([k, v]) => r.headers()[k] !== v)) return route.fallback();
    return route.fulfill({ status: 200, headers: has.headers, body: has.body });
  });
  // Chromium asks for every stylesheet once more when its rules are to be read (CSS.enable), past the page's own routes,
  // and an app that turned that one away would have had its refusal read as the stylesheet.
  const styles = async (cdp) => {
    const paused = ({ requestId, networkId, request }) => {
      const has = networkId ? null : kept.get(request.url);
      (has ? cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: Object.entries(has.headers).map(([name, value]) => ({ name, value: String(value) })), body: has.body.toString('base64') })
        : cdp.send('Fetch.continueRequest', { requestId })).catch(() => {});
    };
    cdp.on('Fetch.requestPaused', paused);
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${origin}/*` }] });
    try { await cdp.send('CSS.enable'); } finally { await cdp.send('Fetch.disable').catch(() => {}); cdp.off('Fetch.requestPaused', paused); }
  };
  return { take, give, styles };
}
