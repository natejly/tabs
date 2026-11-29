import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CHATGPT_USAGE_URL, createChatGPT, type ChatGPTClient, type CredentialEncryption, type SessionState } from '@siwc/local'
import type { ModelInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { describeModel, isChatModel } from '../../providers/models.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { forgetModels, setPlanModels } from '../../providers/keys.js'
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

async function openSystem(url: string): Promise<void> {
  const u = new URL(url)
  if (u.origin !== 'https://auth.openai.com') throw new Error('Unexpected sign-in destination.')
  if (browser.open) return browser.open(u.toString())
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', u.toString()] : [u.toString()]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: false })
    child.once('error', () => reject(new Error('The browser could not be opened.')))
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('The browser could not be opened.'))))
  })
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
      openBrowser: openSystem,
    })
    clients.set(dir, c)
  }
  return c
}

export function forgetPlan(ctx: Ctx): void { listed.delete(ctx.cfg.dataRoot); forgetModels(ctx, 'openai') } // sign-in or sign-out: a chat's pick of a plan model must follow at once

function flagPath(ctx: Ctx): string { return path.join(ctx.cfg.dataRoot, 'chatgpt', 'status.json') }

function writeFlag(ctx: Ctx, s: SessionState): void {
  const dir = path.dirname(flagPath(ctx))
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(flagPath(ctx), JSON.stringify({ status: s.status, sharing: s.sharing, email: s.identity?.email, name: s.identity?.name }), { mode: 0o600 })
}

export async function publicStatus(ctx: Ctx): Promise<{ status: SessionState['status']; sharing: boolean; email?: string; name?: string; usage: null; usageNote: string; manageUrl: string; planFallback: boolean }> {
  const s = await refreshFlag(ctx)
  return {
    status: s.status, sharing: s.sharing,
    ...(s.identity?.email ? { email: s.identity.email } : {}),
    ...(s.identity?.name ? { name: s.identity.name } : {}),
    usage: null, usageNote: USAGE_NOTE, manageUrl: CHATGPT_USAGE_URL,
    planFallback: ctx.settings.get().planFallback !== false,
  }
}

export function readFlag(ctx: Ctx): { status: SessionState['status']; sharing: boolean; email?: string; name?: string } {
  try { return JSON.parse(fs.readFileSync(flagPath(ctx), 'utf8')) } catch { return { status: 'disconnected', sharing: false } }
}

async function refreshFlag(ctx: Ctx): Promise<SessionState> {
  const s = await clientFor(ctx).getSession()
  writeFlag(ctx, s)
  return s
}

const infoOf = (slug: string, displayName: string): ModelInfo => {
  const known = describeModel('openai', slug)
  return known ? { ...known, pays: 'plan' } : { id: `openai:${slug}`, label: displayName, pays: 'plan' }
}

/** Models the plan can serve. Empty when signed out. Cached 10 minutes; failures 30 seconds. */
export async function planModels(ctx: Ctx): Promise<ModelInfo[]> {
  const hit = listed.get(ctx.cfg.dataRoot)
  if (hit && Date.now() - hit.at < (hit.error ? 30_000 : 600_000)) return hit.models
  const session = await refreshFlag(ctx)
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

export async function signOut(ctx: Ctx): Promise<void> {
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
    serves: async (modelId) => {
      const models = await planModels(ctx)
      if (models.some((m) => m.id === `openai:${modelId}`)) return true
      // The check itself failed and there is no earlier list: unknown, not "not on the plan". Try the plan; its own error handling reports the real failure.
      const l = listed.get(ctx.cfg.dataRoot)
      return !!l?.error && !models.length
    },
    async token(force) {
      const session = await refreshFlag(ctx)
      if (session.status === 'disconnected') return {}
      if (session.status === 'reauth_required') return { failed: true }
      try {
        const token = await clientFor(ctx).accessToken({ force })
        rememberSecret(token)
        writeFlag(ctx, await clientFor(ctx).getSession())
        return { token }
      } catch {
        if (force) await markNeedsSignIn(ctx)
        else writeFlag(ctx, await clientFor(ctx).getSession().catch(() => ({ status: 'reauth_required' as const, sharing: false })))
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
