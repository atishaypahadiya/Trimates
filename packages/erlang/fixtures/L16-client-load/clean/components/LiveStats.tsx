'use client';

import { useEffect, useState } from 'react';
import { getJson } from '@/lib/api';

export function LiveStats() {
  const [stats, setStats] = useState<{ status: string; n: number }[]>([]);
  const [health, setHealth] = useState(true);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const load = () => getJson('/api/stats').then(setStats);
    load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') getJson('/api/health').then((h) => setHealth(h.ok)); };
    const id = setInterval(check, 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return <p data-health={health} data-now={now}>{stats.map((s) => `${s.status}: ${s.n}`).join(', ')}</p>;
}
