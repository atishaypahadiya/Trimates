// Kerckhoffs fixture. Local only, never deployed.
import { jwtDecode } from 'jwt-decode';
const { name } = jwtDecode(localStorage.getItem('token') ?? '');
document.querySelector('#hello').textContent = `Hello, ${name}`;
await fetch('/api/me', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
