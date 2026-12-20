import { Providers } from '../providers';
import { OrdersTable } from '@/components/OrdersTable';
import { Dashboard } from '@/components/Dashboard';
import { LiveStats } from '@/components/LiveStats';
import { Notifications } from '@/components/Notifications';
import { Feed } from '@/components/Feed';

export default function Orders() {
  return (
    <Providers>
      <Dashboard status="open" />
      <OrdersTable status="open" page={1} />
      <LiveStats />
      <Notifications />
      <Feed url="wss://feed.example/orders" logUrl="wss://feed.example/log" />
    </Providers>
  );
}
