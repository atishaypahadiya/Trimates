// GET /api/health: reads nothing.
export async function GET() {
  return Response.json({ ok: true });
}
