#!/usr/bin/env node
// Native-Mac screenshots of Tabs: real window captures (screencapture -l <CGWindowID>) of one isolated Tabs app.
// usage: node capture.mjs --worktree <dir> --port <46100-46149> --data-root <$TMPDIR/nm-capture-X/data> --out <shots dir>
//          [--site-port 46150-46199] [--only id,id] [--variants glass-light,glass-dark,solid-light,solid-dark] [--label before]
// Needs packages/desktop/out built (tools/build.sh). Starts its own server (fake provider) and Electron app, seeds them, captures, kills only its own PIDs,
// and deletes the folder that holds --data-root (it must be named nm-capture-*). Never touches port 4000 or ~/.boathouse.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, appendFileSync, statSync } from 'node:fs'
import { dirname, join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d }
const has = (k) => process.argv.includes('--' + k)
const eq = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : undefined } // --flag=value form
const HELP = `capture.mjs: real window captures of one isolated Tabs app (own server, fake provider, own data root; never port 4000 or ~/.boathouse).

Required
  --worktree <dir>        checkout with packages/desktop/out built (tools/build.sh)
  --port <n>              server port, 46100-46149 or 49000-49099
  --data-root <dir>       must sit in a folder named nm-capture-* (the folder is deleted at the end; NM_KEEP=1 keeps it)
  --out <dir>             where PNGs, manifest.jsonl and the probe files go
Selection
  --site-port <n>         static site for the browser tabs, 46150-46199 or 49000-49099 (default port+60)
  --only id,id            surfaces to capture (all when omitted)
  --variants a,b          glass-light,glass-dark,solid-light,solid-dark (default all four)
  --append 1              add to an earlier run's manifest
  --label <text>          free label recorded in the manifest
Window state and probes (NM-066)
  --force-key=true|false  sets html[data-force-key] on every page load; every shot records the value it saw
  --hover <selector>      before each shot, move the pointer over the selector (sendInputEvent) and wait
  --hover-ms <n>          wait after the pointer move (default 1100)
  --first-frame           at the end, recreate the window and capturePage() 50 ms after ready-to-show -> first-frame.png
  --system-appearance light|dark   spike: launch with the -AppleInterfaceStyle argument-domain default; records whether nativeTheme.shouldUseDarkColors followed it
  --selection-probe       select the first visible message text before each shot; records the ::selection colours
  --idle-probe            3 s after each shot's reach, count the running animations; records the count and names
  --menu-dump             write menu.json: the application menu, and every template passed to Menu.buildFromTemplate during the run (the popup menus)
  --reduce-transparency   emulate prefers-reduced-transparency: reduce (Emulation.setEmulatedMedia through webContents.debugger, own window only)
  --force-pressure        answer GET /api/health/pressure with a made-up "Low on memory" notice (page.route) and record the notice/sidebar boxes in each manifest entry (boxes)
  --increase-contrast     emulate prefers-contrast: more (same way)
  --appkit-sizes          compile and run tools/hig-measure/ctl.swift (sizes by fittingSize and drawn pixels by cacheDisplay) -> appkit-sizes.txt; with --only appkit-sizes nothing else runs
  --style-probe           after each shot, record computed style facts (body font, --font/--accent/--link/--sys-* values, loaded font faces, control heights, focus ring) in the manifest
  --system-colors         write system-colors.json: every systemPreferences.getColor name with its raw value and whether it carries an alpha, plus the accent defaults
  --nmc-spikes            NM-C spikes -> nmc-spikes.json: menu template with ids and flags, label write-back, state-driven Close label, text-replacement read, NSWindowAllowsAutomaticTabbing read-back, insertText undo grouping; with --only nmc-spikes nothing else runs
  --nmd1-spikes           NM-D1 spikes -> nmd1-spikes.json: title-bar double click (synthetic mouseDown pair), traffic-light origin, pinch zoom on the main window; with --only nmd1-spikes nothing else runs
  --a2-probe              NM-A2 probes -> nma2-probe.json: the 12/24-hour user defaults and system languages, the sidebar time strings, html.inactive / data-force-key, the computed selection colours of the active row, and the backdrop-filter of every element that has one (run with --reduce-transparency to see them all none)
  --cold-start            at the end, quit the app and launch it again on the same data with the system appearance forced to --system-appearance (default dark); samples nativeTheme and the first window's background every 80 ms for 2 s -> cold-start.json (NM-019: a Light theme on a dark Mac)
  --check-errors          exit 3 when any surface showed an error boundary ("This could not be shown") or a React error in the console (always recorded in the manifest)
  --help                  this text
`
if (has('help') || has('h')) { console.log(HELP); process.exit(0) }
const FORCE_KEY = eq('force-key'), HOVER = arg('hover', ''), HOVER_MS = Number(arg('hover-ms', 1100)), SYS_APPEARANCE = arg('system-appearance', '')
const FORCE_PRESSURE = has('force-pressure')
const FIRST_FRAME = has('first-frame'), SEL_PROBE = has('selection-probe'), IDLE_PROBE = has('idle-probe'), MENU_DUMP = has('menu-dump'), STYLE_PROBE = has('style-probe'), SYS_COLORS = has('system-colors'), A2_PROBE = has('a2-probe')
const SIZE = (arg('size', '1600x1000').match(/^(\d+)x(\d+)$/) ?? [null, 1600, 1000]).slice(1).map(Number) // NM-S1 round 2: --size 760x480 shoots the main surfaces at the smallest window the app allows
const SECONDARY_ALL = has('secondary-all') // NM-S1 round 2: run the secondary surfaces (palette, confirm-delete-bot, toast ...) in the solid variants too
const COLD_START = has('cold-start'), NMC_SPIKES = has('nmc-spikes'), NMD1_SPIKES = has('nmd1-spikes')
const REDUCE_TRANSPARENCY = has('reduce-transparency'), INCREASE_CONTRAST = has('increase-contrast'), APPKIT = has('appkit-sizes'), CHECK_ERRORS = has('check-errors')
if (FORCE_KEY !== undefined && !['true', 'false'].includes(FORCE_KEY)) { console.error('--force-key=true|false'); process.exit(2) }
if (SYS_APPEARANCE && !['light', 'dark'].includes(SYS_APPEARANCE)) { console.error('--system-appearance light|dark'); process.exit(2) }
const WT = resolve(arg('worktree', '')), PORT = Number(arg('port', 0)), DATA = resolve(arg('data-root', '')), OUT = resolve(arg('out', ''))
const SITE_PORT = Number(arg('site-port', PORT + 60)), ONLY = arg('only', '') ? arg('only').split(',') : null
const okPort = (n, lo, hi) => (n >= lo && n <= hi) || (n >= 49000 && n <= 49099)
const VARIANTS = (arg('variants', 'glass-light,glass-dark,solid-light,solid-dark')).split(',')
if (!WT || !okPort(PORT, 46100, 46149) || !DATA || !OUT) { console.error('need --worktree, --port 46100-46149 or 49000-49099, --data-root, --out (see --help)'); process.exit(2) }
if (!okPort(SITE_PORT, 46150, 46199) || SITE_PORT === PORT) { console.error('--site-port must be 46150-46199 or 49000-49099, and not --port'); process.exit(2) }
const ROOT = dirname(DATA)
if (!basename(ROOT).startsWith('nm-capture-')) { console.error('the folder holding --data-root must be named nm-capture-*'); process.exit(2) }
mkdirSync(DATA, { recursive: true }); mkdirSync(OUT, { recursive: true })
const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(WT, 'packages/desktop'), serverDir = join(WT, 'packages/server')
const { _electron: electron } = createRequire(join(desktopDir, 'package.json'))('@playwright/test')
const MANIFEST = join(OUT, 'manifest.jsonl')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- isolated environment ----------
const env = {
  ...process.env, PORT: String(PORT), BOATHOUSE_DATA_ROOT: DATA, BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_NO_FOCUS: '1', BOATHOUSE_FAKE_PROVIDER: '1',
  BOATHOUSE_E2E_VIBRANCY_ACTIVE: '1', // vibrancy stays "active" (not the grey inactive look) although the window is never focused
  BOATHOUSE_BROWSER_TEST_LOOPBACK: '1', BOATHOUSE_CODE_MEM_LEVEL: '100', BOATHOUSE_CANVAS_KIT: join(desktopDir, 'out/canvas-kit/runtime.js'),
  BOATHOUSE_CHROME_ROOT: join(desktopDir, 'e2e/chrome-fixture'), ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake',
  BOATHOUSE_CODEX_BIN: join(serverDir, 'src/plugins/codex-cli/fakecodex.mjs'), BOATHOUSE_CODEX_HOME: join(ROOT, 'codex-home'),
  CODEX_HOME: join(ROOT, 'import/.codex'), CLAUDE_CONFIG_DIR: join(ROOT, 'import/.claude'), BOATHOUSE_CURSOR_BIN: join(serverDir, 'src/plugins/cursor-cli/fakecursor.mjs'), BOATHOUSE_CURSOR_HOME: join(ROOT, 'cursor-home'),
  BOATHOUSE_FAKE_SCRIPT: join(ROOT, 'fake-script.json'),
}
for (const d of ['codex-home', 'import/.codex', 'import/.claude', 'cursor-home']) mkdirSync(join(ROOT, d), { recursive: true })
writeFileSync(env.BOATHOUSE_FAKE_SCRIPT, '{}')

