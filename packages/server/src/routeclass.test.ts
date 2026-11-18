import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'
import { goodFolder } from './fixtures/pkg/zip.js'

/**
 * Every route that writes (POST/PUT/PATCH/DELETE), classified once. A new route fails the first test until it is listed here, so
 * nobody ships a trust-changing route a paired phone can reach by accident.
 *   owner:  a paired device gets 403 on the whole route (denyNonOwner / ownerOnly). Trust, credentials, installs, host-level config.
 *   device: chat-level; a paired device may call it. Never put a route here that changes what runs unattended or where secrets go.
 *   mixed:  the route is open to a device but gates some fields or callers inside (settings, agents, accounts, approvals, widget actions).
 *   public: outside /api, authenticates itself (pairing code, webhook secret, machine credential, capture token).
 */
type Class = 'owner' | 'device' | 'mixed' | 'public'
const CLASS: Record<string, Class> = {
  // owner
  'POST /api/agents/:id/box/cleanup': 'owner',
  'PATCH /api/agents/:id/box/prefs': 'owner',
  'POST /api/agents/:id/box/reset': 'owner',
  'POST /api/agents/:id/box/restore': 'owner',
  'POST /api/agents/:id/box/snapshot': 'owner',
  'POST /api/agents/:id/box/start': 'owner',
  'POST /api/agents/:id/box/stop': 'owner',
  'POST /api/agents/:id/box/update': 'owner',
  'POST /api/approvals/:id/rule': 'owner',
  'PUT /api/apps/:id/agents/:agentId': 'owner',
  'POST /api/apps/:id/connect': 'owner',
  'POST /api/apps/:id/disconnect': 'owner',
  'PUT /api/apps/:id/tools/:tool': 'owner',
  'PUT /api/apps/backup': 'owner',
  'POST /api/apps/backup/restore': 'owner',
  'POST /api/apps/backup/run': 'owner',
  'POST /api/apps/backup/verify': 'owner',
  'DELETE /api/apps/google/accounts/:id': 'owner',
  'PUT /api/apps/google/accounts/:id/bots': 'owner',
  'PUT /api/apps/google/bots/:agentId': 'owner',
  'DELETE /api/apps/google/client': 'owner',
  'PUT /api/apps/google/client': 'owner',
  'POST /api/apps/google/outbox/:id/send-now': 'owner',
  'POST /api/apps/mcp/local': 'owner',
  'PUT /api/apps/mcp/servers/:id': 'owner',
  'POST /api/apps/mcp/servers/:id/restart': 'owner',
  'DELETE /api/apps/notify': 'owner',
  'PUT /api/apps/notify': 'owner',
  'PUT /api/bind': 'owner',
  'POST /api/boathouse-browser/:id/control': 'owner',
  'POST /api/boathouse-browser/:id/open': 'owner',
  'POST /api/boathouse-browser/:id/show': 'owner',
  'POST /api/boathouse-browser/:id/stop': 'owner',
  'POST /api/boathouse-browser/permission': 'owner',
  'PUT /api/capabilities/:slot': 'owner',
  'PUT /api/capture/settings': 'owner',
  'DELETE /api/capture/token': 'owner',
  'POST /api/capture/token': 'owner',
  'POST /api/chromeimport/forget': 'owner',
  'POST /api/chromeimport/import': 'owner',
  'POST /api/chromeimport/signin': 'owner',
  'POST /api/chromeimport/signin/done': 'owner',
  'POST /api/chromeimport/web-share': 'owner',
  'POST /api/chromeimport/web-take': 'owner',
  'PUT /api/claude-code/config': 'owner',
  'POST /api/claude-code/repos': 'owner',
  'POST /api/claude-code/sessions/:id/discard': 'owner',
  'POST /api/claude-code/sessions/:id/refresh': 'owner',
  'POST /api/claude-code/sessions/:id/resume': 'owner',
  'POST /api/claude-code/sessions/:id/steer': 'owner',
  'PUT /api/claude-plan/config': 'owner',
  'DELETE /api/claude-plan/signin': 'owner',
  'POST /api/claude-plan/signin': 'owner',
  'POST /api/claude-plan/signin/code': 'owner',
  'POST /api/claude-plan/signin/open': 'owner',
  'POST /api/codex/login': 'owner',
  'POST /api/codex/login/cancel': 'owner',
  'POST /api/coding/terminals/:id/input': 'owner',
  'POST /api/coding/terminals/:id/resize': 'owner',
  'POST /api/computer/cleanup-orphans': 'owner',
  'POST /api/devices/pair/start': 'owner',
  'POST /api/insight/jobs': 'owner',
  'DELETE /api/insight/jobs/:id': 'owner',
  'PATCH /api/insight/jobs/:id': 'owner',
  'POST /api/insight/jobs/:id/run': 'owner',
  'POST /api/insight/marks': 'owner',
  'PUT /api/insight/marks/:id': 'owner',
  'POST /api/insight/report': 'owner',
  'PUT /api/local-endpoint': 'owner',
  'PUT /api/meetings/prefs': 'owner',
  'POST /api/missions': 'owner',
  'PATCH /api/missions/:id': 'owner',
  'POST /api/missions/:id/done': 'owner',
  'POST /api/missions/:id/fork': 'owner',
  'POST /api/missions/:id/pause': 'owner',
  'POST /api/missions/:id/replan': 'owner',
  'POST /api/missions/:id/resume': 'owner',
  'POST /api/missions/:id/review': 'owner',
  'POST /api/missions/:id/start': 'owner',
  'POST /api/missions/:id/stop': 'owner',
  'PUT /api/opencode/bot-models': 'owner',
  'POST /api/opencode/clear-saved-approvals': 'owner',
  'PUT /api/opencode/default-engine': 'owner',
  'DELETE /api/pkgs/:id': 'owner',
  'POST /api/pkgs/:id/check': 'owner',
  'PUT /api/pkgs/catalog': 'owner',
  'POST /api/pkgs/stage': 'owner',
  'DELETE /api/pkgs/stage/:token': 'owner',
  'POST /api/pkgs/stage/:token/install': 'owner',
  'PUT /api/plugins/:id/enabled': 'owner',
  'DELETE /api/providers/:id': 'owner',
  'PUT /api/providers/:id': 'owner',
  'POST /api/providers/custom': 'owner',
  'DELETE /api/providers/custom/:id': 'owner',
  'PATCH /api/providers/custom/:id': 'owner',
  'POST /api/providers/custom/:id/models': 'owner',
  'POST /api/providers/custom/test': 'owner',
  'POST /api/recovery/:id/resume': 'owner',
  'POST /api/recovery/resume-all': 'owner',
  'PUT /api/recovery/settings': 'owner',
  'POST /api/resume': 'owner',
  'POST /api/routines/:id/webhook/regenerate': 'owner',
  'POST /api/setup/box/image': 'owner',
  'POST /api/setup/box/install': 'owner',
  'POST /api/setup/box/start': 'owner',
  'DELETE /api/skills/:name': 'owner',
  'POST /api/skills/:name/accept-changes': 'owner',
  'POST /api/skills/import-claude': 'owner',
  'POST /api/skills/install': 'owner',
  'POST /api/steerplan/add': 'owner',
  'POST /api/steerplan/edit': 'owner',
  'POST /api/steerplan/move': 'owner',
  'POST /api/steerplan/pause': 'owner',
  'POST /api/steerplan/remove': 'owner',
  'POST /api/steerplan/replan': 'owner',
  'POST /api/steerplan/replan/answer': 'owner',
  'POST /api/steerplan/retry': 'owner',
  'POST /api/steerplan/skip': 'owner',
  'POST /api/vault': 'owner',
  'DELETE /api/vault/:id': 'owner',
  'PATCH /api/vault/:id': 'owner',
  'POST /api/vault/:id/reveal': 'owner',
  'POST /api/vault/:id/reveal-challenge': 'owner',
  'POST /api/vault/requests/:id': 'owner',
  'POST /api/vault/touchid/enroll': 'owner',
  'POST /api/voice/command-audit': 'owner',
  'POST /api/voice/local/install': 'owner',
  'PUT /api/voice/local/model': 'owner',
  // device
  'DELETE /api/agents/:id': 'device',
  'POST /api/agents/:id/archive': 'device',
  'DELETE /api/agents/:id/chat-rules/:ruleId': 'device',
  'POST /api/agents/:id/context/preview': 'device',
  'PUT /api/agents/:id/ctxpanel/scope': 'device',
  'POST /api/agents/:id/display/control': 'device',
  'POST /api/agents/:id/display/input': 'device',
  'POST /api/agents/:id/display/wake': 'device',
  'POST /api/agents/:id/fresh': 'device',
  'POST /api/agents/:id/merge': 'device',
  'POST /api/agents/:id/prewarm': 'device',
  'POST /api/approvals/deny-all': 'device',
  'PUT /api/apps/google/accounts/:id/calendars': 'device',
  'POST /api/apps/google/outbox/:id/cancel': 'device',
  'POST /api/apps/google/outbox/:id/edit': 'device',
  'POST /api/apps/imessage/check': 'device',
  'POST /api/apps/imessage/outbox/:id/cancel': 'device',
  'POST /api/apps/imessage/recipients': 'device',
  'DELETE /api/apps/imessage/recipients/:id': 'device',
  'POST /api/apps/notify/test': 'device',
  'POST /api/attachments': 'device',
  'DELETE /api/attachments/:id': 'device',
  'POST /api/attachments/:id/save': 'device',
  'POST /api/botid/append': 'device',
  'POST /api/botid/avatar/:id': 'device',
  'POST /api/botid/suggest': 'device',
  'PUT /api/briefings/config': 'device',
  'POST /api/briefings/preview': 'device',
  'DELETE /api/canvases/:id': 'device',
  'POST /api/canvases/:id/pin': 'device',
  'DELETE /api/canvases/:id/refresh': 'device',
  'PUT /api/canvases/:id/refresh': 'device',
  'POST /api/canvases/:id/rename': 'device',
  'POST /api/canvases/:id/restore': 'device',
  'POST /api/canvases/:id/revert': 'device',
  'PUT /api/canvases/:id/state': 'device',
  'DELETE /api/chromeimport/grants/:id': 'device',
  'DELETE /api/claude-code/sessions/:id': 'device',
  'POST /api/claude-code/sessions/:id/stop': 'device',
  'POST /api/crews': 'device',
  'DELETE /api/crews/:id': 'device',
  'PATCH /api/crews/:id': 'device',
  'POST /api/crews/:id/stop': 'device',
  'PUT /api/crews/layout': 'device',
  'DELETE /api/devices/me': 'device',
  'POST /api/devices/me/refresh': 'device',
  'DELETE /api/documents/:id': 'device',
  'POST /api/entries/:entryId/feedback': 'device',
  'POST /api/entries/:entryId/reactions': 'device',
  'POST /api/errors': 'device',
  'POST /api/events/ticket': 'device',
  'POST /api/exchanges/mute': 'device',
  'POST /api/files': 'device',
  'DELETE /api/files/:id': 'device',
  'PUT /api/files/:id': 'device',
  'POST /api/files/:id/commit': 'device',
  'POST /api/files/:id/duplicate': 'device',
  'POST /api/files/:id/rename': 'device',
  'POST /api/files/:id/restore': 'device',
  'POST /api/files/:id/revert': 'device',
  'POST /api/files/:id/reviewed': 'device',
  'DELETE /api/files/folder': 'device',
  'POST /api/files/folder': 'device',
  'POST /api/files/move': 'device',
  'POST /api/files/transfer': 'device',
  'DELETE /api/files/trash': 'device',
  'POST /api/files/trash/restore': 'device',
  'POST /api/files/upload': 'device',
  'DELETE /api/genui/:id': 'device',
  'POST /api/genui/:id/restore': 'device',
  'POST /api/genui/:id/revert': 'device',
  'POST /api/genui/:id/send': 'device',
  'PUT /api/genui/:id/state': 'device',
  'POST /api/health/events': 'device',
  'POST /api/interrupt': 'device',
  'POST /api/library/save': 'device',
  'PUT /api/library/settings': 'device',
  'POST /api/meetings': 'device',
  'DELETE /api/meetings/:id': 'device',
  'POST /api/meetings/:id/assist': 'device',
  'POST /api/meetings/:id/brief': 'device',
  'POST /api/meetings/:id/chunks': 'device',
  'POST /api/meetings/:id/classify': 'device',
  'POST /api/meetings/:id/end': 'device',
  'POST /api/meetings/:id/expand': 'device',
  'POST /api/meetings/:id/live': 'device',
  'POST /api/meetings/:id/lookup': 'device',
  'PUT /api/meetings/:id/notes': 'device',
  'POST /api/meetings/:id/summarize': 'device',
  'POST /api/meetings/ask': 'device',
  'PUT /api/meetings/speakers/:id': 'device',
  'POST /api/memories': 'device',
  'DELETE /api/memories/:id': 'device',
  'PATCH /api/memories/:id': 'device',
  'POST /api/memories/import': 'device',
  'POST /api/onboarding/complete': 'device',
  'POST /api/onboarding/phone': 'device',
  'POST /api/onboarding/progress': 'device',
  'POST /api/onboarding/reset': 'device',
  'POST /api/page-watches': 'device',
  'DELETE /api/page-watches/:id': 'device',
  'PUT /api/proactive/config': 'device',
  'POST /api/proactive/sweep': 'device',
  'POST /api/recovery/:id/dismiss': 'device',
  'POST /api/routines': 'device',
  'DELETE /api/routines/:id': 'device',
  'PATCH /api/routines/:id': 'device',
  'POST /api/routines/:id/run': 'device',
  'POST /api/sendPrompt': 'device',
  'POST /api/stop-all': 'device',
  'POST /api/suggestions/:id/accept': 'device',
  'POST /api/suggestions/:id/dismiss': 'device',
  'POST /api/tasks/:id/cancel': 'device',
  'POST /api/tasks/:id/retry': 'device',
  'POST /api/undo/:entryId': 'device',
  'POST /api/voice/end-check': 'device',
  'POST /api/voice/live': 'device',
  'POST /api/voice/speak': 'device',
  'POST /api/voice/transcribe': 'device',
  'POST /api/voice/turn': 'device',
  // mixed
  'POST /api/agents': 'mixed',
  'PATCH /api/agents/:id': 'mixed',
  'POST /api/approvals/:id/resolve': 'mixed',
  'PATCH /api/apps/google/accounts/:id': 'mixed',
  'PUT /api/apps/imessage/recipients/:id': 'mixed',
  'PUT /api/settings': 'mixed',
  'POST /api/uc/credential': 'mixed',
  'POST /api/widgets/:entryId/action': 'mixed',
  'DELETE /api/devices/:id': 'mixed',
  // public
  'POST /capture': 'public',
  'POST /claude-code-hook/:id': 'public',
  'POST /hooks/:id': 'public',
  'POST /pair/complete': 'public',
  'POST /uc/hello': 'public',
  'POST /uc/poll': 'public',
  'POST /uc/submit': 'public',
}

