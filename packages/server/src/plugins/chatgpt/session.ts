import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CHATGPT_USAGE_URL, ChatGPTError, createChatGPT, type ChatGPTClient, type CredentialEncryption, type SessionState } from '@siwc/local'
import type { ModelInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { describeModel, isChatModel } from '../../providers/models.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { forgetModels, setPlanModels } from '../../providers/keys.js'
import { codexChat } from '../codex-cli/chat.js'
import { codexStatus } from '../codex-cli/status.js'
import type { PlanSource } from './pay.js'

export { CHATGPT_USAGE_URL }
export const USAGE_NOTE = "Remaining usage isn't available."

/** Tests replace this. Production opens the system browser, and only for the ChatGPT sign-in host. */
export const browser = { open: undefined as ((url: string) => Promise<void>) | undefined }

const clients = new Map<string, ChatGPTClient>()
const listed = new Map<string, { at: number; models: ModelInfo[]; error?: boolean }>()

function encryption(dataRoot: string): CredentialEncryption {
  return {
    id: 'secrets-key-v1',
    isAvailable: () => true,
    encrypt(plaintext) { return new Uint8Array(Buffer.from(seal(dataRoot, plaintext), 'utf8')) },
    decrypt(ciphertext) { return open(dataRoot, Buffer.from(ciphertext).toString('utf8')) },
  }
}

/** Can this machine show a browser at all? A Linux server with no display would hand `xdg-open` to a terminal browser or fail. */
export const hasDisplay = (platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean =>
  platform !== 'linux' || !!(env.DISPLAY || env.WAYLAND_DISPLAY)

async function openSystem(url: string): Promise<void> {
  const u = new URL(url)
  if (u.origin !== 'https://auth.openai.com') throw new Error('Unexpected sign-in destination.')
  if (browser.open) return browser.open(u.toString())
  if (!hasDisplay()) throw new Error('The browser could not be opened.')
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', u.toString()] : [u.toString()]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: false })
    child.once('error', () => reject(new Error('The browser could not be opened.')))
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('The browser could not be opened.'))))
  })
}

/**
 * A sign-in started through `beginSignIn`. When no browser opens here (a headless server), the authorization URL is kept on it
 * and the sign-in keeps waiting: the owner opens the URL on another computer and pastes back the address it ends on.
 */
interface Flight { promise: Promise<SessionState>; ready: Promise<void>; resolveReady(): void; url?: string; redirectUri?: string }
const flights = new Map<string, Flight>()

/** Opens the system browser. With a `beginSignIn` flight running, a failure is a hand-back instead of an error; a bare `signIn` still rejects. */
async function openOrHandBack(root: string, url: string): Promise<void> {
  try { return await openSystem(url) } catch (e) {
    const f = flights.get(root)
    if (!f) throw e
    f.url = url
    f.redirectUri = new URL(url).searchParams.get('redirect_uri') ?? undefined
    f.resolveReady()
  }
}

export function clientFor(ctx: Ctx): ChatGPTClient {
  const dir = path.join(ctx.cfg.dataRoot, 'chatgpt')
  let c = clients.get(dir)
  if (!c) {
    c = createChatGPT({
      appName: 'Tabs',
      appId: 'boathouse',
      redirectPort: 0,
      storageDir: dir,
      credentialEncryption: encryption(ctx.cfg.dataRoot),
      openBrowser: (url) => openOrHandBack(ctx.cfg.dataRoot, url),
    })
    clients.set(dir, c)
  }
  return c
}

export function forgetPlan(ctx: Ctx): void { listed.delete(ctx.cfg.dataRoot); forgetModels(ctx, 'openai') } // sign-in or sign-out: a chat's pick of a plan model must follow at once

function flagPath(ctx: Ctx): string { return path.join(ctx.cfg.dataRoot, 'chatgpt', 'status.json') }

type PlanSession = SessionState & { viaCodex?: boolean }
const optOut = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'chatgpt', 'codex-off')

async function localModels(ctx: Ctx) {
  if (ctx.plugins.isOff('codex-cli') || fs.existsSync(optOut(ctx))) return []
  const st = await codexStatus(ctx).catch(() => null)
  if (st?.state !== 'ready' || !st.enabled || st.auth !== 'chatgpt' || fs.existsSync(optOut(ctx))) return []
  return st.models.filter((m) => isChatModel(m.id)).sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault)).map((m) => infoOf(m.id, m.label))
}

function writeFlag(ctx: Ctx, s: PlanSession): void {
  const dir = path.dirname(flagPath(ctx))
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(flagPath(ctx), JSON.stringify({ status: s.status, sharing: s.sharing, viaCodex: s.viaCodex, email: s.identity?.email, name: s.identity?.name }), { mode: 0o600 })
}

