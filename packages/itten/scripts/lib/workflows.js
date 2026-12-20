// Itten's GitHub workflows. GitHub reads workflows only from the top of a repository, so in the monorepo they
// live there, named itten-<name>.yml, beside Trimates' own and Erlang's.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '.github', 'workflows');
export const workflow = (name) => join(WORKFLOWS, `itten-${name}.yml`);
