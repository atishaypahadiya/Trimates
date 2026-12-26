import { describe, expect, it } from 'vitest';
import { unreadCode, unreadSaid } from './unread-code.js';

describe('the code Kerckhoffs has no reader for', () => {
  it('counts it by language, most files first, and says when it is most of the project', () => {
    const u = unreadCode(['app/a.py', 'app/b.py', 'tool.go', 'web/x.js', 'README.md', 'data.json'], '')!;
    expect(unreadSaid(u)).toEqual(['2 Python files', '1 Go file']);
    expect(u.mostly).toBe(true);
    expect(unreadCode(['a.ts', 'b.tsx', 'index.html', 'tool.py'], '')).toEqual({ languages: [{ name: 'Python', files: 1 }], mostly: false });
  });
  it("says nothing of code it reads, of other people's code kept in the project, or of what is outside the folder", () => {
    expect(unreadCode(['a.ts', 'vendor/x.go', 'node_modules/y/z.py', 'test/fixtures/q.rb'], '')).toBeUndefined();
    expect(unreadCode(['api/a.py', 'web/a.ts'], 'web')).toBeUndefined();
  });
});