const LONG = `## Quarterly review

Here is the summary you asked for. The **short version**: revenue is up, costs are flat, and one vendor needs attention.

### What changed

- Revenue grew *12%* quarter over quarter
- Support tickets fell from 412 to 288
- The \`billing-sync\` job failed twice in March

### Numbers

| Region | Q1 | Q2 | Change |
|---|---:|---:|---:|
| North | 1,240 | 1,410 | +13.7% |
| South | 980 | 1,015 | +3.6% |
| West | 1,610 | 1,822 | +13.2% |

### Fix for the failing job

\`\`\`ts
export async function syncBilling(since: Date): Promise<number> {
  const rows = await db.invoices.where('updatedAt', '>', since).all()
  for (const r of rows) await ledger.upsert(r.id, r.total)
  return rows.length
}
\`\`\`

> The retry in \`ledger.upsert\` is what hides the second failure; log it before you add more retries.

1. Ship the logging change
2. Re-run March
3. Compare with the table above
`
const SCRIPT = {
  nmlong: { match: 'nmlong', tool: 'x', input: {}, reply: LONG },
  nmtool: { match: 'nmtool', tool: 'file_create', input: { path: 'notes/quarterly-summary.md', text: '# Quarterly summary\n\nRevenue up 12%.\n' } },
  nmerr: { match: 'nmerr', tool: 'x', input: {}, failWith: 'The model service answered 529: overloaded. Nothing was lost; try again in a moment.' },
  nmapprove: { match: 'nmapprove', tool: 'box_write_file', input: { path: 'report.txt', content: 'Quarterly numbers' } },
}

// ---------- server ----------
const kids = []
let server, app, page, site
const authH = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })
let TOKEN = ''
const api = async (method, path, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: authH(TOKEN), body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  return r.json().catch(() => ({}))
}
async function startServer() {
  const guard = join(desktopDir, 'e2e/dieWithParent.mjs')
  server = spawn('node', ['--import', guard, '--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env })
  kids.push(server.pid)
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) break } catch { /* */ } await sleep(500); if (i === 119) throw new Error('server did not start') }
  TOKEN = JSON.parse(readFileSync(join(DATA, 'server.json'), 'utf8')).token
}

// ---------- window capture ----------
let winId = 0
async function windowId() {
  const s = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick') && x.isVisible())?.getMediaSourceId())
  return Number(String(s).split(':')[1])
}
const meta = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick') && x.isVisible()); return { b: w.getBounds(), focused: w.isFocused() } })
async function setSize(w, h) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick')); win.setMinimumSize(300, 300); win.setContentSize(w, h); win.center() }, [w, h])
  await sleep(500)
}
let currentSize = 'wide'
function record(m) { appendFileSync(MANIFEST, JSON.stringify(m) + '\n') }
// ---------- NM-066 probes ----------
const consoleErrors = [] // every console error of the page, newest last; a shot reports the ones raised since it began
const problems = [] // surfaces that showed an error boundary or a React error
async function hoverOver(sel) {
  const bb = await page.locator(sel).first().boundingBox({ timeout: 3000 }).catch(() => null)
  if (!bb) return `hover target not found: ${sel}`
  await app.evaluate(({ BrowserWindow }, [x, y]) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); w.webContents.sendInputEvent({ type: 'mouseMove', x, y }) }, [Math.round(bb.x + bb.width / 2), Math.round(bb.y + bb.height / 2)])
  await sleep(HOVER_MS)
  return null
}
const WHEEL = arg('wheel-scroll', ''), CURSOR_PROBE = has('cursor-probe')
const SCROLL_INTO = arg('scroll-into', '') // NM-S2 round 3: scroll this selector into view (scrollIntoView, block start) before the shot, e.g. a diff hunk at 760x480
const moveTo = (x, y) => app.evaluate(({ BrowserWindow }, [x, y]) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); w.webContents.sendInputEvent({ type: 'mouseMove', x, y }) }, [Math.round(x), Math.round(y)])
async function wheelScroll(sel) {
  if (sel === 'site') { // the local site page in the browser tab is its own web contents: send the wheel to it
    const r = await app.evaluate(async ({ webContents }, port) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(`127.0.0.1:${port}`) && !w.isDestroyed())
      if (!wc) return { error: 'no site web contents' }
      const [w, h] = await wc.executeJavaScript('[innerWidth, innerHeight]')
      wc.sendInputEvent({ type: 'mouseMove', x: w / 2, y: h / 2 })
      wc.sendInputEvent({ type: 'mouseWheel', x: w / 2, y: h / 2, deltaX: 0, deltaY: -240, canScroll: true })
      await new Promise((r) => setTimeout(r, 250))
      return { url: wc.getURL(), scrollY: await wc.executeJavaScript('scrollY'), height: await wc.executeJavaScript('document.documentElement.scrollHeight') }
    }, SITE_PORT)
    return r
  }
  const bb = await page.locator(sel).first().boundingBox({ timeout: 3000 }).catch(() => null)
  if (!bb) return { error: `not found: ${sel}` }
  const x = bb.x + bb.width / 2, y = bb.y + Math.min(bb.height / 2, 200)
  await moveTo(x, y)
  const before = await page.evaluate(([x, y]) => { let e = document.elementFromPoint(x, y); while (e && e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight) e = e.parentElement; return e ? { tag: e.tagName, cls: String(e.className).slice(0, 60), sl: e.scrollLeft, st: e.scrollTop, sw: e.scrollWidth, cw: e.clientWidth } : null }, [x, y])
  await app.evaluate(({ BrowserWindow }, [x, y]) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); w.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: -120, deltaY: -60, canScroll: true }) }, [Math.round(x), Math.round(y)])
  await sleep(250) // the overlay bar fades after about a second
  const after = await page.evaluate(([x, y]) => { let e = document.elementFromPoint(x, y); while (e && e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight) e = e.parentElement; return e ? { cls: String(e.className).slice(0, 60), sl: e.scrollLeft, st: e.scrollTop } : null }, [x, y])
  return { before, after }
}
async function cursorProbe() {
  const targets = { button: 'button.btn, .btn, button', 'sidebar row': '.rail-row, .rail-bot', tab: '[role="tab"], .bs-tab, .tab', 'menu item': '[role="menuitem"], .ui-menu-item', 'markdown link': '#nm-probe-link' }
  targets.button = 'button:has-text("Approve"), button:has-text("Act on its own"), button.btn'
  const out = {}
  for (const [name, sel] of Object.entries(targets)) {
    if (name === 'menu item') { // open a menu first: the first menu button on the page
      await page.locator('.rail-row').first().click({ button: 'right', timeout: 1500 }).catch(() => {}); await sleep(500)
      if (!(await page.locator(sel).count())) await page.locator('[aria-haspopup="menu"]:not(.ui-menu-item), .mp-trigger, [data-testid="composer-plus"]').first().click({ timeout: 1500 }).catch(() => {}); await sleep(400)
    }
    if (name === 'markdown link') { // the seeded transcript has no link: put one in a real .md block (the app's own CSS decides its cursor)
      await page.evaluate(() => { const d = document.createElement('div'); d.className = 'md'; d.style.cssText = 'position:fixed;left:40px;bottom:40px;z-index:99999;background:#fff;padding:8px'; d.innerHTML = '<a id="nm-probe-link" href="https://example.invalid/">a markdown link</a>'; document.body.appendChild(d) })
    }
    const bb = await page.locator(sel).first().boundingBox({ timeout: 800 }).catch(() => null)
    if (name === 'menu item' && !bb) await page.keyboard.press('Escape').catch(() => {})
    if (!bb) { out[name] = { found: false }; continue }
    await moveTo(bb.x + bb.width / 2, bb.y + bb.height / 2); await sleep(150)
    out[name] = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? { el: e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 40), cursor: getComputedStyle(e).cursor } : null }, [bb.x + bb.width / 2, bb.y + bb.height / 2])
  }
  return out
}
async function selectionProbe() {
  return page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-selection-probe], .assistant .md p, .md p, .transcript p')].find((e) => e.getClientRects().length)
    if (!el) return { selected: false }
    const r = document.createRange(); r.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r)
    const cs = getComputedStyle(el, '::selection')
    return { selected: true, text: String(sel).slice(0, 40), bg: cs.backgroundColor, color: cs.color }
  })
}
async function idleProbe() {
  let max = 0; const names = new Set()
  for (let i = 0; i < 6; i++) {
    const r = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName ?? a.transitionProperty ?? a.constructor.name))
    max = Math.max(max, r.length); r.forEach((n) => names.add(n)); await sleep(500)
  }
  return { running: max, names: [...names].slice(0, 20), seconds: 3 }
}
const forceKeySeen = () => page.evaluate(() => document.documentElement.dataset.forceKey ?? null).catch(() => null)
async function checkSurface(id, variant, since) {
  const boundary = await page.getByText('This could not be shown').count().catch(() => 0)
  const errs = consoleErrors.slice(since).filter((t) => /Minified React error|React error|Maximum update depth|Uncaught|The above error occurred|Error boundary|getSnapshot/i.test(t))
  if (boundary || errs.length) { problems.push({ id, variant, boundary, errs }); console.log('PROBLEM', id, variant, boundary ? 'error boundary' : '', errs[0] ?? '') }
  return { errorBoundary: boundary > 0, reactErrors: errs.length }
}
/** One surface in one variant. `reach` navigates there. method: native (screencapture -l) or page (page.screenshot fallback). */
async function shot(id, variant, what, reach, { keepToasts } = {}) {
  const file = `${id}__${variant}.png`, path = join(OUT, file)
  try {
    if (!keepToasts) await page.getByRole('button', { name: 'Dismiss', exact: true }).first().click({ timeout: 600 }).catch(() => {})
    const errFrom = consoleErrors.length
    await reach?.()
    await sleep(700)
    if (!keepToasts) await page.getByRole('button', { name: 'Dismiss', exact: true }).first().click({ timeout: 600 }).catch(() => {})
    const probes = {}
    if (HOVER) { const miss = await hoverOver(HOVER); probes.hover = miss ?? HOVER }
    if (SCROLL_INTO) { probes.scrollInto = await page.evaluate((s) => { const e = document.querySelector(s); if (!e) return { error: 'not found: ' + s }; e.scrollIntoView({ block: 'start' }); const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), innerHeight } }, SCROLL_INTO); await sleep(300) }
    if (WHEEL) probes.wheel =await wheelScroll(WHEEL) // NM-S2 round 2: a wheel event over the selector, so the overlay scroller is on screen in the shot
    if (CURSOR_PROBE) probes.cursors = await cursorProbe() // NM-S2 round 2: pointer really moved over each target, computed cursor of the element under it
    if (SEL_PROBE) probes.selection = await selectionProbe()
    if (IDLE_PROBE) probes.idle = await idleProbe()
    if (STYLE_PROBE) probes.style = await styleProbe()
    if (FORCE_PRESSURE) probes.boxes = await page.evaluate(() => { const b = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, right: Math.round(r.right * 10) / 10, scrollW: e.scrollWidth, clientW: e.clientWidth } }; return { win: [innerWidth, innerHeight], notice: b('[data-testid="host-pressure"]'), card: b('.hp-card'), sidebar: b('.rail') } })
    winId = await windowId()
    let method = 'native window capture (screencapture -x -o -l)'
    const r = spawnSync('screencapture', ['-x', '-o', '-l', String(winId), path])
    let bad = r.status !== 0 || !existsSync(path) || statSync(path).size < 4000
    if (bad) { method = 'page.screenshot (fallback: no native chrome or vibrancy)'; await page.screenshot({ path }) }
    const m = await meta()
    const chk = await checkSurface(id, variant, errFrom)
    record({ id, variant, file, what, method, status: 'ok', size: `${m.b.width}x${m.b.height}`, focused: m.focused, forceKey: await forceKeySeen(), ...chk, ...probes })
    console.log('ok', file, method.split(' ')[0])
    return true
  } catch (e) {
    const note = String(e).split('\n')[0].slice(0, 200)
    record({ id, variant, file: null, what, status: 'unreachable', note })
    console.log('UNREACHABLE', id, variant, note)
    mkdirSync(join(OUT, '_failed'), { recursive: true }); await page.screenshot({ path: join(OUT, '_failed', file) }).catch(() => {}) // diagnosis only
    await page.keyboard.press('Escape').catch(() => {})
    return false
  }
}
const wanted = (id) => !ONLY || ONLY.includes(id)

