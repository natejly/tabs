/** Version and commit this server was built from. `scripts/stage-server.mjs` replaces the two process.env reads below with literals when it bundles the server, so a packaged server cannot be talked into another value; from source they read the environment and fall back to 'dev' / 'unknown'. */
export function buildInfo(env: { version?: string; commit?: string } = { version: process.env.TABS_BUILD_VERSION, commit: process.env.TABS_BUILD_COMMIT }): { version: string; commit: string } {
  return { version: env.version || 'dev', commit: env.commit || 'unknown' }
}