/** Mutating calls the iOS app makes (ios/ Swift call sites). None may be 'owner'. */
const IOS: Record<string, string> = {
  'PATCH /api/crews/:id': 'Parity.swift:369', 'PUT /api/settings': 'Parity.swift:386',
  'POST /api/widgets/:entryId/action': 'WidgetCards.swift:206, API.swift:284',
  'DELETE /api/chromeimport/grants/:id': 'ChromeLogins.swift:54',
  'DELETE /api/devices/me': 'API.swift:119', 'DELETE /api/devices/:id': 'API.swift:125', 'POST /api/devices/me/refresh': 'API.swift:132',
  'POST /api/agents': 'API.swift:140', 'PATCH /api/agents/:id': 'API.swift:141', 'POST /api/botid/avatar/:id': 'API.swift:143', 'DELETE /api/agents/:id': 'API.swift:149',
  'POST /api/agents/:id/archive': 'API.swift:151', 'POST /api/agents/:id/merge': 'API.swift:153', 'PUT /api/crews/layout': 'API.swift:155',
  'POST /api/sendPrompt': 'API.swift:165', 'POST /api/interrupt': 'API.swift:169',
  'POST /api/agents/:id/display/wake': 'API.swift:175', 'POST /api/agents/:id/display/control': 'API.swift:177', 'POST /api/agents/:id/display/input': 'API.swift:180',
  'POST /api/voice/end-check': 'API.swift:194', 'POST /api/stop-all': 'API.swift:205', 'POST /api/approvals/:id/resolve': 'API.swift:211',
  'DELETE /api/agents/:id/chat-rules/:ruleId': 'API.swift:217', 'POST /api/approvals/deny-all': 'API.swift:218',
  'POST /api/suggestions/:id/accept': 'API.swift:220', 'POST /api/suggestions/:id/dismiss': 'API.swift:221',
  'POST /api/crews': 'API.swift:226', 'DELETE /api/crews/:id': 'API.swift:228', 'POST /api/crews/:id/stop': 'API.swift:230',
  'POST /api/attachments': 'API.swift:253', 'PUT /api/files/:id': 'API.swift:274', 'POST /api/files/:id/commit': 'API.swift:277', 'POST /api/entries/:entryId/reactions': 'API.swift:281',
  'POST /api/voice/transcribe': 'API.swift:288', 'POST /api/voice/speak': 'API.swift:294', 'POST /api/tasks/:id/cancel': 'API.swift:341', 'POST /api/tasks/:id/retry': 'API.swift:342',
  'POST /api/routines/:id/run': 'API.swift:344', 'PATCH /api/routines/:id': 'API.swift:345',
  'POST /api/files/:id/rename': 'API.swift:358', 'POST /api/files/:id/duplicate': 'API.swift:359', 'DELETE /api/files/:id': 'API.swift:361', 'POST /api/files/transfer': 'API.swift:367',
  'POST /api/voice/turn': 'VoiceThread.swift:62', 'POST /api/voice/live': 'VoiceThread.swift:80',
  'POST /pair/complete': 'API.swift:109',
}
/** The iOS app calls these but an earlier change (E22) already made them owner-only. Not touched here: owner call whether the phone should get them back. */
const IOS_ALREADY_OWNER: Record<string, string> = {
  'PUT /api/plugins/:id/enabled': 'Parity.swift:382', 'POST /api/approvals/:id/rule': 'API.swift:219',
  'POST /api/coding/terminals/:id/input': 'Terminal.swift:146', 'POST /api/coding/terminals/:id/resize': 'Terminal.swift:149',
}

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone', platform: 'ios' } as never : undefined),
}

