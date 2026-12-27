/**
 * Env vars were BOATHOUSE_* before the app was renamed. Shell profiles, .env files and installed service files may still set those,
 * so each entry point imports this first. The old name is removed once read: everything that scrubs or forwards env then has one name to check.
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const k of Object.keys(env)) {
    if (!k.startsWith('BOATHOUSE_')) continue
    const now = `TABS_${k.slice('BOATHOUSE_'.length)}`
    if (!env[now]) env[now] = env[k]
    delete env[k]
  }
}
adoptLegacyEnv()