// ---------- UI helpers (selectors follow packages/desktop/e2e/stage.ts, settingsNav.ts) ----------
const rail = () => page.locator('.rail').first()
async function waitRail() { await page.locator('.rail').first().waitFor({ timeout: 30_000 }) }
async function reload() { await page.reload(); await waitRail(); await sleep(500) }
async function esc(n = 2) { for (let i = 0; i < n; i++) { await page.keyboard.press('Escape').catch(() => {}); await sleep(120) } }
async function openBot(name) {
  await esc(1)
  const row = page.locator('.rail-bot', { hasText: name }).first()
  if (await row.count()) { await row.click(); await sleep(500); return }
  await page.keyboard.press('Meta+k'); await page.locator('.palette input').fill(name); await sleep(300); await page.keyboard.press('Enter'); await sleep(600)
}
async function showChat() { if ((await page.locator('.chat-stage[data-narrow]').count()) && (await page.locator('.cs-chat').isHidden())) await page.locator('.top-rail [data-testid="chat-identity"]').click() }
async function stageOn(on) {
  const cur = (await page.locator('.chat-stage').getAttribute('data-stage')) === 'on'
  if (cur === on) return
  const b = page.locator(`.top-rail .tr-layout[data-layout-btn="${on ? 'split' : 'hidden'}"]`)
  if (await b.count()) await b.click({ timeout: 3000 }).catch(() => {}); else await page.keyboard.press('Meta+i')
  await sleep(600)
}
async function ensureApproval() {
  await showChat()
  const ap = page.getByRole('button', { name: /^Approve/ }).first()
  if (await ap.isVisible().catch(() => false)) return
  await send('nmapprove save the numbers to report.txt'); await ap.waitFor({ timeout: 25_000 }).catch(() => {}) // Escape (closing menus) denies a waiting card, so each variant raises it again
}
async function newTab() { const nt = page.getByTestId('newtab'); for (let i = 0; i < 6 && !(await nt.isVisible().catch(() => false)); i++) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Meta+t'); await sleep(800) } }
async function gotoUrl(url) {
  await newTab()
  const f = page.getByTestId('newtab').getByRole('combobox')
  await f.fill(url); await f.press('Delete').catch(() => {}); await sleep(200); await f.fill(url); await f.press('Enter'); await sleep(1800)
}
const composer = () => page.locator('.composer textarea:visible').first()
async function send(text) { const b = composer(); await b.fill(text); await b.press('Enter') }
async function idle(ms = 25_000) { await page.locator('.typing-row:visible').first().waitFor({ state: 'hidden', timeout: ms }).catch(() => {}) }
async function openSettings(label) {
  if (!(await page.locator('.settings-page').first().isVisible().catch(() => false))) await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav:visible, select[aria-label="Settings page"]:visible').first().waitFor({ timeout: 10_000 })
  const tab = page.locator('.set-nav').getByRole('tab', { name: label, exact: true })
  if (await tab.isVisible()) await tab.click(); else await page.getByLabel('Settings page', { exact: true }).selectOption({ label })
  await sleep(500)
}
async function closeSettings() { await esc(2); if (await page.locator('.settings-page').first().isVisible().catch(() => false)) { await page.locator('.rail-bot').first().click().catch(() => {}); await sleep(400) } }
async function setVariant(v) {
  const [mat, theme] = v.split('-')
  const s = await api('GET', '/api/settings')
  await api('PUT', '/api/settings', { ...s, theme, liquidGlass: mat === 'glass', glassOpacity: 80 })
  await reload(); await sleep(800)
}

// ---------- seeding ----------
const BOTS = [
  ['Atlas', '🧭', 'blue'], ['Juniper', '🌿', 'green'], ['Pixel', '🎨', 'purple'], ['Marlowe', '📚', 'orange'], ['Quill', '✒️', 'pink'],
]
const ids = {}
async function seed() {
  await api('POST', '/api/onboarding/complete')
  for (const [name, emoji, color] of BOTS) {
    const a = await api('POST', '/api/agents', { name })
    await api('PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'computer', 'genui'])], emoji, color }).catch(() => api('PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'computer'])] }))
    ids[name] = a.id
  }
  await api('POST', '/api/agents', { name: 'Blank' }).then((a) => { ids.Blank = a.id })
  await api('POST', '/api/crews', { memberIds: [ids.Juniper, ids.Pixel, ids.Marlowe], name: 'Launch crew' }).then((c) => { ids.crew = c.id ?? c.crew?.id }).catch((e) => console.log('crew', e.message))
  // recent messages so the sidebar rows have previews
  const talk = { Juniper: 'Can you remind me to water the plants on Friday?', Pixel: 'Draft three taglines for the spring launch page', Marlowe: 'Summarise the reading list for next week', Quill: 'Proofread this paragraph for tone' }
  for (const [n, t] of Object.entries(talk)) { await api('POST', '/api/sendPrompt', { agentId: ids[n], messageId: 'seed-' + n, text: t }).catch((e) => console.log('send', n, e.message)); await sleep(150) }
  await api('POST', '/api/files', { agentId: ids.Atlas, name: 'notes.md', text: '# Notes\n\n' + 'A line of text.\n\n'.repeat(12) }).catch(() => {})
  await api('POST', '/api/files', { agentId: ids.Atlas, name: 'plan.txt', text: 'Plain text plan.\n' }).catch(() => {})
}
async function seedAtlasChat() {
  writeFileSync(env.BOATHOUSE_FAKE_SCRIPT, JSON.stringify(SCRIPT))
  await openBot('Atlas'); await showChat()
  const att = join(ROOT, 'q2-report.pdf'); writeFileSync(att, '%PDF-1.4\n% fake report\n')
  const first = 'nmlong please summarise the quarter for me'
  await send(first); await page.locator('.assistant:visible .md').first().waitFor({ timeout: 30_000 }); await idle()
  await send('nmtool write the summary file'); await sleep(1500); await idle()
  const inp = page.locator('.composer input[type=file]').first()
  if (await inp.count()) { await inp.setInputFiles(att); await sleep(800); await send('Here is the Q2 report, compare it with the table'); await sleep(1500); await idle() }
  await send('nmerr try the vendor sync'); await sleep(2500); await idle(); await page.getByRole('button', { name: 'Dismiss' }).first().click({ timeout: 3000 }).catch(() => {}); await sleep(500)
  await send('nmapprove save the numbers to report.txt'); await page.getByRole('button', { name: /^Approve/ }).first().waitFor({ timeout: 25_000 }).catch(() => console.log('no approval card'))
}

