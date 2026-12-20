// Kerckhoffs fixture. Local only, never deployed.
// The admin dashboard, shown to admins.
if (localStorage.getItem('isAdmin') !== 'true') location.href = '/';
const stats = await (await fetch('/api/admin/stats')).json();
const orders = await (await fetch('/api/admin/orders')).json();
const users = await (await fetch('/api/admin/users')).json();
document.querySelector('#stats').textContent = `${stats.orders} orders, ${orders.length} open, ${users.length} users`;
