import axios from 'axios';
import axiosRetry from 'axios-retry';

const warehouse = axios.create({ baseURL: process.env.WAREHOUSE_URL, timeout: 3_000 });

// The stock level of one product.
export async function stockOf(sku: string) {
  const res = await warehouse.get(`/stock/${sku}`);
  return res.data.level as number;
}

// axios-retry takes every attempt out of the one timeout, so these three retries end within 6 s.
export const suppliers = axios.create({ baseURL: process.env.SUPPLIERS_URL, timeout: 6_000 });
axiosRetry(suppliers, { retries: 3, retryDelay: axiosRetry.exponentialDelay });
