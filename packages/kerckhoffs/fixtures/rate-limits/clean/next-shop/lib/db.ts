// Kerckhoffs fixture. Local only, never deployed, never installed.
// A query function shaped like node-postgres, with no database behind it.
type Result = { rows: Record<string, unknown>[]; rowCount: number };
export const db = {
  async query(text: string, params: unknown[] = []): Promise<Result> {
    void text; void params;
    return { rows: [], rowCount: 0 };
  },
};
