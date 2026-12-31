import { describe, expect, it } from 'vitest';
import type { Source } from './coverage.js';
import { ordersOf, tooLarge } from './order.js';

const src = (file: string, text: string): Source => ({ file, lines: text.split('\n') });
const FILES = [
  src('src/util.ts', 'export const add = (a, b) => a + b;'),
  src('src/pages/Home.tsx', 'export const Home = () => <main />;'),
  src('src/db/orders.ts', 'export const all = () => db.query("select * from orders");\nawait fetch(url);'),
  src('src/routes/orders.ts', "app.get('/orders', list);\napp.post('/orders', make);"),
  src('src/routes/health.ts', "app.get('/health', ok);"),
  src('prisma/schema.prisma', 'model Order { id Int @id }'),
];

describe('which files a look begins with', () => {
  it('begins at the door, at the data and at what a person sees, and leaves out no file', () => {
    const orders = ordersOf(FILES);
    expect(orders.map((o) => o[0])).toEqual(['src/routes/orders.ts', 'src/db/orders.ts', 'src/pages/Home.tsx']);
    for (const o of orders) expect([...o].sort()).toEqual(FILES.map((f) => f.file).sort());
  });

  it('puts what matters least last in every order', () => {
    for (const o of ordersOf(FILES)) expect(o.at(-1)).toBe('src/util.ts');
  });

  it('knows an app that one look cannot read', () => {
    expect(tooLarge(FILES)).toBe(false);
    expect(tooLarge([...FILES, src('src/big.ts', 'x'.repeat(500_000))])).toBe(true);
  });
});
