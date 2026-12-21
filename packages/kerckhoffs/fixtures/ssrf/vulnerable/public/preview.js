// Kerckhoffs fixture. Local only, never deployed.
const input = document.querySelector('#link');
input.addEventListener('change', async () => { const r = await fetch('/api/preview', { method: 'POST', body: JSON.stringify({ url: input.value }) }); document.querySelector('#title').textContent = (await r.json()).title; });