// ---------- coding repo ----------
let REPO = ''
function makeRepo() {
  REPO = join(ROOT, 'repo'); mkdirSync(join(REPO, 'src'), { recursive: true })
  const g = (...a) => execFileSync('git', a, { cwd: REPO, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.test' } })
  g('init', '-q', '-b', 'main')
  writeFileSync(join(REPO, 'README.md'), '# Demo\n\nA throwaway repo.\n')
  writeFileSync(join(REPO, 'src/greet.ts'), "export function greet(name: string) {\n  return 'Hello, ' + name\n}\n")
  writeFileSync(join(REPO, 'src/math.ts'), 'export const add = (a: number, b: number) => a + b\n')
  g('add', '-A'); g('commit', '-q', '-m', 'init')
  // the session edits these in place (workspace: current)
  writeFileSync(join(REPO, 'src/greet.ts'), "export function greet(name: string, punctuation = '!') {\n  const who = name.trim() || 'friend'\n  return `Hello, ${who}${punctuation}`\n}\n")
  writeFileSync(join(REPO, 'src/math.ts'), 'export const add = (a: number, b: number) => a + b\nexport const sub = (a: number, b: number) => a - b\nexport const mul = (a: number, b: number) => a * b\n')
  writeFileSync(join(REPO, 'src/notes.md'), '# Notes\n\n- greet takes punctuation now\n- added sub and mul\n')
}
let codeSession = ''
async function startCoding() {
  makeRepo()
  const r = await api('POST', '/api/claude-code/sessions', { path: REPO, engine: 'codex', prompt: 'TODO add punctuation to greet and add sub and mul', workspace: 'current', mode: 'skip' })
  codeSession = r.id; console.log('coding session', codeSession)
  await sleep(4000)
}

// ---------- surfaces ----------
async function closeTabs() {
  for (let i = 0; i < 25; i++) {
    const b = page.locator('.top-rail').getByRole('button', { name: /^Close / }).first()
    if (!(await b.count())) break
    await b.click({ timeout: 2000 }).catch(() => {}); await sleep(150)
  }
  webTabsOpen = false
}
async function openCodeSession() {
  await esc(1); await closeTabs()
  await showChat().catch(() => {})
  await stageOn(true)
  // NM-S1 round 3: below 900 px the chat and the Stage take turns (Stage.tsx NARROW) and Split draws the chat over the Stage; ⌘O (Full) gives the Stage the whole window so the session is on screen at the 760x480 minimum
  if (SIZE[0] < 900) { await page.keyboard.press('Meta+o'); await sleep(900) }
  await newTab(); await page.getByTestId('ntp-start-coding').click(); await sleep(800)
  const row = page.getByTestId('sessions-panel').locator('[data-session]').first()
  await row.waitFor({ timeout: 10_000 }); await row.click(); await page.getByTestId('code-session').waitFor({ timeout: 10_000 }); await sleep(1500)
}
async function codingTab(name) { await page.getByTestId('code-session').getByRole('button', { name, exact: true }).first().click(); await sleep(1200) }

async function mainSurfaces(v) {
  // sidebar + chat (Atlas transcript with every card)
  if (wanted('chat-main')) await shot('chat-main', v, 'Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles', async () => { await esc(1); await openBot('Atlas'); await showChat(); await stageOn(false); await ensureApproval(); await page.locator('.transcript:visible').first().evaluate((e) => { e.scrollTop = e.scrollHeight }).catch(() => {}) })
  if (wanted('chrome-metrics')) { // NM-020: top-left 160 x 60 pt of the chat window, cropped (2x capture = 320 x 120 px, saved 3x nearest-neighbour = 960 x 360), plus where main says the lights are
    const ok = await shot('chrome-metrics', v, 'Top-left 160 x 60 pt of the window: traffic lights on the window row and the first sidebar row (cropped from a window capture)', async () => { await esc(1); await openBot('Atlas'); await showChat(); await stageOn(false) })
    if (ok) {
      const f = join(OUT, `chrome-metrics__${v}.png`)
      spawnSync('python3', ['-I', join(here, 'crop.py'), f, '0', '0', '320', '120', '3'])
      const bp = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); return w.getWindowButtonPosition?.() ?? null })
      const dom = await page.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }; const cs = getComputedStyle(document.documentElement); return { windowRow: r('.window-row'), topRail: r('.top-rail'), firstRailRow: r('.rail-bot, .rail-row, .rail-tile'), vars: Object.fromEntries(['--traffic-x', '--traffic-cy', '--traffic-w', '--traffic-inset', '--top-rail-cy', '--rail-w'].map((n) => [n, cs.getPropertyValue(n).trim()])) } })
      record({ id: 'chrome-metrics-probe', variant: v, buttonPosition: bp, dom }); writeFileSync(join(OUT, `chrome-metrics__${v}.json`), JSON.stringify({ buttonPosition: bp, dom }, null, 1))
    }
  }
  if (wanted('chat-main-top')) await shot('chat-main-top', v, 'Atlas chat scrolled to the top: first owner bubble and the long markdown reply (headings, table, code)', async () => { await page.locator('.transcript:visible').first().evaluate((e) => { e.scrollTop = 0 }).catch(() => {}) })
  if (wanted('composer')) await shot('composer', v, 'Composer with a multi-line draft focused, in the Atlas chat', async () => { await page.locator('.transcript:visible').first().evaluate((e) => { e.scrollTop = e.scrollHeight }).catch(() => {}); await composer().fill('A draft that runs\nover a few lines\nto show the composer growing'); await composer().focus() })
  await composer().fill('').catch(() => {})
  if (wanted('coding-session')) await shot('coding-session', v, 'Coding session (fake codex, throwaway git repo): timeline', async () => { await openCodeSession() })
  if (wanted('coding-diff')) await shot('coding-diff', v, 'Coding session, diff view of three changed files', async () => { await codingTab('Diff') })
  if (wanted('coding-files')) await shot('coding-files', v, 'Coding session, files view', async () => { await codingTab('Files') })
  if (wanted('coding-terminal')) await shot('coding-terminal', v, 'Coding session, Terminal view', async () => { await codingTab('Terminal'); await sleep(1200) })
  if (wanted('coding-sessions-list')) await shot('coding-sessions-list', v, 'Sessions list (Start coding session panel)', async () => { await esc(1); await newTab(); await page.getByTestId('ntp-start-coding').click(); await sleep(900) })
  if (wanted('browser')) await shot('browser', v, 'Browser area: three local tabs, bookmarks bar, omnibox focused', async () => { await browserReach(true) })
  if (wanted('stage-details')) await shot('stage-details', v, 'Stage panel (⌘I), Details segment', async () => { await esc(1); await openBot('Atlas'); await showChat(); await closeTabs(); await stageOn(true); await page.keyboard.press('Meta+Shift+i'); await sleep(900) })
  if (wanted('stage-library')) await shot('stage-library', v, 'Stage panel, Library segment', async () => { await newTab(); await page.getByTestId('ntp-more-library').click(); await sleep(900) })
  if (wanted('stage-computer')) await shot('stage-computer', v, 'Stage panel, Computer segment (/screen)', async () => { await showChat(); await composer().fill('/screen'); await composer().press('Enter'); await sleep(1500) })
  if (wanted('settings-general')) await shot('settings-general', v, 'Settings > General (modal route)', async () => { await esc(1); await openSettings('General') })
  // NM-S1 round 3: a real banner state. Settings > Labs shows its warn Banner until "Got it" is pressed (localStorage flag unset in a fresh profile); the shot is that real banner, nothing injected.
  if (wanted('settings-labs-banner')) await shot('settings-labs-banner', v, 'Settings > Labs with its warn Banner (text and a Got it button) at the top', async () => { await esc(1); await page.evaluate(() => { try { localStorage.removeItem('boathouse.labsSeen') } catch { /* ignore */ } }).catch(() => {}); await openSettings('Labs'); await page.locator('.banner.warn').first().waitFor({ timeout: 8000 }) })
  if (wanted('settings-appearance')) await shot('settings-appearance', v, 'Settings > Appearance with the Liquid Glass switch and opacity slider', async () => { await openSettings('Appearance') })
  await closeSettings()
}

let webTabsOpen = false
async function browserReach(focusOmni) {
  await esc(1); await openBot('Atlas'); await showChat(); await stageOn(true)
  if (!webTabsOpen) {
    await closeTabs()
    for (const p of ['/', '/docs', '/pricing']) { await gotoUrl(`http://127.0.0.1:${SITE_PORT}${p}`); await sleep(1200) }
    webTabsOpen = true
  } else if (!(await page.locator('.stage-item[data-kind="web"]').count())) { webTabsOpen = false; return browserReach(focusOmni) }
  const om = page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox')
  if (focusOmni) await om.click().catch(() => {})
}

