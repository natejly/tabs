import { CUSTOM_ID_RE, DEFAULT_MODEL, PROVIDER_IDS, REVIEWER_MODEL, type CustomProvider, type ProviderId } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { backgroundChoices } from '../../providers/background.js'
import { capsInfo } from '../../providers/caps.js'
import { listCustom } from '../../providers/custom.js'
import { allProviders, connect, forgetModels, keyProblem, providerInfo, removeKey, resolveKey, storeKey } from '../../providers/keys.js'
import { ProviderError } from '../../providers/wire.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'

const id = (s: string): ProviderId => (PROVIDER_IDS as string[]).includes(s) ? (s as ProviderId) : (() => { throw new HttpError(404, 'No such provider') })()

const httpUrl = z.string().trim().max(500).refine((u) => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }, 'The address must start with http:// or https://')
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 31)
const keyField = z.string().trim().max(500)
const modelIds = z.array(z.string().trim().min(1).max(200)).max(200)
const Create = z.object({ name: z.string().trim().min(1).max(60), baseUrl: httpUrl, key: keyField.optional(), id: z.string().optional(), models: modelIds.optional() })
const Edit = z.object({ name: z.string().trim().min(1).max(60), baseUrl: httpUrl, key: keyField, models: modelIds }).partial()
const Test = z.object({ baseUrl: httpUrl, key: keyField.optional(), id: z.string().optional() })

const providerOf = (ctx: Ctx, i: string): CustomProvider => ctx.settings.get().customProviders.find((p) => p.id === i) ?? (() => { throw new HttpError(404, 'No such provider') })()
const save = (ctx: Ctx, list: CustomProvider[]) => ctx.settings.put({ customProviders: list }, 'owner')
/** Bots and global settings that point at this provider's models. */
function users(ctx: Ctx, i: string): { bots: string[]; settings: string[] } {
  const on = (m?: string) => !!m && m.startsWith(`${i}:`)
  const s = ctx.settings.get()
  return {
    bots: ctx.agents.list().filter((a) => on(a.model)).map((a) => a.name),
    settings: ([['model', 'Default model'], ['reviewerModel', 'Background model'], ['fallbackModel', 'Backup model']] as const).filter(([k]) => on(s[k])).map(([, l]) => l),
  }
}

