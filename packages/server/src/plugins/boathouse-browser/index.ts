import { z } from 'zod'
import { ownerOnly } from '../../auth.js'
import { phonePeekRoutes } from './phonepeek.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { clearGrants } from './policy.js'
import { findBrowser } from './binary.js'
import { setupState, startSetup } from './setup.js'
import { asksOf, doneAsk, skipAsk } from './asks.js'
import { busyHeld, controlFor, handBack, heldTabs, holds, ownerInput, release, releaseAll, take } from './control.js'
import * as B from './session.js'
import { browserTool, NAME } from './tool.js'
import { checkUrl } from './net.js'
import { disposeView, pokeAll, viewUpgrades } from './view.js'
import { disposePeek, peekUpgrades } from './peek.js'
import { relayOf, relayUpgrades } from './relay.js'
import { askPermission, PermissionBody } from './permission.js'
import { askDownload, DownloadBody } from './download.js'
import { tabContext } from './tabcontext.js'
import { useLogin, OFFER_ACTION } from './loginoffer.js'
import { answer, ASK_PREFIX, shareable, shareSite } from './loginask.js'
import { pruneUploads, sweepUploads } from './upload.js'
import { CopyBody, copiedLogins, copyLogins, signOutEverywhere, signOutSite } from './copy.js'
import { fillSignIn } from './autofill.js'
import { listServers, stopServer, withCwd } from './servers.js'
import { dropAllPasswords, scrubPasswords } from './vault.js'
import { backendOf, dropBotPrefs, globalBackend, isBackend, overrideOf, preferredDevice, setOverride, setPreferredDevice } from './prefs.js'

const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }))
const ready = () => { try { findBrowser(); return { state: 'ready' as const } } catch (e) { return { state: 'needs_connection' as const, hint: (e as Error).message } } }