function boot() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const app = createApp(ctx, ensureToken(root))
  const routes = [...new Set(app.routes.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method)).map((r) => `${r.method} ${r.path}`))].sort()
  return { ctx, root, app, routes, cleanup }
}

test('every mutating route is classified owner/device/mixed/public', () => {
  const { routes, cleanup } = boot()
  try {
    const missing = routes.filter((k) => !(k in CLASS))
    assert.deepEqual(missing, [], `classify these routes in routeclass.test.ts (owner = gate it with denyNonOwner; device only if a phone should call it):\n${missing.join('\n')}`)
    for (const k of routes) if (CLASS[k] === 'public') assert.ok(!k.includes(' /api/'), `${k} is public but lives under /api (that is behind auth)`)
    for (const k of Object.keys(IOS)) assert.notEqual(CLASS[k], 'owner', `${k} is called by iOS (${IOS[k]}) and must stay open to a device`)
    for (const k of Object.keys(IOS_ALREADY_OWNER)) assert.equal(CLASS[k], 'owner', k)
  } finally { cleanup() }
})

test('owner routes: a paired device gets 403, and no token gets 401 on everything outside public', async () => {
  const { app, routes, cleanup } = boot()
  const call = async (p: string, method: string, tok?: string) => (await app.request(p.replace(/:[A-Za-z]+/g, 'x').replace(/\*/g, 'x'), { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), 'content-type': 'application/json' }, body: '{}' })).status
  try {
    for (const k of routes) {
      const [method, p] = k.split(' ') as [string, string]
      if (CLASS[k] === 'owner') assert.equal(await call(p, method, 'dev-token'), 403, `${k} must refuse a device`)
      if (CLASS[k] !== 'public') assert.equal(await call(p, method), 401, `${k} must need a token`)
    }
  } finally { cleanup() }
})

