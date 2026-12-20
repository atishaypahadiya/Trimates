// Variables that point git at a repository other than the folder it runs in. Inherited from whatever started
// Trimates, a git hook or a shell that set one, they would have every git it runs, and every agent and
// inspector, work on that repository while the checks and the screen name the project.
export const GIT_LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'] as const;

export function withoutGitLocation<T extends NodeJS.ProcessEnv>(env: T): T {
  const out = { ...env };
  for (const name of GIT_LOCATION) delete out[name];
  return out;
}