export async function publicStatus(ctx: Ctx): Promise<{ status: SessionState['status']; sharing: boolean; viaCodex?: boolean; email?: string; name?: string; usage: null; usageNote: string; manageUrl: string; planFallback: boolean }> {
  const s = await refreshFlag(ctx)
  return {
    status: s.status, sharing: s.sharing, ...(s.viaCodex ? { viaCodex: true } : {}),
    ...(s.identity?.email ? { email: s.identity.email } : {}),
    ...(s.identity?.name ? { name: s.identity.name } : {}),
    usage: null, usageNote: USAGE_NOTE, manageUrl: CHATGPT_USAGE_URL,
    planFallback: ctx.settings.get().planFallback !== false,
  }
}

export function readFlag(ctx: Ctx): { status: SessionState['status']; sharing: boolean; viaCodex?: boolean; email?: string; name?: string } {
  try { return JSON.parse(fs.readFileSync(flagPath(ctx), 'utf8')) } catch { return { status: 'disconnected', sharing: false } }
}

async function refreshFlag(ctx: Ctx): Promise<PlanSession> {
  let s: PlanSession = await clientFor(ctx).getSession()
  if (s.status === 'disconnected' && (await localModels(ctx)).length) s = { status: 'connected', sharing: true, viaCodex: true }
  writeFlag(ctx, s)
  return s
}

const infoOf = (slug: string, displayName: string): ModelInfo => {
  const known = describeModel('openai', slug)
  return known ? { ...known, pays: 'plan' } : { id: `openai:${slug}`, label: displayName, pays: 'plan' }
}

/** Models the plan can serve. Empty when signed out. Cached 10 minutes; failures 30 seconds. */
export async function planModels(ctx: Ctx): Promise<ModelInfo[]> {
  const session = await refreshFlag(ctx)
  if (session.viaCodex) return localModels(ctx)
  const hit = listed.get(ctx.cfg.dataRoot)
  if (hit && Date.now() - hit.at < (hit.error ? 30_000 : 600_000)) return hit.models
  if (session.status !== 'connected' || !session.sharing) {
    listed.set(ctx.cfg.dataRoot, { at: Date.now(), models: [] })
    return []
  }
  try {
    const models = (await clientFor(ctx).listModels()).filter((m) => isChatModel(m.slug)).map((m) => infoOf(m.slug, m.displayName))
    listed.set(ctx.cfg.dataRoot, { at: Date.now(), models })
    return models
  } catch {
    // Stale-if-error: a failed check (network not up after wake) keeps the last good list.
    const models = hit?.models ?? []
    listed.set(ctx.cfg.dataRoot, { at: Date.now(), models, error: true })
    return models
  }
}

export async function signIn(ctx: Ctx): Promise<SessionState> {
  const s = await clientFor(ctx).signIn()
  writeFlag(ctx, s)
  forgetPlan(ctx)
  return s
}

export type SignInStart = { session: SessionState } | { url: string }

/**
 * Start a sign-in. Resolves with the session when it finishes here, or with the URL to open elsewhere when this machine has no browser
 * (the sign-in then keeps waiting in the background, up to the library's 10 minutes; finish it with `finishSignIn`). One sign-in at a time.
 */
export async function beginSignIn(ctx: Ctx): Promise<SignInStart> {
  const root = ctx.cfg.dataRoot
  const reconnect = fs.existsSync(optOut(ctx))
  if (reconnect) fs.rmSync(optOut(ctx), { force: true })
  const session = await refreshFlag(ctx)
  if (session.viaCodex) { forgetPlan(ctx); return { session } }
  if (reconnect) fs.writeFileSync(optOut(ctx), '', { mode: 0o600 })
  let f = flights.get(root)
  if (!f) {
    let resolveReady!: () => void
    const ready = new Promise<void>((r) => { resolveReady = r })
    const nf: Flight = { promise: undefined as never, ready, resolveReady }
    nf.promise = signIn(ctx).finally(() => { if (flights.get(root) === nf) flights.delete(root); resolveReady() })
    nf.promise.catch(() => {}) // the caller that is waiting reports it; a hand-back leaves it to `finishSignIn`
    flights.set(root, nf)
    f = nf
  }
  const settled = f.promise.then((session) => ({ session }))
  const first = await Promise.race([settled, f.ready.then(() => undefined)])
  if (first) return first
  return f.url ? { url: f.url } : { session: await f.promise }
}

/**
 * Finish a hand-back sign-in with the address the other computer's browser ended on (`http://127.0.0.1:<port>/auth/callback?code=…`; the page
 * itself fails to load there, and the address bar is what the owner copies). Only its query is used: it is replayed to this sign-in's own
 * loopback listener, which checks the one-time state exactly as for a real redirect. The pasted host and port are never contacted.
 */