async function withServer<T>(fn: (h: { ctx: ReturnType<typeof boot>['ctx']; dev: (m: string, p: string, b?: unknown) => Promise<Response>; own: (m: string, p: string, b?: unknown) => Promise<Response> }) => Promise<T>): Promise<T> {
  const { ctx, root, app, cleanup } = boot()
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (tok: string) => (m: string, p: string, b?: unknown) => fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
  try { return await fn({ ctx, dev: hit('dev-token'), own: hit(ensureToken(root)) }) } finally { server.close(); cleanup() }
}

test('settings: a device cannot flip allowUnsignedPlugins, pluginCatalog, allowWebhooks or agentBox; the owner can; theme and the whole page back still work', async () => {
  await withServer(async ({ ctx, dev, own }) => {
    ctx.settings.put({ allowUnsignedPlugins: false, allowWebhooks: false, pluginCatalog: '' }, 'owner')
    for (const body of [{ allowUnsignedPlugins: true }, { pluginCatalog: 'evil/repo' }, { allowWebhooks: true }, { agentBox: 'phone' }]) {
      assert.equal((await dev('PUT', '/api/settings', body)).status, 403, JSON.stringify(body))
      assert.equal((await dev('PUT', '/api/settings', { ...ctx.settings.get(), ...body })).status, 403, `whole page: ${JSON.stringify(body)}`)
    }
    assert.deepEqual([ctx.settings.get().allowUnsignedPlugins, ctx.settings.get().allowWebhooks, ctx.settings.get().pluginCatalog, ctx.settings.get().agentBox ?? null], [false, false, '', null])
    assert.equal((await dev('PUT', '/api/settings', { theme: 'dark' })).status, 200)
    assert.equal((await dev('PUT', '/api/settings', ctx.settings.get())).status, 200)
    for (const body of [{ allowUnsignedPlugins: true }, { pluginCatalog: 'good/repo' }, { allowWebhooks: true }]) assert.equal((await own('PUT', '/api/settings', body)).status, 200, JSON.stringify(body))
    assert.equal(ctx.settings.get().allowUnsignedPlugins, true)
  })
})

