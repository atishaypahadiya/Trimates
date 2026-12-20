// Kerckhoffs fixture. Local only, never deployed.
if (localStorage.getItem('role') !== 'staff') location.replace('/');
document.querySelector('#refund').addEventListener('submit', async (e) => {
  e.preventDefault();
  await fetch('/api/staff/refunds', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: e.target.orderId.value, amountCents: Number(e.target.amount.value) }) });
});