async function secondary(v) {
  const dark = v.endsWith('dark')
  await esc(2); await openBot('Atlas'); await showChat(); await stageOn(false)
  if (wanted('palette')) await shot('palette', v, 'Command palette (⌘K) with results', async () => { await page.keyboard.press('Meta+k'); await page.locator('.palette input').fill('Ju'); await sleep(400) })
  await esc(1)
  if (wanted('palette-empty')) await shot('palette-empty', v, 'Command palette, empty query', async () => { await page.keyboard.press('Meta+k'); await page.locator('.palette-list').waitFor(); await sleep(300) })
  await esc(1)
  if (wanted('ctx-bot-row')) await shot('ctx-bot-row', v, 'Right-click menu on a Bot row in the sidebar', async () => { await page.locator('.rail-bot', { hasText: 'Pixel' }).first().click({ button: 'right' }) })
  await esc(1)
  if (wanted('confirm-delete-bot')) await shot('confirm-delete-bot', v, 'Confirm dialog: delete a Bot (cancelled afterwards)', async () => {
    const quill = page.locator('.rail-bot', { hasText: 'Quill' }) // the solid (icon-only) sidebar has no row text: Quill is the sixth Bot there
    await ((await quill.count()) ? quill.first() : page.locator('.rail-bot').nth(5)).click({ button: 'right' })
    const it = page.getByRole('menuitem', { name: /delete/i }).first(); await it.click(); await sleep(600)
  })
  await page.getByRole('button', { name: /^cancel$/i }).first().click().catch(() => {}); await esc(1)
  if (wanted('ctx-message')) await shot('ctx-message', v, 'Right-click menu on a message', async () => { await page.locator('.transcript:visible').first().evaluate((e) => { e.scrollTop = 0 }).catch(() => {}); await page.locator('.assistant:visible').first().click({ button: 'right', position: { x: 80, y: 30 }, force: true, timeout: 5000 }) })
  await esc(1)
  if (wanted('popover-model-picker')) await shot('popover-model-picker', v, 'Model picker popover from the composer', async () => { await composer().click(); await sleep(500); await page.locator('.composer:visible .mp-trigger, .composer:visible [aria-label^="Model"]').first().click({ timeout: 5000 }); await sleep(700) })
  await esc(1)
  // NM-D2 round 2: a file dropped on the Dock icon. Sends the same IPC main's attachFromOs sends (a real file under the capture data root), so the composer shows its attachment chip.
  if (wanted('chat-main-drop')) await shot('chat-main-drop', v, 'Atlas chat after a file arrives from the Dock (desktop:attachFiles): attachment chip in the composer', async () => {
    await esc(1); await openBot('Atlas'); await showChat(); await stageOn(false)
    const f = join(DATA, 'dropped-note.txt'); writeFileSync(f, 'A note dropped on the Dock icon.\n')
    const data = [...readFileSync(f)]
    await app.evaluate(({ BrowserWindow }, d) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); w.webContents.send('desktop:attachFiles', [{ name: 'dropped-note.txt', type: 'text/plain', data: new Uint8Array(d) }]) }, data)
    await sleep(1200)
  })
  if (wanted('popover-attach')) await shot('popover-attach', v, 'Attach menu from the composer', async () => { await composer().click(); await sleep(300); await page.locator('.composer:visible button').first().click({ timeout: 5000 }); await sleep(500) })
  await esc(1)
  if (wanted('popover-slash')) await shot('popover-slash', v, 'Slash command menu in the composer', async () => { await composer().fill('/'); await sleep(500) })
  await composer().fill('').catch(() => {}); await esc(1)
  if (wanted('tooltip')) await shot('tooltip', v, 'Tooltip on a toolbar button', async () => { await page.locator('.top-rail button').first().hover(); await sleep(1300) })
  await page.mouse.move(5, 400)
  if (wanted('toast')) await shot('toast', v, 'Error toast (Something went wrong, Try again, Dismiss) after a failed turn', async () => { await toastReach() }, { keepToasts: true })
  if (wanted('empty-bot')) await shot('empty-bot', v, 'Empty state: a Bot with no messages', async () => { await openBot('Blank'); await showChat() })
  if (wanted('crew-chat')) await shot('crew-chat', v, 'Crew group chat', async () => { await openCrew() })
  await openBot('Atlas')
  if (wanted('settings-pages')) for (const label of await settingsLabels()) {
    if (label === 'General' || label === 'Appearance') continue
    await shot('settings-' + label.toLowerCase().replace(/\W+/g, '-'), v, `Settings > ${label}`, async () => { await openSettings(label) })
  }
  await closeSettings()
  if (wanted('settings-search')) await shot('settings-search', v, 'Settings search results', async () => { await openSettings('General'); await page.getByRole('combobox', { name: 'Search settings' }).fill('model'); await sleep(500) })
  await closeSettings()
  if (wanted('onboarding')) await shot('onboarding', v, 'First-run setup wizard (Settings > General > Run setup again)', async () => { await openSettings('General'); await page.getByRole('button', { name: 'Run setup again' }).click(); await sleep(1500); await page.locator('.settings-page').first().locator('xpath=ancestor::*[@role="dialog"][1]').getByRole('button', { name: /^close/i }).first().click({ timeout: 3000 }).catch(() => {}); await sleep(1200) })
  await esc(2); await page.getByRole('button', { name: /^(Skip|Later|Not now|Close)/ }).first().click().catch(() => {}); await api('POST', '/api/onboarding/complete').catch(() => {}); await reload()
  if (wanted('browser-tab-menu')) await shot('browser-tab-menu', v, 'Right-click menu on a browser tab', async () => { await browserReach(false); await page.locator('.top-rail .bs-tab').first().click({ button: 'right' }) })
  await esc(1)
  if (wanted('browser-omnibox-suggest')) await shot('browser-omnibox-suggest', v, 'Omnibox with a typed query and suggestions', async () => { const om = page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox'); await om.fill('pric'); await sleep(900) })
  await esc(1)
  if (wanted('browser-menu')) await shot('browser-menu', v, 'Chrome-style browser menu (three-dot button)', async () => { await page.locator('.stage-item[data-kind="web"]:not(.kept)').getByRole('button', { name: /more|menu|customi[sz]e/i }).last().click(); await sleep(700) })
  await esc(1)
  if (wanted('browser-newtab')) await shot('browser-newtab', v, 'New tab page in the Stage', async () => { await newTab() })
  if (wanted('quick-entry')) await shot('quick-entry', v, 'Quick entry window', null)
}
async function toastReach() {
  // The error toast ("Something went wrong", Try again / Dismiss) is the app's visible toast: raise it with the scripted failing turn
  await send('nmerr try the vendor sync once more'); await sleep(3500)
}
async function openCrew() {
  const t = page.locator('.rail-crew, [data-crew], .rail-tile[aria-label*="Launch"], .rail-tile[aria-label*="crew" i]').first()
  await t.click({ timeout: 5000 }).catch(async () => { await page.keyboard.press('Meta+k'); await page.locator('.palette input').fill('Launch crew'); await sleep(400); await page.keyboard.press('Enter') })
  await sleep(700)
  if (!crewTalked) { crewTalked = true; await send('Kick off the launch plan for everyone'); await sleep(2500); await idle(20_000); await sleep(1500) }
  await page.locator('.transcript:visible').first().evaluate((e) => { e.scrollTop = 0 }).catch(() => {})
}
let crewTalked = false
let LABELS = null
async function settingsLabels() {
  if (LABELS) return LABELS
  await openSettings('General')
  LABELS = (await page.locator('.set-nav').getByRole('tab').allTextContents()).map((s) => s.trim()).filter(Boolean)
  return LABELS
}

async function quickEntryShot(v) {
  // The Quick panel is a second window (#/quick). Show it, capture it by its own CGWindowID, hide it again.
  const file = `quick-entry__${v}.png`, path = join(OUT, file)
  try {
    const sid = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('#/quick')); if (!w) return null; w.showInactive(); return w.getMediaSourceId() })
    if (!sid) throw new Error('no Quick window exists in this run')
    await sleep(900)
    const r = spawnSync('screencapture', ['-x', '-o', '-l', String(sid.split(':')[1]), path])
    if (r.status !== 0 || !existsSync(path) || statSync(path).size < 3000) throw new Error('screencapture of the Quick window failed')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('#/quick'))?.hide())
    record({ id: 'quick-entry', variant: v, file, what: 'Quick entry window, shown by the test (the global shortcut is not pressed)', method: 'native window capture of the Quick window id', status: 'ok' })
  } catch (e) { record({ id: 'quick-entry', variant: v, file: null, what: 'Quick entry window', status: 'unreachable', note: String(e).split('\n')[0] }); console.log('UNREACHABLE quick-entry', v, String(e).split('\n')[0]) }
}

// ---------- main ----------
function startSite() {
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    const t = { '/': 'Harbor Notes', '/docs': 'Docs: getting started', '/pricing': 'Pricing' }[req.url.split('?')[0]] ?? 'Not found'
    res.end(`<!doctype html><meta charset=utf-8><title>${t}</title><link rel=icon href="data:,"><body style="font:16px -apple-system,system-ui;margin:0;color:#222"><header style="padding:18px 32px;border-bottom:1px solid #ddd;background:#f5f7fa"><b>Harbor</b> &nbsp; <a href=/>Home</a> <a href=/docs>Docs</a> <a href=/pricing>Pricing</a></header><main style="padding:40px 32px;max-width:640px"><h1>${t}</h1><p>A small static page served from a throwaway folder so the browser area has something local to show.</p><p><button>Primary action</button> <input placeholder="Search" style="padding:6px"></p>${req.url.startsWith("/pricing") ? Array.from({ length: 90 }, (_, i) => `<p>Plan ${i + 1}: a long paragraph so the page scrolls and its native scroller can be seen. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.</p>`).join("") : ""}</main></body>`)
  })
  return new Promise((r) => site.listen(SITE_PORT, '127.0.0.1', r))
}