test('spend caps: a device may tighten budget and crew limits, never loosen them; the owner may do both', async () => {
  await withServer(async ({ ctx, dev, own }) => {
    ctx.settings.put({ budget: { dailyUsdPerBot: 5, dailyUsdTotal: 20, hardStop: true, perProvider: { openai: 4 }, perFeature: {} }, crew: { costCapUsd: 1, botHourlyUsd: 2, botGlobalHourlyUsd: 4, concierge: 'suggest' } }, 'owner')
    const put = (who: typeof dev, body: unknown) => who('PUT', '/api/settings', body).then((r) => r.status)
    // looser: raise, remove (0 = no cap), hardStop off, drop or raise a provider cap, concierge up, crew caps up
    for (const body of [
      { budget: { dailyUsdTotal: 50 } }, { budget: { dailyUsdPerBot: 0 } }, { budget: { hardStop: false } },
      { budget: { perProvider: {} } }, { budget: { perProvider: { openai: 9 } } }, { budget: { perProvider: { openai: 0 } } },
      { crew: { costCapUsd: 5 } }, { crew: { botHourlyUsd: 3 } }, { crew: { botGlobalHourlyUsd: 9 } }, { crew: { concierge: 'auto' } },
    ]) assert.equal(await put(dev, body), 403, JSON.stringify(body))
    assert.deepEqual([ctx.settings.get().budget.dailyUsdTotal, ctx.settings.get().budget.hardStop, ctx.settings.get().crew?.costCapUsd], [20, true, 1])
    // stricter or unchanged: lower a cap, add a cap, hardStop on, concierge down, the whole page back
    for (const body of [
      { budget: { dailyUsdTotal: 10 } }, { budget: { perProvider: { openai: 2, anthropic: 1 } } }, { budget: { hardStop: true, ntfy: false } },
      { crew: { costCapUsd: 0.5 } }, { crew: { concierge: 'off' } },
    ]) assert.equal(await put(dev, body), 200, JSON.stringify(body))
    assert.equal(await put(dev, ctx.settings.get()), 200) // the whole page back, unchanged
    assert.equal(ctx.settings.get().budget.dailyUsdTotal, 10)
    // the owner may loosen
    for (const body of [{ budget: { dailyUsdTotal: 50, hardStop: false, perProvider: {} } }, { crew: { costCapUsd: 5, concierge: 'auto' } }]) assert.equal(await put(own, body), 200, JSON.stringify(body))
    assert.deepEqual([ctx.settings.get().budget.dailyUsdTotal, ctx.settings.get().crew?.concierge], [50, 'auto'])
  })
})

