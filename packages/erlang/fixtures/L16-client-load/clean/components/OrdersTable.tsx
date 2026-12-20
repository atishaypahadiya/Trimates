'use client';

import { useEffect, useMemo, useState } from 'react';
import { getJson } from '@/lib/api';

export function OrdersTable({ status, page }: { status: string; page: number }) {
  const [orders, setOrders] = useState<{ id: number; total: number }[]>([]);
  const [count, setCount] = useState(0);
  const filters = useMemo(() => ({ status, page }), [status, page]);
  const query = useMemo(() => new URLSearchParams({ status, page: String(page) }), [status, page]);

  useEffect(() => {
    getJson(`/api/orders?status=${filters.status}&page=${filters.page}`).then((data) => setOrders(data.rows));
  }, [filters]);

  useEffect(() => {
    getJson(`/api/orders?${query}`).then((data) => setCount(data.count));
  }, [query]);

  useEffect(() => {
    document.title = `${count} orders`;
  });

  return <table><tbody>{orders.map((order) => <tr key={order.id}><td>{order.total}</td></tr>)}</tbody></table>;
}
