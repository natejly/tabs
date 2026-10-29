import { SECRET_ENV_NAME as SECRET } from '@boathouse/protocol'

/** Copy of `env` without secret-looking variables (and BOATHOUSE_UC_CREDENTIAL). Used for every spawned shell. */
export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (!SECRET.test(k)) out[k] = v
  return out
}

/** Strip the daemon's own env in place at startup. Capture anything you need (the credential) first. */
export function scrubProcessEnv(): void {
  for (const k of Object.keys(process.env)) if (SECRET.test(k)) delete process.env[k]
}