/** Model providers: encrypted API keys and the model lists. Not Bot-facing (no tools). */
const providers: PluginManifest = {
  id: 'providers',
  name: 'Providers',
  icon: 'key',
  version: '1.0.0',
  description: 'Model providers and their API keys',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  collections: ['provider_keys'],
  // Nothing else in the prompt names the serving model, so "what model are you" had no answer.
  ambient: true,
  contextInfo: () => ({ label: 'Model', group: 'plugin' }),
  context: (ctx, agent) => `You are running on ${ctx.settings.modelFor(agent)} (set in Settings; may vary by Bot or turn). If asked your model, say this.`,
  routes: (app, ctx) => {
    app.get('/api/providers', async (c) => c.json(await allProviders(ctx)))
    app.get('/api/providers/background-model', async (c) => c.json(await backgroundChoices(ctx)))
    app.get('/api/providers/caps', (c) => c.json(capsInfo(c.req.query('model') || ctx.settings.get().model)))
    app.put('/api/providers/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const p = id(c.req.param('id') ?? '')
      const { key } = z.object({ key: z.string().trim().min(8).max(500) }).parse(await c.req.json())
      return c.json(await connect(ctx, p, key))
    })
    app.delete('/api/providers/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const p = id(c.req.param('id') ?? '')
      removeKey(ctx, p)
      forgetModels(ctx, p)
      return c.json(await providerInfo(ctx, p))
    })

    // ---- owner-defined OpenAI-compatible providers. Owner only: the server will call the URL, and a stored key goes with it. ----
    app.post('/api/providers/custom/test', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = Test.parse(await c.req.json())
      const key = b.key || (b.id ? resolveKey(ctx, b.id)?.key : undefined)
      try {
        const models = await listCustom({ id: b.id ?? 'test', name: 'That endpoint', baseUrl: b.baseUrl }, key)
        return c.json({ ok: true, models: models.map((m) => ({ id: m.id.slice(m.id.indexOf(':') + 1), label: m.label })) })
      } catch (e) {
        // No HTTP status means nothing answered: the address, not the internet, is the likelier problem (local servers too).
        const down = !(e instanceof ProviderError && e.status)
        return c.json({ ok: false, error: down ? "Couldn't reach that address. Check that it is correct and that the server is running." : keyProblem('custom', e, 'That endpoint') })
      }
    })
    app.post('/api/providers/custom', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = Create.parse(await c.req.json())
      const pid = b.id ?? slug(b.name)
      if (!CUSTOM_ID_RE.test(pid) || (PROVIDER_IDS as string[]).includes(pid) || pid === 'custom') throw new HttpError(400, `"${pid}" can't be used as a provider id. Use 2-31 lowercase letters, digits or dashes that don't match a built-in provider.`)
      const cur = ctx.settings.get().customProviders
      if (cur.some((p) => p.id === pid)) throw new HttpError(400, `A provider with id "${pid}" already exists.`)
      if (b.key) storeKey(ctx, pid, b.key)
      save(ctx, [...cur, { id: pid, name: b.name, baseUrl: b.baseUrl, keyRef: `custom:${pid}`, ...(b.models?.length ? { models: b.models } : {}) }])
      forgetModels(ctx, pid)
      return c.json(await providerInfo(ctx, pid), 201)
    })
    app.patch('/api/providers/custom/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const cp = providerOf(ctx, c.req.param('id') ?? '')
      const b = Edit.parse(await c.req.json())
      if (b.key) storeKey(ctx, cp.id, b.key)
      save(ctx, ctx.settings.get().customProviders.map((p) => (p.id === cp.id ? { ...p, ...(b.name ? { name: b.name } : {}), ...(b.baseUrl ? { baseUrl: b.baseUrl } : {}), ...(b.models ? { models: b.models } : {}) } : p)))
      forgetModels(ctx, cp.id)
      return c.json(await providerInfo(ctx, cp.id))
    })
    // A model id typed by hand, for endpoints whose /models list fails or leaves one out (the set is unknown, so free text is the only option here).
    app.post('/api/providers/custom/:id/models', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const cp = providerOf(ctx, c.req.param('id') ?? '')
      const { model } = z.object({ model: z.string().trim().min(1).max(200) }).parse(await c.req.json())
      save(ctx, ctx.settings.get().customProviders.map((p) => (p.id === cp.id ? { ...p, models: [...new Set([...(p.models ?? []), model])] } : p)))
      return c.json(await providerInfo(ctx, cp.id))
    })
    // What would break if this provider were removed, so the UI can ask before it deletes.
    app.get('/api/providers/custom/:id/users', (c) => c.json(users(ctx, providerOf(ctx, c.req.param('id') ?? '').id)))
    app.delete('/api/providers/custom/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const cp = providerOf(ctx, c.req.param('id') ?? '')
      const u = users(ctx, cp.id)
      if ((u.bots.length || u.settings.length) && c.req.query('confirm') !== '1') {
        const who = [...u.bots.map((n) => `Bot ${n}`), ...u.settings].join(', ')
        return c.json({ error: `${cp.name} is in use by ${who}. They go back to the default model if you remove it.`, inUse: u }, 409)
      }
      // Whatever pointed at it falls back to the defaults, so nothing is left naming a provider that no longer exists.
      const on = (m?: string) => !!m && m.startsWith(`${cp.id}:`)
      for (const a of ctx.agents.list()) if (on(a.model)) ctx.agents.update(a.id, { model: '' })
      const s = ctx.settings.get()
      const overrides = Object.fromEntries(Object.entries(s.modelOverrides).filter(([m]) => !on(m)))
      ctx.settings.put({ customProviders: s.customProviders.filter((p) => p.id !== cp.id), modelOverrides: overrides, ...(on(s.model) ? { model: DEFAULT_MODEL } : {}), ...(on(s.reviewerModel) ? { reviewerModel: REVIEWER_MODEL } : {}), ...(on(s.fallbackModel) ? { fallbackModel: '' } : {}) }, 'owner')
      removeKey(ctx, cp.id)
      forgetModels(ctx, cp.id)
      return c.json({ ok: true })
    })
  },
}
export default providers
