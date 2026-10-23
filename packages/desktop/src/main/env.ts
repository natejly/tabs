/** Drops anything that looks like a secret; used for the daemon's spawn env (the server keeps its full env). */
const SECRET = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH)/i

export function scrubEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || SECRET.test(k) || k === 'BOATHOUSE_UC_CREDENTIAL') continue
    out[k] = v
  }
  return out
}