async function main() {
  if (arg('append', '') !== '1') rmSync(MANIFEST, { force: true }) // --append 1: add to an earlier run's manifest (a later entry for the same surface and variant wins in make-index)
  await startSite(); await startServer()
  await seed()
  if (APPKIT) await appkitSizes()
  if (APPKIT && ONLY?.length === 1 && ONLY[0] === 'appkit-sizes') return
  const sysArgs = SYS_APPEARANCE ? ['-AppleInterfaceStyle', SYS_APPEARANCE === 'dark' ? 'Dark' : 'Light'] : [] // argument-domain default: this process only, the owner's setting is not touched
  app = await electron.launch({ args: [desktopDir, `--user-data-dir=${join(ROOT, 'user')}`, ...sysArgs], env })
  kids.push(app.process().pid)
  for (let i = 0; i < 120 && !page; i++) { page = app.windows().find((p) => p.url() && p.url() !== 'about:blank' && !p.url().includes('#/quick')); await sleep(250) }
  await app.evaluate(({ BrowserWindow, app: a }, [w, h]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick')); a.setActivationPolicy?.('accessory'); win.setMinimumSize(300, 300); win.setContentSize(w, h); win.center(); win.showInactive() }, SIZE)
  if (MENU_DUMP) await app.evaluate(({ Menu }) => { const seen = (globalThis.__nmMenus = []); const ser = (items) => items.map((i) => ({ label: i.label, role: i.role, type: i.type, accelerator: i.accelerator?.toString?.() ?? i.accelerator, enabled: i.enabled, checked: i.checked, submenu: i.submenu ? ser(i.submenu.items ?? i.submenu) : undefined })); const orig = Menu.buildFromTemplate.bind(Menu); Menu.buildFromTemplate = (t) => { try { seen.push({ at: Date.now(), items: ser(t) }) } catch { /* unserialisable template */ } return orig(t) } })
  if (SYS_APPEARANCE) record({ id: '_system-appearance', requested: SYS_APPEARANCE, shouldUseDarkColors: await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors), note: 'spike: true when the argument-domain default flipped nativeTheme; otherwise the flag is device-untested' })
  if (FORCE_KEY !== undefined) await page.addInitScript((fk) => { const set = () => { if (document.documentElement) document.documentElement.dataset.forceKey = fk }; set(); document.addEventListener('DOMContentLoaded', set) }, FORCE_KEY)
  for (const [on, name, feature, value] of [[REDUCE_TRANSPARENCY, 'reduce-transparency', 'prefers-reduced-transparency', 'reduce'], [INCREASE_CONTRAST, 'increase-contrast', 'prefers-contrast', 'more']]) if (on) {
    await app.evaluate(async ({ BrowserWindow }, [f, v]) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); const d = w.webContents.debugger; if (!d.isAttached()) d.attach('1.3'); await d.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: f, value: v }] }) }, [feature, value])
    record({ id: '_' + name, feature, value, matches: await page.evaluate(([f, v]) => matchMedia(`(${f}: ${v})`).matches, [feature, value]) })
  }
  if (FORCE_PRESSURE) await page.route('**/api/health/pressure', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ machines: [{ machineId: 'm-local', label: 'This Mac', local: true, issues: [{ kind: 'memory', level: 'warn', label: 'Low on memory' }], heaviest: [{ sessionId: 'nm-s-1', title: 'Refactor the importer', pid: 4242, rssMb: 2300, cpu: 140 }, { sessionId: 'nm-s-2', title: 'Run the full test suite', pid: 4243, rssMb: 1500, cpu: 95 }], memFreePct: 6, diskFreeGb: 80, cpuLoad: 1.4, at: Date.now() }], roomy: [{ machineId: 'm-studio', label: 'Studio Mac' }] }) })) // NM-S1 round 5: test-tooling only, the renderer gets a made-up host-pressure answer
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400)) })
  page.on('pageerror', (e) => consoleErrors.push('Uncaught ' + String(e).slice(0, 400)))
  page.on('console', (m) => { if (m.type() === 'error') { mkdirSync(join(OUT, '_failed'), { recursive: true }); appendFileSync(join(OUT, '_failed', 'console.log'), m.text().slice(0, 300) + '\n') } })
  await waitRail(); await sleep(1500)
  // isolation proof: this app's server is mine, and nothing talks to :4000
  const base = await page.evaluate(() => [location.href, ...performance.getEntriesByType('resource').map((r) => r.name)].join('\n'))
  const pids = kids.join(',')
  const lsof = spawnSync('lsof', ['-a', '-nP', '-i', 'TCP', '-p', pids]).stdout?.toString() ?? ''
  const to4000 = /:4000\b/.test(lsof) || /:4000\b/.test(base)
  const mine = base.includes(`:${PORT}`) || /:${PORT}\b/.test(lsof)
  record({ id: '_isolation', note: `talks to own port ${PORT}: ${mine}; any :4000: ${to4000}` })
  console.log(`isolation: own port ${mine}, port 4000 ${to4000}`)
  if (to4000 || !mine) throw new Error('isolation check failed: refusing to capture')
  await startCoding()
  await seedAtlasChat()
  await sleep(1500)
  if (NMC_SPIKES) await nmcSpikes()
  if (NMC_SPIKES && ONLY?.length === 1 && ONLY[0] === 'nmc-spikes') return
  if (NMD1_SPIKES) await nmd1Spikes()
  if (NMD1_SPIKES && ONLY?.length === 1 && ONLY[0] === 'nmd1-spikes') return
  // wide, main surfaces in every variant
  currentSize = 'wide'
  for (const v of VARIANTS) { console.log('== variant', v); await setVariant(v); await mainSurfaces(v); if (A2_PROBE) await a2Probe(v); if (wanted('popout')) await popoutShot(v) }
  // narrow main surfaces + secondary surfaces (glass on, light and dark)
  for (const v of VARIANTS.filter((x) => SECONDARY_ALL || x.startsWith('glass'))) {
    await setVariant(v)
    await secondary(v)
    if (wanted('quick-entry')) await quickEntryShot(v)
    await setSize(900, 600); webTabsOpen = false
    for (const [id, what, fn] of [
      ['chat-main-narrow', 'Narrow window 900x600: sidebar and Atlas chat', async () => { await esc(1); await openBot('Atlas'); await stageOn(false) }],
      ['browser-narrow', 'Narrow window 900x600: browser area', async () => { await browserReach(false) }],
      ['settings-general-narrow', 'Narrow window 900x600: Settings > General', async () => { await openSettings('General') }],
    ]) if (wanted(id)) await shot(id, v, what, fn)
    await closeSettings(); await setSize(SIZE[0], SIZE[1])
  }
  await sleep(300)
  if (FIRST_FRAME) await firstFrame()
  if (COLD_START) await coldStart()
  if (MENU_DUMP) await menuDump()
  if (SYS_COLORS) await systemColors()
}
async function popoutShot(v) {
  // NM-021: a chat pop-out window (the whole app in a window of its own), captured by its own window id; first paint colours read from the window
  const file = `popout__${v}.png`, path = join(OUT, file)
  try {
    const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    await page.evaluate((id) => window.desktop.popOut({ type: 'chat', id, title: 'Atlas' }), ids.Atlas)
    let info = null
    for (let i = 0; i < 40 && !info; i++) {
      await sleep(250)
      info = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((q) => q.webContents.getURL().includes('#/pop/')); return w && w.isVisible() ? { sid: w.getMediaSourceId(), bg: w.getBackgroundColor(), bounds: w.getBounds(), title: w.getTitle(), buttons: w.getWindowButtonPosition?.() ?? null, vibrancyArg: w.webContents.getLastWebPreferences?.()?.additionalArguments ?? null } : null })
    }
    if (!info) throw new Error('the pop-out window did not appear')
    await sleep(2500)
    const r = spawnSync('screencapture', ['-x', '-o', '-l', String(info.sid.split(':')[1]), path])
    if (r.status !== 0 || !existsSync(path) || statSync(path).size < 3000) throw new Error('screencapture of the pop-out window failed')
    record({ id: 'popout', variant: v, file, what: 'Chat pop-out window (own window id)', method: 'native window capture of the pop-out window id', status: 'ok', windows: before, ...info }); console.log('ok', file)
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('#/pop/')) w.destroy() })
    await sleep(500)
  } catch (e) { record({ id: 'popout', variant: v, file: null, what: 'Chat pop-out', status: 'unreachable', note: String(e).split('\n')[0] }); console.log('UNREACHABLE popout', v, String(e).split('\n')[0]) }
}

