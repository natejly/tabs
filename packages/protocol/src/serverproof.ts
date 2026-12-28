import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataRootId } from './dataroot.js'
import { serverAt } from './datalock.js'

// Is the program on a local port the server of this data folder? Asked before any token goes there (the desktop app, the `tabs` command). The question itself carries no token.

/** The `tabs` command's token in this data folder (cli.json; the server makes it before it listens). */
export function readCliToken(dataRoot: string): string | undefined {
  try {
    const { token } = JSON.parse(readFileSync(join(dataRoot, 'cli.json'), 'utf8')) as { token?: unknown }
    return typeof token === 'string' && token.length >= 32 ? token : undefined
  } catch { return undefined }
}

/** The answer to `/health?proof=<nonce>`: only a server of the folder that holds this token can make it. The port is part of it, so an answer passed on from another port is worth nothing. */
export const healthProof = (cliToken: string, port: string | number, nonce: string): string => createHmac('sha256', cliToken).update(`tabs-health:${port}:${nonce}`).digest('hex')

/**
 * - `ours`: it proved that it is this folder's server. Every other answer: send it nothing.
 * - `nobody`: no HTTP answer in time.
 * - `other-folder`: a server that names another data folder.
 * - `older`: it names this folder but gives no proof (a server from before the proof existed).
 * - `unproved`: it names this folder and its proof is wrong, or there is no token here to check it with.
 * - `bare`: `{ ok: true }` and nothing else, as the oldest servers and many other programs say.
 * - `stranger`: anything else.
 */
export type Answerer = 'ours' | 'nobody' | 'other-folder' | 'older' | 'unproved' | 'bare' | 'stranger'

export async function whoAnswers(url: string, dataRoot: string, o: { timeoutMs?: number; fetcher?: typeof fetch } = {}): Promise<Answerer> {
  const nonce = randomBytes(16).toString('hex')
  let ok: boolean, text: string
  try {
    const r = await (o.fetcher ?? fetch)(`${url}/health?proof=${nonce}`, { redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? 1500) })
    ok = r.ok
    text = await r.text()
  } catch { return 'nobody' }
  const said = ((): { ok?: unknown; dataRootId?: unknown; proof?: unknown } | null => { try { return JSON.parse(text) } catch { return null } })()
  if (!ok || said?.ok !== true) return 'stranger'
  if (typeof said.dataRootId !== 'string') return 'bare'
  if (said.dataRootId !== dataRootId(dataRoot) && said.dataRootId !== serverAt(dataRoot)?.id) return 'other-folder' // the server of this very folder may name it by another path (a symlink); it wrote down how
  if (said.proof === undefined) return 'older'
  const token = readCliToken(dataRoot)
  if (!token || typeof said.proof !== 'string' || !/^[0-9a-f]{64}$/.test(said.proof)) return 'unproved'
  return timingSafeEqual(Buffer.from(said.proof, 'hex'), Buffer.from(healthProof(token, new URL(url).port || '80', nonce), 'hex')) ? 'ours' : 'unproved'
}