const boathouseBrowser: PluginManifest = {
  id: B.ID, name: 'Tabs browser', icon: 'globe', version: '1.0.0',
  description: "The Bot's own browser: tabs in this app that you can watch and take over, with their own cookies.",
  capabilities: ['net', 'fs:dataRoot', 'inbox', 'settings:own', 'gate'],
  tools: [browserTool], hot: [], outbound: [],
  // The only way a Bot browses (the Chrome extension is gone). Page content is untrusted; the site allowlist and the `browser` approval surface are the gate.
  defaultEnabled: true, suggestable: false, listed: true,
  guide: "boathouse_browser browses in your own tabs (in the owner's app, or in a browser on the server when this Bot is set to run in the cloud, which keeps going when their laptop is closed), with your own cookies: nothing is signed in until the owner shares a site with you (Hand to <Bot>). When you need to be signed in somewhere, call request_login (site, why) to ask to use the owner's login. On a sign-in wall call handoff (reason login; the owner may share their own login with one click); do not type credentials.",
  untrusted: [NAME],
  status: ready,
  provides: [{ slot: 'browser', id: 'host', label: "Tabs browser (Chrome on the server computer, own profile)", impl: B.hostBrowser, status: ready }],
  settings: { fields: [
    { key: 'window', kind: 'select', label: 'Browser window', desc: 'Visible lets you watch and take over. Hidden runs in the background and cannot hand over.', options: [{ value: 'visible', label: 'Visible' }, { value: 'hidden', label: 'Hidden' }], default: 'visible' },
    { key: 'backend', kind: 'select', label: 'Where it runs', desc: "The default for every Bot; a Bot can override it in its Browser tab. The server (cloud) runs on the server computer, keeps going when your laptop is closed, and still shows in the Browser tab. Automatic uses this app while one is connected, and the server otherwise.", options: [{ value: 'auto', label: 'Automatic' }, { value: 'app', label: "This computer's app (watch and take over)" }, { value: 'cloud', label: 'The server (cloud): runs on the server computer, keeps going when your laptop is closed' }], default: 'auto' },
    { key: 'serverDiscovery', kind: 'select', label: 'List local dev servers', desc: 'Lists the servers listening on this computer on the New tab, with a Stop button. Turn off to stop scanning.', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }], default: 'on' },
    { key: 'portForwarding', kind: 'select', label: 'Let linked servers forward this computer\'s dev-server ports (unverified)', desc: 'Off (default): no. Dev servers only: a server you linked may list the dev servers listening here and open them on its own localhost, through the link. Any port: it may also forward a port it types (127.0.0.1 only, 1024 and up). Needs a linked server (Devices); built against fakes. The tunnel itself is in the Devices plugin (devices/ports.ts).', options: [{ value: 'on', label: 'Dev servers only' }, { value: 'any', label: 'Any port' }, { value: 'off', label: 'Off' }], default: 'off' },
    { key: 'terminalBrowserShim', kind: 'select', label: 'Pages a terminal command opens become tabs (unverified)', desc: 'Off (default): a command that opens a page does what it did before. On: terminals on a Linux server or on a linked computer get a BROWSER command that opens the page as a tab here (T3 does this on Linux and remote hosts). New terminals only; macOS terminals keep their own open.', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }], default: 'off' },
    { key: 'phoneWatch', kind: 'toggle', label: 'Let a paired phone watch Bot browsers', desc: 'Off (default): only this computer sees a Bot\'s browser. On: a paired iPhone may watch it, one picture a second, read only (it can show a page you are signed in to). Not verified on a device yet.', default: false },
    { key: 'phoneControl', kind: 'toggle', label: 'Let a paired phone take control of Bot browsers', desc: 'Off (default): a watching phone cannot click, type, answer dialogs or send files. On: it can, after it takes control of the browser (the Bot stops while it holds). Needs the setting above. Not verified on a device yet.', default: false },
    { key: 'remoteSessionUrl', kind: 'text', label: 'Address other computers use to reach this server', desc: "Empty (default): a coding session that runs on another computer has no browser tool. Set it (a Tailscale or https address of this server, like http://100.99.2.50:4000) and that session's claude gets this Bot's browser through the server, with every call still asking you as usual. Not verified on a second computer yet.", default: '' },
    { key: 'idleMinutes', kind: 'select', label: 'Close after idle (minutes)', options: opt('5', '15', '60', '240'), default: '15' },
    { key: 'maxBrowsers', kind: 'select', label: 'Browsers at once', desc: 'The least recently used one closes when this many are open.', options: opt('1', '2', '3', '4'), default: '2' },
  ] },
  // Once per Bot: the Chrome extension tool is gone, so a Bot that had it browses here instead. A later disable sticks (the old id is gone from its list).
  collections: ['boathouse_browser_prefs', 'boathouse_browser_vault'],
  // Passwords the owner copied to a Bot are never in anything the model reads: this takes them out of every tool result (vault.ts).
  scrubToolResult: (ctx, agent, _tool, text) => scrubPasswords(ctx, agent.id, text),
  migrate: (ctx) => {
    if (ctx.settings.pluginSetting(B.ID, 'backend') === 'headless') ctx.settings.put({ plugins: { [B.ID]: { backend: 'cloud' } } } as never, 'owner') // the old "Hidden Chromium only" is cloud mode
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins?.includes('chromectl')) ctx.agents.update(a.id, { plugins: [...new Set([...a.plugins.filter((i) => i !== 'chromectl'), B.ID])] })
  },
  // One short line per turn: the Bot's own tabs and the owner's open tabs (titles and hosts only).
  context: (ctx, agent) => tabContext(ctx, agent.id),
  // A turn ending ends every tab the owner handed over for it; a tab taken back, closed or moved off the site is forgotten by the session.
  // It also puts the Bot's tabs back to the owner's own size and colour scheme (main), and drops its upload copies older than an hour (a fresh one may still wait for a form submit).
  turnDone: (ctx, e) => { pruneUploads(ctx.cfg.dataRoot, e.agentId); if (relayOf(ctx).connected()) void relayOf(ctx).call(e.agentId, 'Boathouse.releaseAll').catch(() => {}) },
  start(ctx) {
    sweepUploads(ctx.cfg.dataRoot) // copies staged before a restart
    relayOf(ctx).preferred = () => preferredDevice(ctx)?.id
    B.browsersOf(ctx).prepare = (s) => { if (!s.l.desktop) s.beforeRead = (targetId) => fillSignIn(ctx, s, targetId) } // the sign-in fill, for browsers this server runs
    relayOf(ctx).onOwnerInput = (agentId, targetId) => {
      ownerInput(ctx, agentId, targetId)
      const s = B.browsersOf(ctx).sessions.get(agentId)
      if (s) s.lastUsed = Date.now() // the owner is using this browser: the idle sweep and the browser cap must not take it
    }
    relayOf(ctx).onRevoked = (agentId, targetId) => {
      const s = B.browsersOf(ctx).sessions.get(agentId)
      release(ctx, targetId)
      if (!s) return
      s.sids.delete(targetId); if (s.snap?.targetId === targetId) s.snap = undefined; if (s.current === targetId) s.current = undefined
    }
    const t = setInterval(() => B.browsersOf(ctx).sweep(B.limits(ctx).idleMs, (id) => busyHeld(ctx, id)), 60_000)
    t.unref()
    return () => { clearInterval(t); B.browsersOf(ctx).closeAll(); relayOf(ctx).close() }
  },
  halt: (ctx) => { clearGrants(); return B.browsersOf(ctx).closeAll() },
  // Stop on a Bot ends its run, not the pages: in the app they are tabs the owner sees and may take over (Stop leaves the tab yours). A headless Chromium has nothing to show, so it still closes.
  haltAgent: (ctx, id) => {
    sweepUploads(ctx.cfg.dataRoot, id)
    if (relayOf(ctx).connected()) void relayOf(ctx).call(id, 'Boathouse.releaseAll').catch(() => {}) // Stop also ends any tab the owner handed over
    return B.browsersOf(ctx).sessions.get(id)?.l.desktop ? 0 : B.browsersOf(ctx).close(id) ? 1 : 0
  },
  onAgentDelete: (ctx, id) => { sweepUploads(ctx.cfg.dataRoot, id); releaseAll(ctx, id); disposeView(ctx, id); disposePeek(ctx, id); B.browsersOf(ctx).close(id); B.removeProfile(ctx, id); dropBotPrefs(ctx, id); dropAllPasswords(ctx, id) },
  inbox: {
    async act(ctx, item, action) {
      const id = item.agentId
      if (item.id.startsWith(ASK_PREFIX)) return answer(ctx, item.id, action.id)
      if (action.id === 'done') { if (!doneAsk(ctx, id)) handBack(ctx, id) }
      else if (action.id === OFFER_ACTION) await useLogin(ctx, id)
      else if (action.id === 'skip' || action.id === 'cancel') skipAsk(ctx, id) // 'cancel': a card posted before Skip existed
      else throw new HttpError(400, 'Unknown action')
    },
  },
  upgrades: (ctx) => [...viewUpgrades(ctx), ...peekUpgrades(ctx), ...relayUpgrades(ctx)],
  routes(app, ctx) {
    phonePeekRoutes(app, ctx) // registered first: a paired phone's read-only watch; the rest of the prefix stays owner only
    app.use('/api/boathouse-browser/*', ownerOnly)
    const bot = (id: string) => { const a = ctx.agents.get(id); if (a?.kind !== 'bot') throw new HttpError(404, 'No such Bot'); return a }
    const live = (id: string) => { const s = B.browsersOf(ctx).sessions.get(id); if (!s) throw new HttpError(404, "That Bot's browser is not running"); return s }
    const scan = () => ctx.settings.pluginSetting(B.ID, 'serverDiscovery') === 'off' ? [] : listServers({ ownPort: ctx.cfg.port })
    // One-time Chromium download for a server computer with no Chrome (`tabs browser setup`).
    app.get('/api/boathouse-browser/setup', (c) => c.json(setupState(ctx)))
    app.post('/api/boathouse-browser/setup', (c) => c.json(startSetup(ctx)))
    app.get('/api/boathouse-browser/servers', (c) => c.json({ servers: withCwd(scan()) }))
    app.post('/api/boathouse-browser/servers/stop', async (c) => {
      const b = z.object({ pid: z.number().int().positive(), port: z.number().int().positive() }).parse(await c.req.json())
      const r = stopServer(b.pid, b.port, { servers: scan() })
      if (!r.ok) throw new HttpError(409, r.reason)
      return c.json({ ok: true })
    })
    app.get('/api/boathouse-browser/status', async (c) => c.json({ browsers: await Promise.all([...B.browsersOf(ctx).sessions.values()].map(async (s) => ({
      agentId: s.agentId, name: ctx.agents.get(s.agentId)?.name ?? '', held: controlFor(ctx).active(s.agentId) || heldTabs(ctx, s.agentId).length > 0, url: (await B.pages(s).catch(() => []))[0]?.url ?? '', startedAt: s.startedAt }))) }))
    // A Bot's tab asked for the camera, microphone or location (desktop main holds the request): an approval card in that Bot's chat, allow-once or deny. Anything else is a deny.
    app.post('/api/boathouse-browser/permission', async (c) => c.json({ allow: await askPermission(ctx, bot, PermissionBody.parse(await c.req.json().catch(() => ({}))), c.req.raw.signal) }))
    // A Bot's page offered a file (desktop main holds the download): an approval card in that Bot's chat, save or deny. Anything else is a deny.
    app.post('/api/boathouse-browser/download', async (c) => c.json({ allow: await askDownload(ctx, bot, DownloadBody.parse(await c.req.json().catch(() => ({}))), c.req.raw.signal) }))
    app.post('/api/boathouse-browser/:id/control', async (c) => {
      const id = bot(c.req.param('id')).id
      const { on, note, tab } = z.object({ on: z.boolean(), note: z.string().max(500).optional(), tab: z.string().max(64).optional() }).parse(await c.req.json())
      const s = live(id)
      const at = tab ?? s.current // the tab the owner means; a hold with none known is Bot-wide
      if (on) {
        take(ctx, id, at)
        const tab = (await B.tabOf(s, at)).targetId
        if (s.l.desktop) void relayOf(ctx).call(id, 'Boathouse.resetView', { targetId: tab }).catch(() => undefined) // the owner takes it at its own size and colours, not the Bot's resize
        await B.bringToFront(s, tab)
      } else handBack(ctx, id, note, at)
      ctx.audit.log('browser_control', id, { agentId: id, on })
      pokeAll(ctx)
      return c.json({ held: holds(ctx, id, at) })
    })
    // The page card's and tab bar's answers to a waiting handoff. A stale or repeated press is not an error: `ok` false.
    app.post('/api/boathouse-browser/:id/ask', async (c) => {
      const id = bot(c.req.param('id')).id
      const { ask, action } = z.object({ ask: z.string().max(64), action: z.enum(['done', 'skip', 'login']) }).parse(await c.req.json().catch(() => ({})))
      let ok = false
      if (action === 'done') ok = doneAsk(ctx, id, ask)
      else if (action === 'skip') ok = skipAsk(ctx, id, ask)
      else if (asksOf(ctx, id).some((a) => a.id === ask && a.login)) { await useLogin(ctx, id); ok = true }
      pokeAll(ctx)
      return c.json({ ok })
    })
    // The Browser tab's "Start browser": opens the Bot's browser (optionally on a public page the owner typed; the guard proxy still applies).
    app.post('/api/boathouse-browser/:id/open', async (c) => {
      const id = bot(c.req.param('id')).id
      const { url } = z.object({ url: z.string().max(2048).optional() }).parse(await c.req.json().catch(() => ({})))
      const s = await B.browsersOf(ctx).get(ctx, id)
      if (url) { const u = await checkUrl(url).catch((e: Error) => { throw new HttpError(400, e.message) }); const t = await B.tabOf(s); s.snap = undefined; void B.go(s, t.targetId, u.href).catch(() => undefined) } // not awaited: a slow or unreachable site must not hold the request
      pokeAll(ctx)
      return c.json({ ok: true })
    })
    // The Bot's Details > Logins: the sites it may use your login on (no values), what you could share, and Share / Revoke. Owner only (the whole prefix).
    app.get('/api/boathouse-browser/:id/logins', async (c) => c.json({ logins: await ctx.plugins.call('chromeimport', 'loginsOf', bot(c.req.param('id')).id) }))
    app.get('/api/boathouse-browser/:id/login-sites', async (c) => c.json({ sites: await shareable(ctx, bot(c.req.param('id')).id) }))
    app.post('/api/boathouse-browser/:id/logins', async (c) => {
      const { site } = z.object({ site: z.string().min(1).max(253) }).parse(await c.req.json().catch(() => ({})))
      await shareSite(ctx, bot(c.req.param('id')).id, site)
      return c.json({ ok: true })
    })
    app.delete('/api/boathouse-browser/:id/logins/:site', async (c) => c.json({ status: await ctx.plugins.call('chromeimport', 'revokeSite', bot(c.req.param('id')).id, decodeURIComponent(c.req.param('site'))) }))
    // Where this Bot's browser runs: its own pick over the global default. A running browser keeps going until it stops, unless nobody is using it (then it restarts where asked).
    app.get('/api/boathouse-browser/:id/backend', (c) => { const id = bot(c.req.param('id')).id; return c.json({ backend: overrideOf(ctx, id) ?? null, effective: backendOf(ctx, id), global: globalBackend(ctx), running: B.browsersOf(ctx).sessions.has(id) ? (B.browsersOf(ctx).sessions.get(id)!.l.desktop ? 'app' : 'cloud') : null, appConnected: relayOf(ctx).connected() }) })
    app.put('/api/boathouse-browser/:id/backend', async (c) => {
      const id = bot(c.req.param('id')).id
      const { backend } = z.object({ backend: z.union([z.enum(['auto', 'app', 'cloud']), z.null()]) }).parse(await c.req.json().catch(() => ({})))
      setOverride(ctx, id, backend)
      const s = B.browsersOf(ctx).sessions.get(id)
      const moved = !!s && !s.busy && !busyHeld(ctx, id) && !heldTabs(ctx, id).length && (backendOf(ctx, id) === 'cloud' ? !!s.l.desktop : backendOf(ctx, id) === 'app' && !s.l.desktop) && B.browsersOf(ctx).close(id)
      ctx.audit.log('browser_backend', id, { agentId: id, backend: backend ?? 'default' })
      pokeAll(ctx)
      return c.json({ backend, effective: backendOf(ctx, id), restarted: moved })
    })
    // The computers whose apps are connected (names only) and which one Bot tabs open on.
    app.get('/api/boathouse-browser/devices', (c) => { const pref = preferredDevice(ctx), list = relayOf(ctx).devices().sort((a, b) => b.activeAt - a.activeAt); return c.json({ devices: list.map((d) => ({ id: d.id, name: d.name || 'Computer', activeAt: d.activeAt })), preferred: pref ? { id: pref.id, name: pref.name || list.find((d) => d.id === pref.id)?.name || 'Computer', connected: list.some((d) => d.id === pref.id) } : null }) })
    app.put('/api/boathouse-browser/relay-device', async (c) => {
      const { device } = z.object({ device: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).nullable() }).parse(await c.req.json().catch(() => ({})))
      const known = device ? relayOf(ctx).devices().find((d) => d.id === device) : undefined
      if (device && !known) throw new HttpError(409, 'That computer is not connected right now.')
      setPreferredDevice(ctx, known ? { id: known.id, name: known.name } : null)
      ctx.audit.log('browser_relay_device', undefined, { device: known ? known.name : 'most recent' })
      return c.json({ ok: true })
    })
    // Copy logins from the owner's Chrome import (the Tabs app on their computer sends them on their click) to Bots, and take them back. Owner only (the whole prefix); no Bot tool reaches any of this.
    app.post('/api/boathouse-browser/logins/copy', async (c) => c.json(await copyLogins(ctx, CopyBody.parse(await c.req.json().catch(() => ({}))))))
    app.get('/api/boathouse-browser/logins/copied', async (c) => c.json({ logins: await copiedLogins(ctx) }))
    app.post('/api/boathouse-browser/logins/sign-out-all', async (c) => c.json(await signOutEverywhere(ctx)))
    app.delete('/api/boathouse-browser/:id/copied/:site', async (c) => c.json({ status: await signOutSite(ctx, bot(c.req.param('id')).id, decodeURIComponent(c.req.param('site'))) }))
    app.post('/api/boathouse-browser/:id/show', async (c) => { const s = live(bot(c.req.param('id')).id); await B.bringToFront(s, (await B.tabOf(s)).targetId); return c.json({ ok: true }) })
    app.post('/api/boathouse-browser/:id/stop', (c) => c.json({ closed: B.browsersOf(ctx).close(bot(c.req.param('id')).id) }))
  },
}
export default boathouseBrowser
