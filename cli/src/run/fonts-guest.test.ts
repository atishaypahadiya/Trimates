import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { fontsAsked } from '../../vmrun/guest/fonts.mjs';

const GUEST = join(import.meta.dirname, '..', '..', 'vmrun', 'guest');
const root = mkdtempSync(join(tmpdir(), 'trimates-fonts-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const GEIST = 'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@100..900&display=swap';
const SANS = 'https://fonts.googleapis.com/css2?family=DM+Sans:ital,wght@0,400;0,700;1,400;1,700&display=optional';
const turbopack = `There was an issue establishing a connection while requesting ${GEIST}\n\x1b[31mrequesting ${SANS}\x1b[0m\nrequesting ${GEIST}\nFailed to fetch Geist Mono from Google Fonts.\n`;
const webpack = '`next/font` error:\nFailed to fetch `Geist` from Google Fonts.\n';

describe('answers for a build that stopped at Google Fonts', () => {
  it('are for the addresses the build named, each once, and only when it stopped at a font', () => {
    expect(fontsAsked(turbopack)).toEqual([GEIST, SANS]);
    expect(fontsAsked(webpack)).toEqual([]);
    expect(fontsAsked(`warning: ${GEIST}\nerror TS2307`)).toBeUndefined();
  });

  it('list those for Turbopack, which reads the file as JSON, and answer any other for webpack, with no font file to fetch', () => {
    writeFileSync(join(root, 'log'), turbopack);
    expect(spawnSync(process.execPath, [join(GUEST, 'fonts.mjs'), join(root, 'log'), join(root, 'answers')]).status).toBe(0);
    const answers = createRequire(import.meta.url)(join(root, 'answers', 'answers.js')) as Record<string, string>;
    const listed = JSON.parse(JSON.stringify(answers)) as Record<string, string>;
    expect(Object.keys(listed)).toEqual([GEIST, SANS]);
    expect(listed[GEIST]).toContain("font-family: 'Geist Mono';");
    expect(answers['https://fonts.googleapis.com/css2?family=Inter:wght@500&display=swap']).toContain("font-family: 'Inter';");
    expect(answers.__esModule).toBeUndefined();
    expect(listed[SANS]).not.toContain('url(');
  });

  // The guest's own function, with a stand-in for the app's user.
  const building = (build: string) => {
    const out = mkdtempSync(join(root, 'out-'));
    const fn = readFileSync(join(GUEST, 'guest.sh'), 'utf8').match(/^building\(\) \{\n(?:.*\n)*?\}$/m)![0].replaceAll('/usr/local/bin/node', process.execPath).replaceAll('/opt/vmrun/fonts.mjs', join(GUEST, 'fonts.mjs')).replaceAll('/opt/vmrun', out);
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nOUT=${out}\nFONTS=${out}/fonts\nas_app() { env "$@"; }\n${fn}\ncode=0; building bash -c "$1" || code=$?; exit $code`, '_', build], { encoding: 'utf8' });
    return { status: r.status, said: r.stdout, answered: existsSync(join(out, '.fonts')), log: existsSync(join(out, 'build.log')) };
  };
  const FAILS = 'echo "Failed to fetch Geist from Google Fonts."; exit 1';

  it('are given to one more build, to it alone, and are said only when that build passed', () => {
    expect(building(`[[ -f \${NEXT_FONT_GOOGLE_MOCKED_RESPONSES:-} ]] || { ${FAILS}; }; echo built`)).toEqual({ status: 0, said: 'Failed to fetch Geist from Google Fonts.\nguest: built again with answers for its fonts\nbuilt\n', answered: true, log: false });
    expect(building(FAILS)).toMatchObject({ status: 1, answered: false });
  });

  it('are given to no build that passes, fails for another reason or runs out of time', () => {
    expect(building('echo "${NEXT_FONT_GOOGLE_MOCKED_RESPONSES:-none}"')).toEqual({ status: 0, said: 'none\n', answered: false, log: false });
    expect(building('echo no; exit 3')).toEqual({ status: 3, said: 'no\n', answered: false, log: false });
    expect(building('echo "Failed to fetch Geist from Google Fonts."; exit 124')).toMatchObject({ status: 124, answered: false });
  });

  it('are in the VM before any build, which goes through the function that gives them', () => {
    expect(readFileSync(join(GUEST, '..', 'host', 'launch.sh'), 'utf8')).toMatch(/^guest install -m 0644 \/opt\/vmrun\/in\/fonts\.mjs \/opt\/vmrun\/fonts\.mjs$/m);
    const guest = readFileSync(join(GUEST, 'guest.sh'), 'utf8');
    expect(guest).not.toMatch(/\bas_app [^\n]*(?:recipe \.build|recipe \.addresses\.build|&& \$run|\.steps\[)/);
  });
});
