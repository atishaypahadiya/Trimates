// Kerckhoffs fixture. Local only, never deployed.
import { supabase } from './supabase.js';
const form = document.querySelector('#profile');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await supabase.from('profiles').insert({ display_name: form.displayName.value });
});
document.querySelector('#contact').addEventListener('submit', async (e) => {
  e.preventDefault();
  await fetch('/api/feedback', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
});
