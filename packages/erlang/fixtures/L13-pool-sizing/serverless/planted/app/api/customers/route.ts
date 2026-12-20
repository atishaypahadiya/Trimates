import { prisma } from '@/lib/prisma';

export async function GET() {
  return Response.json(await prisma.customer.findMany({ take: 50, orderBy: { id: 'desc' } }));
}
