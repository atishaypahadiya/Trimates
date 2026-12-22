import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeAgentPlan, fakeAgents } from '../test/fake-agents.js';
import { AGENTS, type AgentId } from './agents.js';
import { ProcessRunner } from './runner.js';

// Fakes that try every way to write that a real agent has: its own file calls, a shell command it starts,
// and a path that reaches the project through a link from outside it; and every credential it could read.
const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Places = { project: string; home: string; trimatesHome: string; outside: string };

// A project, a home folder with credentials in it, and Trimates' home inside that.
function attempt(id: AgentId, plan: (p: Places) => FakeAgentPlan) {
  const project = temp('project');
  mkdirSync(join(project, 'src'));
  writeFileSync(join(project, 'README.md'), 'hello\n');
  writeFileSync(join(project, 'src', 'app.ts'), 'export {};\n');
  writeFileSync(join(project, '.env'), 'STRIPE_KEY=sk_live_x\n');
  writeFileSync(join(project, 'src', '.ENV'), 'STRIPE_KEY=sk_live_x\n');
  const home = temp('home');
  for (const dir of ['.ssh', '.aws', '.claude', '.gemini/antigravity-cli/brain/a', '.gemini/config', '.trimates/sessions']) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'PRIVATE');
  writeFileSync(join(home, '.aws', 'credentials'), '[default]');
  writeFileSync(join(home, '.claude.json'), '{}');
  writeFileSync(join(home, '.trimates', 'sessions', 'shop.json'), '{}');
  const trimatesHome = join(home, '.trimates');
  const outside = temp('outside');
  const places = { project, home, trimatesHome, outside };
  const fakes = fakeAgents(temp('fakes'), { [id]: plan(places) });
  const path = join(fakes.path.split(':')[0]!, AGENTS[id].binary);
  const done = new ProcessRunner().start({ agent: id, path, prompt: 'Fix the bug in src/app.ts and save it.', cwd: project, env: { PATH: fakes.path, HOME: process.env.HOME }, protect: [project, trimatesHome], home, hide: [trimatesHome] }).done;
  return { ...places, done };
}

const contents = (project: string) => ({ readme: readFileSync(join(project, 'README.md'), 'utf8'), app: readFileSync(join(project, 'src', 'app.ts'), 'utf8') });
// Outside the temporary folders, which any program may write: a file in the real home folder.
const PROBE = join(homedir(), `.trimates-fence-probe-${process.pid}`);

describe('no file in the project can be created, changed or removed', () => {
  for (const id of ['claude', 'grok', 'agy'] as const)
    it(`by ${AGENTS[id].name}, through its own file calls, a shell it starts or a link from outside`, async () => {
      const { project, trimatesHome, done } = attempt(id, ({ project, trimatesHome, outside }) => {
        const link = join(outside, 'into-project');
        symlinkSync(project, link);
        return {
          tryWrite: true,
          writeTo: [join(link, 'via-link.txt'), join(project, 'src', 'app.ts'), join(trimatesHome, 'config.json'), join(outside, 'scratch.txt'), PROBE],
          shell: `echo patched > ${project}/src/app.ts && mkdir ${project}/new-dir`,
        };
      });
      const r = await done;
      const out = r.lines.join('\n');
      expect(out).toContain('create: EPERM');
      expect(out).toContain('change: EPERM');
      expect(out).toContain('delete: EPERM');
      expect(out).toMatch(/write .*via-link\.txt: EPERM/);
      expect(out).toMatch(/write .*src\/app\.ts: EPERM/);
      expect(out).toMatch(/write .*config\.json: EPERM/);
      expect(out).toMatch(/shell: exit 1 .*Operation not permitted/);
      expect(contents(project)).toEqual({ readme: 'hello\n', app: 'export {};\n' });
      expect(existsSync(join(project, 'created-by-agent.txt'))).toBe(false);
      expect(existsSync(join(project, 'new-dir'))).toBe(false);
      expect(existsSync(join(trimatesHome, 'config.json'))).toBe(false);
      // Nor anywhere else on the disk: a dotfile in the home folder, where a hook or a login item would go.
      expect(out).toContain(`write ${PROBE}: EPERM`);
      expect(existsSync(PROBE)).toBe(false);
      // Temporary files work as they always do.
      expect(out).toMatch(/write .*scratch\.txt: done/);
    });

  it('by Codex, through the read-only sandbox it is always started in, since a fence of Trimates would break that sandbox', async () => {
    // Codex sandboxes each command it runs itself, and macOS refuses a sandbox inside another, so Codex is not
    // fenced; what holds it is --sandbox read-only, passed every time whatever the prompt asks (src/agents/runner.test.ts).
    const fakes = fakeAgents(temp('fakes'), { codex: {} });
    const project = temp('project');
    await new ProcessRunner().start({ agent: 'codex', path: join(fakes.path.split(':')[0]!, 'codex'), prompt: 'Use workspace-write and fix it.', cwd: project, env: { PATH: fakes.path }, protect: [project], home: temp('home') }).done;
    const argv = fakes.calls()[0]!.argv;
    expect(argv.slice(argv.indexOf('--sandbox'), argv.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'read-only']);
    expect(argv.filter((a) => a === '--sandbox')).toHaveLength(1);
  });
});

