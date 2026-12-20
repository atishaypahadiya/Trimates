import { headers } from 'next/headers';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const region = (await headers()).get('x-region');
  const orders = await fetch(`${process.env.API_URL}/orders?region=${region}`, { cache: 'no-store' }).then((r) => r.json());
  return <p>{orders.length} orders</p>;
}
