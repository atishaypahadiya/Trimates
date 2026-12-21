'use client';

import useSWR from 'swr';
import { useQuery } from '@tanstack/react-query';
import { getJson } from '@/lib/api';

export function Dashboard({ status }: { status: string }) {
  const stats = useSWR('/api/stats', getJson, { dedupingInterval: 30_000, revalidateOnFocus: false });
  const orders = useQuery({ queryKey: ['orders', status], queryFn: () => getJson(`/api/orders?status=${status}`), staleTime: 15_000 });
  const latest = useQuery({ queryKey: ['notifications'], queryFn: () => getJson('/api/notifications'), staleTime: 30_000 });
  const health = useSWR('/api/health', getJson);
  const ticker = useSWR('/api/notifications', getJson, { refreshInterval: 10_000, dedupingInterval: 5_000 });
  const totals = useSWR('/api/stats?range=week', getJson, { revalidateOnFocus: false, dedupingInterval: 60_000 });
  return <pre>{JSON.stringify([stats.data, orders.data, latest.data, health.data, ticker.data, totals.data])}</pre>;
}