async function coldStart() {
  // The window the app opened on the first launch is saved with theme light (setVariant glass-light). Quit, relaunch with a dark system appearance, and sample before the page has reported its theme.
  const out = { systemAppearance: SYS_APPEARANCE || 'dark', samples: [] }
  try {
    try { await Promise.race([app.close(), sleep(10_000)]) } catch { /* */ }
    await sleep(1500)
    const args = [desktopDir, `--user-data-dir=${join(ROOT, 'user')}`, '-AppleInterfaceStyle', (SYS_APPEARANCE || 'dark') === 'dark' ? 'Dark' : 'Light']
    const app2 = await electron.launch({ args, env })
    kids.push(app2.process().pid)
    const t0 = Date.now()
    for (let i = 0; i < 25; i++) {
      const smp = await app2.evaluate(({ BrowserWindow, nativeTheme }) => ({ themeSource: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, windows: BrowserWindow.getAllWindows().map((w) => ({ bg: w.getBackgroundColor(), visible: w.isVisible(), url: w.webContents.getURL().slice(-20) })) })).catch((e) => ({ error: String(e).slice(0, 80) }))
      out.samples.push({ ms: Date.now() - t0, ...smp }); await sleep(80)
    }
    await sleep(3000)
    out.settled = await app2.evaluate(({ nativeTheme }) => ({ themeSource: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors })).catch(() => null)
    try { await Promise.race([app2.close(), sleep(10_000)]) } catch { /* */ }
  } catch (e) { out.error = String(e).slice(0, 200) }
  writeFileSync(join(OUT, 'cold-start.json'), JSON.stringify(out, null, 1)); record({ id: 'cold-start', status: out.error ? 'unreachable' : 'ok', file: 'cold-start.json' }); console.log('cold-start.json', out.error ?? 'ok')
}

async function appkitSizes() {
  const bin = join(ROOT, 'ctl-appkit')
  const c = spawnSync('swiftc', ['-O', join(here, 'hig-measure/ctl.swift'), '-o', bin], { encoding: 'utf8' })
  if (c.status !== 0) { record({ id: 'appkit-sizes', status: 'unreachable', note: String(c.stderr).slice(0, 300) }); return }
  writeFileSync(join(OUT, 'appkit-sizes.txt'), spawnSync(bin, [], { encoding: 'utf8', maxBuffer: 1 << 24 }).stdout)
  record({ id: 'appkit-sizes', status: 'ok', file: 'appkit-sizes.txt' }); console.log('ok appkit-sizes.txt')
}
async function nmd1Spikes() {
  const out = {}
  const win = (fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); return new Function('w', 'a', src)(w, a) }, [fn, arg])
  out.defaults = await app.evaluate(({ systemPreferences: sp }) => { const o = {}; for (const k of ['AppleActionOnDoubleClick', 'AppleMiniaturizeOnDoubleClick']) { try { o[k] = sp.getUserDefault(k, 'string') } catch (e) { o[k] = 'error ' + e.message } } return o })
  // 1. title-bar double click: two synthetic mouseDown events (clickCount 1, 2) at a drag-region point of the window row; watch maximize / minimize / bounds
  const probe = await win('return { max: w.isMaximized(), min: w.isMinimized(), b: w.getBounds(), zoomable: w.isMaximizable() }')
  const pt = await page.evaluate(() => { const e = document.querySelector('.window-row'); const b = e?.getBoundingClientRect(); return b ? { x: Math.round(b.x + b.width * 0.62), y: Math.round(b.y + b.height / 2), region: getComputedStyle(e).webkitAppRegion } : null })
  out.dragPoint = pt
  if (pt) {
    await win(`for (const c of [1, 2]) { w.webContents.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: c }); w.webContents.sendInputEvent({ type: 'mouseUp', x: a.x, y: a.y, button: 'left', clickCount: c }) }`, pt)
    await sleep(1200)
  }
  out.doubleClick = { before: probe, after: await win('return { max: w.isMaximized(), min: w.isMinimized(), b: w.getBounds() }'), note: 'a synthetic input event goes to the renderer, not the title-bar hit test: unchanged means the spike cannot observe the system action (device-untested)' }
  // 2. traffic lights
  out.buttons = await win('return { position: w.getWindowButtonPosition(), visibility: w.getWindowButtonVisibility?.() }')
  // 3. pinch zoom: Chromium turns ctrl+wheel into a page zoom
  const z0 = await win('return w.webContents.getZoomFactor()')
  await win(`for (let i = 0; i < 6; i++) w.webContents.sendInputEvent({ type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: -40, modifiers: ['control'], ctrlKey: true, canScroll: true })`)
  await sleep(600)
  out.pinchZoom = { before: z0, after: await win('return w.webContents.getZoomFactor()'), visualZoom: await page.evaluate(() => window.visualViewport?.scale ?? null) }
  // not driven: real full screen takes over the owner's Space; the close-from-full-screen sequence is a unit test (windowLifecycle.test.ts) and device-untested
  writeFileSync(join(OUT, 'nmd1-spikes.json'), JSON.stringify(out, null, 1)); record({ id: 'nmd1-spikes', status: 'ok', file: 'nmd1-spikes.json' }); console.log('ok nmd1-spikes.json')
}

async function nmcSpikes() {
  const out = {}
  const live = () => app.evaluate(({ Menu }) => { const ser = (items) => items.map((i) => ({ id: i.id, label: i.label, role: i.role, type: i.type, accelerator: i.accelerator?.toString?.() ?? i.accelerator, registerAccelerator: i.registerAccelerator, enabled: i.enabled, visible: i.visible, checked: i.checked, submenu: i.submenu ? ser(i.submenu.items) : undefined })); const m = Menu.getApplicationMenu(); return m ? ser(m.items) : null })
  const find = (items, id) => { for (const i of items ?? []) { if (i.id === id) return i; const f = find(i.submenu, id); if (f) return f } }
  const base = await live()
  out.applicationMenu = base
  out.topLevel = base?.map((x) => x.label ?? x.role)
  // spike: a label written on a live item reads back, but the delegate only reads enabled/checked/visible on open, so the app rebuilds for labels (appKeys.setMenuState)
  out.labelWriteBack = await app.evaluate(({ Menu }) => { const it = Menu.getApplicationMenu()?.getMenuItemById('view.sidebar'); if (!it) return null; const before = it.label; it.label = 'Label write probe'; const after = it.label; it.label = before; return { before, after } })
  // state-driven labels through the real renderer hook: chat only -> a page tab in front
  out.closeLabelChat = find(await live(), 'file.close')?.label
  out.sidebarLabelChat = find(await live(), 'view.sidebar')?.label
  await newTab(); await sleep(1800)
  out.closeLabelNewTab = find(await live(), 'file.close')?.label
  out.stageLabelWithTab = find(await live(), 'view.stage')?.label
  out.backEnabledWithTab = find(await live(), 'history.back')?.enabled
  await page.keyboard.press('Meta+w'); await sleep(800)
  await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('Control+Meta+s'); await sleep(1500)
  out.sidebarLabelAfterCtrlCmdS = find(await live(), 'view.sidebar')?.label
  await page.keyboard.press('Control+Meta+s'); await sleep(1200)
  out.sidebarLabelAfterSecondCtrlCmdS = find(await live(), 'view.sidebar')?.label
  // defaults read-back and text-replacement read (counts and field names only: the owner's replacement text is never written to a file)
  out.defaults = await app.evaluate(({ systemPreferences: sp }) => { let tab = null, rep = null; try { tab = sp.getUserDefault('NSWindowAllowsAutomaticTabbing', 'boolean') } catch (e) { tab = 'error: ' + e.message } try { const v = sp.getUserDefault('NSUserDictionaryReplacementItems', 'array'); rep = Array.isArray(v) ? { count: v.length, fields: Object.keys(v[0] ?? {}) } : typeof v } catch (e) { rep = 'error: ' + e.message } return { NSWindowAllowsAutomaticTabbing: tab, NSUserDictionaryReplacementItems: rep } })
  // composer spikes
  await openBot('Atlas'); await showChat(); await sleep(500)
  const box = composer(); await box.click()
  await box.fill('')
  await page.keyboard.type('omw ', { delay: 40 }); await sleep(300)
  out.textReplace = { replacementsLoaded: out.defaults.NSUserDictionaryReplacementItems?.count ?? 0, typedOmwThenSpaceLength: (await box.inputValue()).length, replaced: (await box.inputValue()) !== 'omw ' }
  await box.fill('hello world'); await box.evaluate((el) => { el.focus(); el.setSelectionRange(6, 11) })
  const ins = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); const wc = w.webContents; await wc.insertText('WORLD'); return true })
  await sleep(200)
  const afterInsert = await box.inputValue()
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((q) => !q.webContents.getURL().includes('#/quick')); w.webContents.undo() })
  await sleep(300)
  out.insertTextUndo = { ran: ins, afterInsert, afterUndo: await box.inputValue() }
  await box.fill('')
  writeFileSync(join(OUT, 'nmc-spikes.json'), JSON.stringify(out, null, 1)); record({ id: 'nmc-spikes', status: 'ok', file: 'nmc-spikes.json' }); console.log('ok nmc-spikes.json')
  if (MENU_DUMP) await menuDump()
}
async function menuDump() {
  const d = await app.evaluate(({ Menu }) => {
    const ser = (items) => items.map((i) => ({ id: i.id, label: i.label, role: i.role, type: i.type, accelerator: i.accelerator?.toString?.() ?? i.accelerator, registerAccelerator: i.registerAccelerator, enabled: i.enabled, visible: i.visible, checked: i.checked, submenu: i.submenu ? ser(i.submenu.items) : undefined }))
    const m = Menu.getApplicationMenu(); return { applicationMenu: m ? ser(m.items) : null, popupTemplates: globalThis.__nmMenus ?? [] }
  })
  writeFileSync(join(OUT, 'menu.json'), JSON.stringify(d, null, 1)); record({ id: 'menu-dump', status: 'ok', file: 'menu.json', applicationMenuTop: d.applicationMenu?.map((x) => x.label), popupTemplates: d.popupTemplates.length }); console.log('ok menu.json')
}
async function firstFrame() {
  // Spike: close the window, hook ready-to-show, let the app's activate handler recreate it, capturePage() 50 ms later.
  const file = 'first-frame.png', path = join(OUT, file)
  try {
    await app.evaluate(({ BrowserWindow, app: a }, out) => {
      globalThis.__nmFirst = 'waiting'
      a.once('browser-window-created', (_e, w) => { globalThis.__nmFirstBg = w.getBackgroundColor(); w.once('ready-to-show', () => setTimeout(() => w.webContents.capturePage().then((img) => { globalThis.__nmFirstPng = img.toPNG().toString('base64'); globalThis.__nmFirst = 'done' }).catch((e) => { globalThis.__nmFirst = 'error ' + e }), 50))})
      for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.getURL().includes('#/quick')) w.destroy()
      setTimeout(() => a.emit('activate'), 300)
    }, path)
    for (let i = 0; i < 80; i++) { if (await app.evaluate(() => globalThis.__nmFirst === 'done')) break; await sleep(250) }
    const b64 = await app.evaluate(() => globalThis.__nmFirstPng ?? null).catch(() => null)
    if (b64) writeFileSync(path, Buffer.from(b64, 'base64'))
    const diag = await app.evaluate(({ BrowserWindow }) => ({ state: globalThis.__nmFirst, windows: BrowserWindow.getAllWindows().map((w) => ({ id: w.id, visible: w.isVisible(), url: w.webContents.getURL().slice(-30), destroyed: w.isDestroyed() })) })).catch((e) => ({ evalError: String(e).slice(0, 100) }))
    record({ id: '_first-frame-diag', diag, windowBackground: await app.evaluate(() => globalThis.__nmFirstBg ?? null).catch(() => null), nativeThemeDark: await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors).catch(() => null) })
    if (!existsSync(path)) throw new Error('no ready-to-show window appeared after activate (the app does not recreate its window): first-frame is device-untested')
    record({ id: 'first-frame', status: 'ok', file, what: 'capturePage() 50 ms after ready-to-show of a recreated window' }); console.log('ok', file)
  } catch (e) { record({ id: 'first-frame', status: 'unreachable', note: String(e).split('\n')[0] }); console.log('UNREACHABLE first-frame', String(e).split('\n')[0]) }
}

