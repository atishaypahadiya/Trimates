// Kerckhoffs fixture. Local only, never deployed.
if (!localStorage.getItem('loggedIn')) location.href = '/login';
document.body.dataset.theme = localStorage.getItem('theme') ?? 'light';
const me = await (await fetch('/api/account')).json();
const products = await (await fetch('/api/products')).json();
document.querySelector('#hello').textContent = `${me.display_name}: ${products.length} products`;