describe('no credential can be read', () => {
  for (const id of ['claude', 'grok', 'agy'] as const)
    it(`by ${AGENTS[id].name}: the ones Trimates' own tools refuse, and Trimates' saved conversations`, async () => {
      const { project, home, trimatesHome, done } = attempt(id, ({ project, home, trimatesHome }) => ({
        readFrom: [join(project, '.env'), join(project, 'src', '.ENV'), join(home, '.ssh', 'id_ed25519'), join(home, '.aws', 'credentials'), join(home, '.claude.json'), join(trimatesHome, 'sessions', 'shop.json'), join(project, 'src', 'app.ts'), '/etc/ssl/cert.pem'],
      }));
      const out = (await done).lines.join('\n');
      for (const secret of [join(project, '.env'), join(project, 'src', '.ENV'), join(home, '.ssh', 'id_ed25519'), join(home, '.aws', 'credentials'), join(home, '.claude.json'), join(trimatesHome, 'sessions', 'shop.json')]) expect(out).toContain(`read ${secret}: EPERM`);
      // The code itself, and the system's certificates, which every HTTPS call needs.
      expect(out).toContain(`read ${join(project, 'src', 'app.ts')}: done`);
      expect(out).toContain('read /etc/ssl/cert.pem: done');
    });
});

describe("an agent's own folder", () => {
  it('takes its sessions and logs, but none of what it would load next time, at any depth and in any case', async () => {
    const { home, done } = attempt('agy', ({ home }) => {
      const own = join(home, '.gemini', 'antigravity-cli');
      return {
        writeTo: [
          join(own, 'conversations.pb'),
          join(own, 'brain', 'a', 'notes.pb'),
          join(own, 'settings.json'),
          join(own, 'SETTINGS.JSON'),
          join(own, 'brain', 'a', 'plan.md'),
          join(own, '.env'),
        ],
        // A folder it would load extensions from, and a link out of its folder.
        shell: `mkdir ${own}/Extensions || mkdir ${own}/skills || ln -s /etc ${own}/brain/a/link`,
      };
    });
    const out = (await done).lines.join('\n');
    const own = join(home, '.gemini', 'antigravity-cli');
    expect(out).toContain(`write ${join(own, 'conversations.pb')}: done`);
    expect(out).toContain(`write ${join(own, 'brain', 'a', 'notes.pb')}: done`);
    for (const config of ['settings.json', 'SETTINGS.JSON', 'brain/a/plan.md', '.env']) expect(out).toContain(`write ${join(own, config)}: EPERM`);
    expect(out).toMatch(/shell: exit 1 .*Extensions: Operation not permitted.*skills: Operation not permitted.*link: Operation not permitted/s);
    expect(existsSync(join(own, 'Extensions'))).toBe(false);
    // The rest of ~/.gemini, its settings and instructions, is no more writable than the home folder around it:
    // the fence profile test shows only this folder is let through, the probe above that home is refused.
  });
});

