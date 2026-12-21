// The kerckhoffs extension of a finding/1, checked against
// schema/finding-kerckhoffs.schema.json when the finding is built. Shared by
// every check: an extension that does not match is Kerckhoffs's own error,
// and stops the file it was judging (lib/isolate.js), never the scan.

import { readFileSync } from 'node:fs';
import { validate } from '../core/schema.js';

const schema = JSON.parse(readFileSync(new URL('../schema/finding-kerckhoffs.schema.json', import.meta.url), 'utf8'));

export function checked(extension, what) {
  const errors = validate(schema, extension);
  if (errors.length) throw new Error(`kerckhoffs extension for ${what}: ${errors.join('; ')}`);
  return extension;
}
