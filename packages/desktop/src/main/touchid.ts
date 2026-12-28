import { createHmac, randomBytes } from 'node:crypto'

/** A small interface so a later capability-slots refactor can make this a slot provider. */
export interface TouchIdProvider {
  available(): boolean
  /** Resolves when the owner proved presence; rejects when cancelled. */
  prompt(reason: string): Promise<void>
}

/** macOS Touch ID through Electron's systemPreferences. */
export const macTouchId = (sp: { canPromptTouchID(): boolean; promptTouchID(reason: string): Promise<void> }): TouchIdProvider => ({
  available: () => sp.canPromptTouchID(),
  prompt: (reason) => sp.promptTouchID(reason),
})

/** Everywhere else: an explicit confirm dialog. */
export const confirmTouchId = (confirm: (reason: string) => Promise<boolean>): TouchIdProvider => ({
  available: () => true,
  prompt: async (reason) => { if (!(await confirm(reason))) throw new Error('Cancelled') },
})

export const UNAVAILABLE = 'Touch ID needed. Open Tabs on your Mac'

export interface TouchIdDeps {
  provider: TouchIdProvider
  /** The server is on this machine (a remote server cannot enroll or approve). */
  local(): boolean | Promise<boolean>
  key: { get(): string | undefined | Promise<string | undefined>; set(k: string): void | Promise<void> }
  post(path: string, body: object): Promise<{ ok: boolean; status: number; json: unknown }>
}

const errOf = (r: { json: unknown }, d: string) => String((r.json as { error?: string } | null)?.error ?? d)

export function createTouchId(d: TouchIdDeps) {
  const available = async (): Promise<boolean> => (await d.local()) && d.provider.available()
  let enrolled = false
  const proof = (nonce: string, key: string) => createHmac('sha256', Buffer.from(key, 'base64')).update(nonce).digest('hex')
  async function ready(reason: string): Promise<string> {
    if (!(await available())) throw new Error(UNAVAILABLE)
    let key = await d.key.get()
    if (!key) { key = randomBytes(32).toString('base64'); await d.key.set(key) }
    if (!enrolled) {
      const r = await d.post('/api/vault/touchid/enroll', { key })
      if (!r.ok) throw new Error(errOf(r, 'Could not set up Touch ID'))
      enrolled = true
    }
    await d.provider.prompt(reason)
    return key
  }
  return {
    available,
    /** Prompt, then resolve the approval with the proof. */
    async approve(approvalId: string, nonce: string, reason: string, actionHash: string): Promise<void> {
      const key = await ready(reason)
      const r = await d.post(`/api/approvals/${encodeURIComponent(approvalId)}/resolve`, { resolution: 'allow-once', actionHash, proof: proof(nonce, key) })
      if (!r.ok) throw new Error(errOf(r, 'Not approved'))
    },
    /** Prompt, then return a one-shot {nonce, proof} (to loosen a secret) without fetching the value. */
    async authorize(secretId: string, reason: string): Promise<{ nonce: string; proof: string }> {
      const key = await ready(reason)
      const c = await d.post(`/api/vault/${encodeURIComponent(secretId)}/reveal-challenge`, {})
      if (!c.ok) throw new Error(errOf(c, 'Could not start'))
      const nonce = (c.json as { nonce: string }).nonce
      return { nonce, proof: proof(nonce, key) }
    },
    /** Prompt, then fetch the value for a 10 s reveal. */
    async reveal(secretId: string, reason: string): Promise<string> {
      const r = await d.post(`/api/vault/${encodeURIComponent(secretId)}/reveal`, await this.authorize(secretId, reason))
      if (!r.ok) throw new Error(errOf(r, 'Not allowed'))
      return (r.json as { value: string }).value
    },
  }
}