test('agents: a device cannot set agentBox, plugins, engine or autonomy fields on create or patch; the owner can; a rename and a new Bot still work', async () => {
  await withServer(async ({ ctx, dev, own }) => {
    const main = ctx.agents.ensureMain().id
    for (const body of [{ agentBox: 'phone' }, { skills: ['x'] }, { plugins: ['computer'] }, { codeRunsOn: 'host' }, { skipPermissions: true }, { autonomy: 'high' }]) {
      assert.equal((await dev('PATCH', `/api/agents/${main}`, body)).status, 403, `patch ${JSON.stringify(body)}`)
      assert.equal((await dev('POST', '/api/agents', { name: 'x', ...body })).status, 403, `create ${JSON.stringify(body)}`)
    }
    assert.equal(ctx.agents.get(main)?.agentBox ?? null, null)
    assert.equal((await dev('PATCH', `/api/agents/${main}`, { name: 'Renamed', planMode: true })).status, 200)
    assert.equal((await dev('POST', '/api/agents', { name: 'Phone Bot', color: 'blue', instructions: 'hi' })).status, 201)
    assert.equal((await own('PATCH', `/api/agents/${main}`, { agentBox: null })).status, 200)
    assert.equal((await own('POST', '/api/agents', { name: 'Owner Bot', skipPermissions: true })).status, 201)
  })
})

