// Variables that point git at a repository other than the folder it runs in. Inherited from whatever started
// Trimates, a git hook or a shell that set one, they would have every git it runs, and every agent and
// inspector, work on that repository while the checks and the screen name the project.
export const GIT_LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'] as const;

// Variables that outrank the settings Trimates runs git with, or swap the programs and history git uses.
// git reads GIT_CONFIG_PARAMETERS, which git -c sets for every hook and alias it starts, after the
// GIT_CONFIG_COUNT entries Trimates adds; GIT_EXEC_PATH is where git finds the git it starts itself.
export const GIT_OVERRIDING = ['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG', 'GIT_EXEC_PATH', 'GIT_REPLACE_REF_BASE', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE', 'GIT_NAMESPACE', 'GIT_QUARANTINE_PATH', 'GIT_EXTERNAL_DIFF'] as const;

export function withoutGitLocation<T extends NodeJS.ProcessEnv>(env: T): T {
  const out = { ...env };
  for (const name of GIT_LOCATION) delete out[name];
  return out;
}

export function withoutInheritedGit<T extends NodeJS.ProcessEnv>(env: T): T {
  const out = withoutGitLocation(env);
  for (const name of GIT_OVERRIDING) delete out[name];
  // The count goes with its entries: left alone it would name entries git cannot find, and stop every git.
  // GIT_TRACE and its kin name a file git writes each command line and path to.
  for (const name of Object.keys(out)) if (/^GIT_CONFIG_(COUNT|(KEY|VALUE)_\d+)$|^GIT_TRACE/.test(name)) delete out[name];
  return out;
}