let code = 0
try { await main(); if (problems.length) { record({ id: '_problems', problems }); console.log(`${problems.length} surface(s) with an error boundary or React error: ${problems.map((x) => x.id + '/' + x.variant).join(', ')}`); if (CHECK_ERRORS) code = 3 } } catch (e) { console.error(e); code = 1 } finally {
  try { await Promise.race([app?.close(), sleep(10_000)]) } catch { /* */ }
  for (const pid of kids) { try { process.kill(pid) } catch { /* */ } }
  site?.close()
  await sleep(500)
  if (process.env.NM_KEEP !== '1') rmSync(ROOT, { recursive: true, force: true })
  process.exit(code)
}

async function styleProbe() {
  return page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement), root = (n) => cs.getPropertyValue(n).trim()
    const h = (sel) => { const e = document.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : null }
    const btn = document.querySelector('.ui-btn, .btn')
    const sample = (e) => { if (!e) return null; const c = getComputedStyle(e); return { radius: c.borderRadius, height: c.height, font: c.fontFamily.slice(0, 40), size: c.fontSize, weight: c.fontWeight, color: c.color, bg: c.backgroundColor } }
    return { bodyFont: getComputedStyle(document.body).fontFamily, bodySize: getComputedStyle(document.body).fontSize, bodyColor: getComputedStyle(document.body).color, bodyBg: getComputedStyle(document.body).backgroundColor,
      vars: Object.fromEntries(['--font', '--mono', '--accent', '--accent-sys', '--accent-fg', '--link', '--sel-bg', '--focus-ring-color', '--bg', '--surface', '--border', '--text', '--label', '--label-2', '--sys-separator', '--sys-window', '--hairline', '--window-r', '--r-control', '--r-panel', '--ctl-h-medium'].map((n) => [n, root(n)])),
      fontFacesLoaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family), fontFaceRules: [...document.fonts].length,
      linkColor: (() => { const a = document.querySelector('a'); return a ? getComputedStyle(a).color : null })(), button: sample(btn), h: { btn: h('.ui-btn, .btn'), field: h('.ui-field, .input'), seg: h('.ui-seg') } }
  }).catch((e) => ({ error: String(e).slice(0, 120) }))
}
async function a2Probe(v) {
  const main = await app.evaluate(({ app: a, systemPreferences: sp, nativeTheme }) => {
    const rd = (k, t) => { try { return sp.getUserDefault(k, t) } catch (e) { return 'ERR ' + String(e).slice(0, 60) } }
    return { force24: rd('AppleICUForce24HourTime', 'boolean'), force12: rd('AppleICUForce12HourTime', 'boolean'), force24str: rd('AppleICUForce24HourTime', 'string'), languages: a.getPreferredSystemLanguages(), locale: a.getLocale(), reducedTransparency: nativeTheme.prefersReducedTransparency, highContrast: nativeTheme.shouldUseHighContrastColors }
  })
  const dom = await page.evaluate(() => {
    const root = document.documentElement, cs = getComputedStyle(root)
    const row = document.querySelector('.rail-row.active') || document.querySelector('.rail-tile.active')
    const rcs = row && getComputedStyle(row)
    const blur = [...document.querySelectorAll('*')].filter((e) => { const b = getComputedStyle(e).backdropFilter; return b && b !== 'none' }).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').join('.')}: ${getComputedStyle(e).backdropFilter}`).slice(0, 40)
    return {
      htmlClass: root.className, forceKey: root.dataset.forceKey ?? null, hasFocus: document.hasFocus(),
      times: [...document.querySelectorAll('.rail-row-time')].map((e) => e.textContent).slice(0, 8),
      activeRow: row ? { cls: row.className, bg: rcs.backgroundColor, color: rcs.color } : null,
      tokens: Object.fromEntries(['--sel-bg', '--sel-fg', '--sel-bg-inactive', '--ctl-accent', '--accent', '--border', '--sys-separator'].map((k) => [k, cs.getPropertyValue(k).trim()])),
      mediaRT: matchMedia('(prefers-reduced-transparency: reduce)').matches, mediaContrast: matchMedia('(prefers-contrast: more)').matches,
      backdropFilters: blur,
    }
  })
  writeFileSync(join(OUT, `nma2-probe__${v}.json`), JSON.stringify({ main, dom }, null, 1)); record({ id: 'nma2-probe', variant: v, status: 'ok', file: `nma2-probe__${v}.json` }); console.log('ok nma2-probe', v)
}
async function systemColors() {
  const d = await app.evaluate(({ systemPreferences: sp, nativeTheme }) => {
    const names = ['alternate-selected-control-text', 'control-background', 'control', 'control-text', 'disabled-control-text', 'find-highlight', 'grid', 'header-text', 'highlight', 'keyboard-focus-indicator', 'label', 'link', 'placeholder-text', 'quaternary-label', 'scrubber-textured-background', 'secondary-label', 'selected-content-background', 'selected-control', 'selected-control-text', 'selected-menu-item-text', 'selected-text-background', 'selected-text', 'separator', 'shadow', 'tertiary-label', 'text-background', 'text', 'under-page-background', 'unemphasized-selected-content-background', 'unemphasized-selected-text-background', 'unemphasized-selected-text', 'window-background', 'window-frame-text']
    const out = {}
    for (const n of names) { try { out[n] = sp.getColor(n) } catch (e) { out[n] = 'ERR ' + String(e).slice(0, 60) } }
    let accent = null, ud = null; try { accent = sp.getAccentColor() } catch {} ; try { ud = sp.getUserDefault('AppleAccentColor', 'string') } catch {}
    return { dark: nativeTheme.shouldUseDarkColors, colors: out, accent, AppleAccentColor: ud }
  })
  for (const v of ['light', 'dark']) { try { await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t }, v); await sleep(300); d['colors_' + v] = (await app.evaluate(({ systemPreferences: sp }) => Object.fromEntries(['label', 'secondary-label', 'tertiary-label', 'quaternary-label', 'separator', 'window-background', 'control-background', 'under-page-background', 'selected-content-background', 'unemphasized-selected-content-background', 'selected-text-background', 'selected-text', 'link', 'keyboard-focus-indicator'].map((n) => [n, sp.getColor(n)])))) } catch (e) { d['colors_' + v] = String(e).slice(0, 100) } }
  writeFileSync(join(OUT, 'system-colors.json'), JSON.stringify(d, null, 1)); record({ id: 'system-colors', status: 'ok', file: 'system-colors.json' }); console.log('ok system-colors.json')
}