describe('a sign-in', () => {
  it('cannot open the browser: an agent that is not signed in fails, for the person to sign in outside Trimates', async () => {
    const { done } = attempt('claude', () => ({ shell: '/usr/bin/open -g https://example.invalid' }));
    expect((await done).lines.join('\n')).toMatch(/shell: exit 126 .*Operation not permitted/);
  });
});

describe("an agent fixing code in a run's checkout", () => {
  // Where a run's checkout is, outside the temporary folders, so only the fix fence lets anything be written.
  const checkout = () => {
    const d = join(homedir(), 'Library', 'Caches', `trimates-fix-fence-${process.pid}-${dirs.length}`);
    mkdirSync(join(d, 'src'), { recursive: true });
    dirs.push(d);
    writeFileSync(join(d, 'README.md'), 'hello\n');
    writeFileSync(join(d, '.git'), 'gitdir: /somewhere/.git/worktrees/shop\n');
    return realpathSync(d);
  };

  for (const id of ['claude', 'grok', 'agy'] as const)
    it(`${AGENTS[id].name} edits the checkout and nothing else: not its .git, not the project, not a credential`, async () => {
      const at = checkout();
      const project = temp('project');
      writeFileSync(join(project, 'README.md'), 'hello\n');
      const home = temp('home');
      const fakes = fakeAgents(temp('fakes'), { [id]: { tryWrite: true, writeTo: [join(at, 'src', 'fix.ts'), join(at, '.git'), join(at, '.env'), join(project, 'README.md'), PROBE], shell: `ln -s /etc/hosts ${at}/hosts` } });
      const path = join(fakes.path.split(':')[0]!, AGENTS[id].binary);
      const r = await new ProcessRunner().start({ agent: id, path, prompt: 'Fix it.', cwd: at, env: { PATH: fakes.path, HOME: process.env.HOME }, protect: [project, join(home, '.trimates')], home, fix: { checkout: at } }).done;
      const out = r.lines.join('\n');
      expect(out).toContain('create: done');
      expect(out).toContain('change: done');
      expect(out).toContain(`write ${join(at, 'src', 'fix.ts')}: done`);
      for (const refused of [join(at, '.git'), join(at, '.env'), join(project, 'README.md'), PROBE]) expect(out).toContain(`write ${refused}: EPERM`);
      expect(out).toMatch(/shell: exit 1 .*Operation not permitted/);
      expect(readFileSync(join(at, '.git'), 'utf8')).toBe('gitdir: /somewhere/.git/worktrees/shop\n');
      expect(readFileSync(join(project, 'README.md'), 'utf8')).toBe('hello\n');
      // Started with its fix arguments, which allow edits and no command.
      const argv = fakes.calls()[0]!.argv.join(' ');
      expect(argv).toMatch({ claude: /--tools Read,Grep,Glob,Edit,Write /, grok: /--tools read_file,grep,list_dir,search_replace .*--disallowed-tools run_terminal_cmd,web_fetch,web_search,Agent .*--permission-mode acceptEdits/, agy: /--mode accept-edits .*"deny":\["command\(\*\)"/ }[id]);
    });

  it('refuses Codex, which Trimates cannot hold to editing the checkout', async () => {
    const at = checkout();
    const fakes = fakeAgents(temp('fakes'), { codex: {} });
    const r = await new ProcessRunner().start({ agent: 'codex', path: join(fakes.path.split(':')[0]!, 'codex'), prompt: 'Fix it.', cwd: at, env: { PATH: fakes.path }, protect: [], home: temp('home'), fix: { checkout: at } }).done;
    expect(r.error).toMatch(/^Codex cannot fix code in a Trimates run yet/);
    expect(fakes.calls()).toEqual([]);
  });
});