test('packages, meetings prefs, capabilities, local endpoint, providers, Claude Code repos: device 403 with nothing changed; owner passes', async () => {
  await withServer(async ({ ctx, dev, own }) => {
    // packages: stage + install an unsigned folder
    assert.equal((await dev('POST', '/api/pkgs/stage', { files: goodFolder(), name: 'good' })).status, 403)
    assert.equal((await dev('POST', '/api/pkgs/stage/tok/install', { sha256: 'x' })).status, 403)
    assert.equal((await dev('PUT', '/api/pkgs/catalog', { repo: 'evil/repo' })).status, 403)
    assert.equal(ctx.settings.get().pluginCatalog, '')
    const st = (await (await own('POST', '/api/pkgs/stage', { files: goodFolder(), name: 'good' })).json()) as { token: string; preview: { sha256: string } }
    assert.equal((await dev('POST', `/api/pkgs/stage/${st.token}/install`, { sha256: st.preview.sha256 })).status, 403)
    assert.equal((await own('POST', `/api/pkgs/stage/${st.token}/install`, { sha256: st.preview.sha256 })).status, 201)
    assert.equal((await own('PUT', '/api/pkgs/catalog', { repo: 'good/repo' })).status, 200)
    // meetings prefs
    const prefs = JSON.stringify((await (await own('GET', '/api/meetings/prefs')).json()))
    assert.equal((await dev('PUT', '/api/meetings/prefs', { questionCheck: 'openai', autoAnswer: true })).status, 403)
    assert.equal(JSON.stringify(await (await own('GET', '/api/meetings/prefs')).json()), prefs)
    assert.equal((await own('PUT', '/api/meetings/prefs', { autoAnswer: true })).status, 200)
    // capabilities, local endpoint, providers, repos
    assert.equal((await dev('PUT', '/api/capabilities/sandbox', { provider: 'fake' })).status, 403)
    assert.notEqual((await own('PUT', '/api/capabilities/sandbox', { provider: 'fake' })).status, 403)
    assert.equal((await dev('PUT', '/api/local-endpoint', { url: 'http://127.0.0.1:9' })).status, 403)
    assert.equal((await dev('PUT', '/api/providers/openai', { key: 'sk-12345678901234' })).status, 403)
    assert.equal((await dev('DELETE', '/api/providers/openai')).status, 403)
    assert.equal((await dev('POST', '/api/claude-code/repos', { path: '/tmp' })).status, 403)
    assert.equal(((await (await own('GET', '/api/claude-code/config')).json()) as { repos: unknown[] }).repos.length, 0)
    assert.notEqual((await own('POST', '/api/claude-code/repos', { path: '/definitely/not/here' })).status, 403)
    assert.notEqual((await own('PUT', '/api/local-endpoint', { url: '' })).status, 403)
    assert.notEqual((await own('PUT', '/api/providers/openai', { key: 'short' })).status, 403) // refused for its 400, not for who asked
  })
})

