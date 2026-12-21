// Kerckhoffs fixture. Local only, never deployed, never installed.
// Shaped like a Prisma client, with no database behind it.
const model = {
  async create(args: { data: Record<string, unknown> }) { return args.data; },
  async update(args: { where: Record<string, unknown>; data: Record<string, unknown> }) { return args.data; },
};
export const prisma = { profile: model, listing: model };
