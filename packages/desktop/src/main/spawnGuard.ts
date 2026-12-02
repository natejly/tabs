import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

/** realpath of the nearest existing ancestor plus the rest (a data folder that is not created yet still resolves /var -> /private/var). */
const real = (p: string): string => {
  const abs = resolve(p)
  try { return realpathSync(abs) } catch { const up = dirname(abs); return up === abs ? abs : join(real(up), basename(abs)) }
}

/** E2E never spawns a server (Playwright already started one). The smoke test of a packaged build is the one exception: it sets BOATHOUSE_E2E_SPAWN_SERVER=1 so the app starts its OWN packaged server,
 * and only when the data folder is inside the OS temp dir, so a stray flag can never point a spawned server at real data. E2E mode itself still gates the protocol handler, wake word, mic and dictation. */
export function sealedSpawn(env: Record<string, string | undefined>, dataRoot: string, tmp: string = tmpdir()): boolean {
  if (env.BOATHOUSE_E2E !== '1' || env.BOATHOUSE_E2E_SPAWN_SERVER !== '1' || !env.BOATHOUSE_DATA_ROOT) return false
  const rel = relative(real(tmp), real(dataRoot))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}
