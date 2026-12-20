// Run nightly by hand or by cron, outside any request.
const all = await fetch(`${process.env.WAREHOUSE_URL}/catalogue`, { signal: AbortSignal.timeout(5 * 60 * 1000) });
console.log((await all.json()).length);