export async function finishSignIn(ctx: Ctx, pasted: string): Promise<SessionState> {
  const f = flights.get(ctx.cfg.dataRoot)
  if (!f?.url || !f.redirectUri) throw new Error('No sign-in is waiting for an address. Start the sign-in again.')
  let u: URL
  try { u = new URL(pasted.trim()) } catch { throw new Error('Paste the whole address from the browser bar, starting with http://127.0.0.1.') }
  if (u.pathname !== '/auth/callback' || (!u.searchParams.has('code') && !u.searchParams.has('error'))) throw new Error('That is not the address the sign-in ended on. It should look like http://127.0.0.1:…/auth/callback?code=…')
  for (const v of [u.searchParams.get('code'), u.searchParams.get('state')]) if (v) rememberSecret(v)
  let res: Response
  try { res = await fetch(`${f.redirectUri}${u.search}`, { redirect: 'manual' }) } catch { throw new Error('That sign-in is no longer waiting. Start it again.') }
  await res.body?.cancel().catch(() => undefined)
  if (res.status === 400) throw new Error('That address belongs to a different sign-in attempt. Use the newest link and paste its address.')
  if (!res.ok) throw new Error('That sign-in is no longer waiting. Start it again.')
  return f.promise
}

export function cancelSignIn(ctx: Ctx): void { clientFor(ctx).cancelSignIn() }

export async function signOut(ctx: Ctx): Promise<void> {
  // Disconnect Tabs only. Never run codex logout or immediately reattach.
  fs.mkdirSync(path.dirname(optOut(ctx)), { recursive: true, mode: 0o700 })
  fs.writeFileSync(optOut(ctx), '', { mode: 0o600 })
  await clientFor(ctx).disconnect()
  writeFlag(ctx, await clientFor(ctx).getSession())
  forgetPlan(ctx)
}

/** Drop credentials after a 401 that a refresh did not fix. One shot. */
export async function markNeedsSignIn(ctx: Ctx): Promise<void> {
  await clientFor(ctx).requireSignIn()
  writeFlag(ctx, await clientFor(ctx).getSession().catch(() => ({ status: 'reauth_required' as const, sharing: false })))
  forgetPlan(ctx)
}

export function postNote(ctx: Ctx, agentId: string | undefined, text: string): void {
  const agent = (agentId && ctx.agents.get(agentId)) || ctx.agents.list().find((a) => a.isMain)
  if (!agent) return
  const page = ctx.tx.page(agent.id, undefined, 1, agent.currentSessionId)
  const last = page[page.length - 1]
  if (last?.body.kind === 'notice' && last.body.text === text) return
  ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'notice', text })
}

/** Live plan source for text calls. Tests replace `bindPlan`. */
let bound: ((ctx: Ctx) => PlanSource) | undefined
export const bindPlan = (fn: ((ctx: Ctx) => PlanSource) | undefined): void => { bound = fn }
export const planFor = (ctx: Ctx): PlanSource | undefined => bound?.(ctx)

export function planHooks(ctx: Ctx): PlanSource {
  return {
    nativeChat: async () => (await refreshFlag(ctx)).viaCodex ? codexChat : undefined,
    attendedOnly: () => readFlag(ctx).viaCodex === true,
    serves: async (modelId) => {
      const models = await planModels(ctx)
      if (models.some((m) => m.id === `openai:${modelId}`)) return true
      // The check itself failed and there is no earlier list: unknown, not "not on the plan". Try the plan; its own error handling reports the real failure.
      const l = listed.get(ctx.cfg.dataRoot)
      return !!l?.error && !models.length
    },
    async token(force) {
      const session = await refreshFlag(ctx)
      if (session.viaCodex || session.status === 'disconnected') return {}
      if (session.status === 'reauth_required') return { failed: true }
      try {
        const token = await clientFor(ctx).accessToken({ force })
        rememberSecret(token)
        writeFlag(ctx, await clientFor(ctx).getSession())
        return { token }
      } catch (e) {
        // siwc drops the credentials itself on a refresh the server rejected (it then reads reauth_required). A network blip, timeout or refresh_not_ready keeps them: surface it so withGuards retries, never sign the owner out.
        const now = await clientFor(ctx).getSession().catch(() => undefined)
        const reauth = now?.status === 'reauth_required' || (e instanceof ChatGPTError && e.code === 'sign_in_required')
        if (!reauth) throw e
        if (force) await markNeedsSignIn(ctx)
        else writeFlag(ctx, now ?? { status: 'reauth_required' as const, sharing: false })
        return { failed: true }
      }
    },
    allowFallback: () => ctx.settings.get().planFallback !== false,
    planOnly: () => ctx.settings.get().planOnly === true,
    apiKey: () => undefined,
    needsSignIn: () => markNeedsSignIn(ctx),
    note: (agentId, text) => postNote(ctx, agentId, text),
  }
}

// Registered when this module loads, which is when the plugin is.
bindPlan(planHooks)
setPlanModels((ctx) => planModels(ctx).catch(() => []))