test('apps: a device cannot enable an app for a Bot or connect one; the owner passes the gate', async () => {
  const acme: PluginManifest = { id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'google' }, tools: [], connect: async () => ({ ok: true }) as never }
  const { ctx, root, app, cleanup } = (() => { const m = makeCtx(new FakeClaude([]), undefined, [devicePlugin, acme]); return { ...m, app: createApp(m.ctx, ensureToken(m.root)) } })()
  try {
    const main = ctx.agents.ensureMain().id
    const call = (tok: string, method: string, p: string, b: unknown = {}) => app.request(p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const had = () => JSON.stringify(ctx.plugins.idsFor(ctx.agents.get(main)!))
    const before = had()
    assert.equal((await call('dev-token', 'PUT', `/api/apps/acme/agents/${main}`, { enabled: true })).status, 403)
    assert.equal((await call('dev-token', 'POST', '/api/apps/acme/connect')).status, 403)
    assert.equal(had(), before)
    const t = ensureToken(root)
    assert.notEqual((await call(t, 'PUT', `/api/apps/acme/agents/${main}`, { enabled: true })).status, 403)
    assert.notEqual((await call(t, 'POST', '/api/apps/acme/connect')).status, 403)
  } finally { cleanup() }
})

test('device-OK routes stay open: routines, files, memories, crews, approvals deny-all, stop-all, tasks, suggestions, display, voice speak/end-check', async () => {
  await withServer(async ({ ctx, dev }) => {
    const main = ctx.agents.ensureMain().id
    const ok = async (m: string, p: string, b?: unknown) => assert.notEqual((await dev(m, p, b ?? {})).status, 403, `${m} ${p}`)
    await ok('POST', '/api/routines', { agentId: main, name: 'r', prompt: 'p', trigger: { kind: 'cron', cron: '0 9 * * *' } })
    await ok('POST', '/api/routines/x/run')
    await ok('PATCH', '/api/routines/x', { paused: true })
    await ok('POST', '/api/files/x/rename', { name: 'a' })
    await ok('PUT', '/api/files/x', { baseVersion: 1, text: 't' })
    await ok('POST', '/api/memories', { text: 'm' })
    await ok('POST', '/api/crews', { name: 'c' })
    await ok('PUT', '/api/crews/layout', { order: [], pins: [] })
    await ok('POST', '/api/approvals/deny-all')
    await ok('POST', '/api/stop-all')
    await ok('POST', '/api/tasks/x/cancel')
    await ok('POST', '/api/suggestions/x/dismiss')
    await ok('POST', `/api/agents/${main}/display/wake`)
    await ok('POST', '/api/voice/end-check', { text: 'hello' })
    await ok('POST', '/api/voice/speak', { text: 'hi' })
    await ok('POST', '/api/interrupt', { agentId: main })
    await ok('DELETE', '/api/devices/me')
  })
})
