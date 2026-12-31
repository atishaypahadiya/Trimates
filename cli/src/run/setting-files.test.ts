import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { placed } from '../../vmrun/guest/start.mjs';
import { filesNamed } from './setting-files.js';

const root = mkdtempSync(join(tmpdir(), 'trimates-given-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const kinds = (files: Record<string, string>, ...names: string[]) => Object.fromEntries(filesNamed(Object.entries(files), names));

describe('a setting the code opens as a file', () => {
  it('is known through the names it is handed on under, and by the kind the code reads', () => {
    expect(kinds({
      'config.ts': 'export const load = () => ({ shopServiceAccountKey: process.env.SHOP_ACCOUNT_KEY });\n',
      'sign-in.ts': 'class In { constructor(private serviceAccountKey?: string) {}\n go() { const x = JSON.parse(readFileSync(this.serviceAccountKey, "utf8")); admin.credential.cert(x); } }\n',
    }, 'SHOP_ACCOUNT_KEY')).toEqual({ SHOP_ACCOUNT_KEY: 'file:google' });
    expect(kinds({ 'tls.ts': 'const cert = fs.readFileSync(env.HTTPS_CERT_PATH);\nconst key = fs.readFileSync(env.HTTPS_KEY_PATH);\n' }, 'HTTPS_CERT_PATH', 'HTTPS_KEY_PATH')).toEqual({ HTTPS_CERT_PATH: 'file:cert', HTTPS_KEY_PATH: 'file:key' });
    expect(kinds({ 'db.ts': "import { Database } from 'sqlite3';\nif (!existsSync(config.STORE)) stop();\nmkdirSync(process.env.UPLOADS);\n" }, 'STORE', 'UPLOADS')).toEqual({ STORE: 'file:empty', UPLOADS: 'folder' });
  });

  it('is not guessed where the code does not say the kind, and a secret that is no file is none', () => {
    expect(kinds({ 'a.ts': 'const rules = JSON.parse(readFileSync(process.env.RULES_FILE));\n' }, 'RULES_FILE', 'MODEL_PATH', 'API_BASE_PATH', 'API_KEY', 'CACHE_DIR')).toEqual({ RULES_FILE: 'unknown', MODEL_PATH: 'unknown', CACHE_DIR: 'folder' });
    expect(kinds({ 'a.ts': 'const key = process.env.API_KEY;\n', 'b.ts': 'readFileSync(key);\n' }, 'API_KEY')).toEqual({});
  });

  it('gets one made in the VM, new each time and of the kind that is read', () => {
    const at = (name: string, shape: string): string => placed(name, shape, root, userInfo().username);
    const account = JSON.parse(readFileSync(at('ACCOUNT', 'file:google'), 'utf8')) as Record<string, string>;
    expect(account.type).toBe('service_account');
    expect(createPrivateKey(account.private_key!).asymmetricKeyType).toBe('rsa');
    const key = createPrivateKey(readFileSync(at('TLS_KEY', 'file:key')));
    expect(new X509Certificate(readFileSync(at('TLS_CERT', 'file:cert'))).checkPrivateKey(key)).toBe(true);
    expect(readdirSync(at('UPLOADS', 'folder'))).toEqual([]);
    expect(readFileSync(at('STORE', 'file:empty'), 'utf8')).toBe('');
    expect(existsSync(join(root, 'store'))).toBe(true);
  });
});
