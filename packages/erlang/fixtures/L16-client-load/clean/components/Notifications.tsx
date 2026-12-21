'use client';

import { useEffect, useState } from 'react';
import { getJson } from '@/lib/api';

export function Notifications() {
  const [items, setItems] = useState<{ id: number; text: string }[]>([]);
  const [seen, setSeen] = useState(0);

  useEffect(() => {
    getJson('/api/notifications').then(setItems);
  }, []);

  useEffect(() => {
    getJson('/api/health').then(() => setSeen(Date.now()));
  }, []);

  return <ul data-seen={seen}>{items.map((item) => <li key={item.id}>{item.text}</li>)}</ul>;
}
