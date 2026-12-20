// Client code: checkout runs on the server.
export const checkout = () => fetch('/api/checkout', { method: 'POST' });
