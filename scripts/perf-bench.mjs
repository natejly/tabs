#!/usr/bin/env node
// Repeatable perf bench: server cold start, chat switch, file tree load (real Electron renderer).
//   node scripts/perf-bench.mjs [--runs 5] [--server-only] [--bundle] [--label before] [--json out.json]
// Needs `pnpm install` and a built desktop app (packages/desktop: node scripts/build-canvas-kit.mjs && npx electron-vite build).
// Everything is isolated: its own PORT (default 4917, never 4000), a mktemp data dir and an Electron --user-data-dir.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const serverDir = join(root, 'packages/server')
const desktopDir = join(root, 'packages/desktop')
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : (process.argv[i + 1] ?? true) }
const RUNS = Number(arg('runs', 5))
const PORT = Number(process.env.PERF_PORT ?? 4917)
if (PORT === 4000) throw new Error('refusing port 4000')
const url = `http://127.0.0.1:${PORT}`
// --bundle: time the esbuild bundle the packaged app runs (same options as scripts/package.mjs) instead of tsx-transpiled sources.
// PERF_SERVER_BUNDLE=<file> times a prebuilt bundle instead (e.g. built from another commit, to compare).
const bundled = process.argv.includes('--bundle') || !!process.env.PERF_SERVER_BUNDLE
const bundlePath = process.env.PERF_SERVER_BUNDLE ?? join(serverDir, 'dist/perf-bench/server.mjs') // dist/ is gitignored
if (bundled && !process.env.PERF_SERVER_BUNDLE) {
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
  await build({ bundle: true, platform: 'node', target: 'node20', format: 'esm', banner, logLevel: 'warning', external: ['better-sqlite3', 'node-pty'], entryPoints: [join(serverDir, 'src/main.ts')], outfile: bundlePath })
}
const BOTS = 12
const ENTRIES = 300
const FILES = 150
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN }
const tmp = mkdtempSync(join(tmpdir(), 'boathouse-perf-'))
const children = new Set()
const cleanup = () => { for (const c of children) { try { c.kill() } catch { /* gone */ } } rmSync(tmp, { recursive: true, force: true }) }
process.on('exit', () => { cleanup(); rmSync(join(serverDir, 'dist/perf-bench'), { recursive: true, force: true }) })
process.on('SIGINT', () => process.exit(130))

const env = (dataRoot) => ({
  ...process.env, PORT: String(PORT), BOATHOUSE_DATA_ROOT: dataRoot, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_VOICE_MOCK: '1',
  BOATHOUSE_NO_DAEMON: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake',
})

/** Spawn the server on `dataRoot`; resolves with ms from spawn to /health answering. */
async function startServer(dataRoot) {
  const t0 = performance.now()
  const child = spawn('node', bundled ? [bundlePath] : ['--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env: env(dataRoot) })
  children.add(child)
  const exited = new Promise((r) => child.once('exit', r))
  for (;;) {
    if (performance.now() - t0 > 60_000) throw new Error('server did not start')
    try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not yet */ }
    await sleep(5)
  }
  return { ms: performance.now() - t0, stop: async () => { child.kill(); await exited; children.delete(child) } }
}

const para = (i, who) => `Paragraph ${i} from ${who}. The quick brown fox jumps over the lazy dog, and **bold text** with \`inline code\` and a [link](https://example.com/${i}) keeps the markdown renderer busy.`
const assistantText = (i, who, last) => `${para(i, who)}\n\n- first point ${i}\n- second point ${i}\n- third point ${i}\n\n\`\`\`ts\nconst value${i} = ${i} * 2\nconsole.log(value${i})\n\`\`\`\n\n${para(i + 1, who)}${last ? `\n\nEND-MARK-${who}` : ''}`

/** Seed through the API (agents, files) then straight into sqlite (transcripts), with the server stopped. */
async function seed(dataRoot) {
  const s = await startServer(dataRoot)
  const token = JSON.parse(readFileSync(join(dataRoot, 'server.json'), 'utf8')).token
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json()
  }
  await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme: 'dark' })
  await call('POST', '/api/onboarding/complete')
  for (let i = 1; i <= BOTS; i++) await call('POST', '/api/agents', { name: `Bot ${String(i).padStart(2, '0')}` })
  const r = await call('GET', '/api/agents')
  const list = Array.isArray(r) ? r : r.agents
  for (const name of ['Bot 01', 'Bot 02']) {
    const a = list.find((x) => x.name === name)
    await call('POST', '/api/files', { agentId: a.id, name: 'notes.md', text: '# Notes\n\nhello' })
    for (let i = 0; i < FILES; i++) await call('POST', '/api/files', { agentId: a.id, name: `folder-${i % 6}/file-${i}.md`, text: `# File ${i}\n\n${'text '.repeat(20)}` })
  }
  await s.stop()
  const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Database(join(dataRoot, 'server.db'))
  const ins = db.prepare('INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,?,?,?,?,?,?)')
  let upd = db.prepare('SELECT COALESCE(MAX(updated_seq),0) AS m FROM entries').get().m
  const t = Date.now() - ENTRIES * 1000
  db.transaction(() => {
    for (const a of list.filter((x) => x.kind === 'bot')) {
      const base = db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM entries WHERE agent_id=?').get(a.id).m
      for (let i = 1; i <= ENTRIES; i++) {
        const user = i % 2 === 1
        const body = user ? { kind: 'user_message', text: `Question ${i} for ${a.name}: how does this work?`, initiator: 'user' } : { kind: 'assistant_text', text: assistantText(i, a.name, i === ENTRIES), streaming: false }
        const e = { seq: base + i, updatedSeq: ++upd, entryId: `perf-${a.id}-${i}`, agentId: a.id, sessionId: a.currentSessionId, body, createdAt: t + i * 1000 }
        ins.run(e.entryId, a.id, a.currentSessionId, e.seq, e.updatedSeq, body.kind, JSON.stringify(e))
      }
    }
  })()
  db.close()
  return { agents: list.filter((x) => x.kind === 'bot') }
}

/** Click `el` and resolve with ms until `pred()` is true, polled inside the page. */
const timedClick = (locator, pred) => locator.evaluate((el, src) => new Promise((resolve, reject) => {
  const p = new Function(`return (${src})`)()
  const t0 = performance.now()
  el.click()
  const tick = () => { if (p()) resolve(performance.now() - t0); else if (performance.now() - t0 > 15_000) reject(new Error('timeout waiting for render')); else setTimeout(tick, 1) }
  tick()
}), pred.toString())

async function electronRun(agents, label) {
  const { _electron: electron } = createRequire(join(desktopDir, 'package.json'))('@playwright/test')
  const userData = mkdtempSync(join(tmp, 'user-'))
  const t0 = Date.now()
  const app = await electron.launch({ args: [desktopDir, `--user-data-dir=${userData}`], env: { ...env(join(tmp, 'seeded')), BOATHOUSE_E2E: '1' } })
  const out = {}
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow, app: a }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1600, 1000); a.setActivationPolicy?.('accessory'); w.showInactive() })
    await page.locator('.rail').waitFor()
    out.railMs = Date.now() - t0
    const main = agents.find((a) => a.isMain)
    await page.waitForFunction((m) => document.body.textContent.includes(m), `END-MARK-${main.name}`, { timeout: 30_000 })
    out.firstChatMs = Date.now() - t0
    const row = (a) => page.locator(`[data-id="${a.id}"]`).first()
    const mark = (a) => `() => document.body.textContent.includes(${JSON.stringify(`END-MARK-${a.name}`)})`
    const others = agents.filter((a) => !a.isMain)
    const sw = (a) => timedClick(row(a), new Function(`return (${mark(a)})`)())
    // cold: first visit, no hover, nothing cached
    out.coldSwitch = []; for (const a of others.slice(0, 5)) { out.coldSwitch.push(await sw(a)); await sleep(150) }
    // warm: revisit
    out.warmSwitch = []; for (const a of others.slice(0, 5)) { out.warmSwitch.push(await sw(a)); await sleep(150) }
    // hover then click (sidebar hover prefetch)
    out.hoverSwitch = []; for (const a of others.slice(5, 9)) { await row(a).hover(); await sleep(500); out.hoverSwitch.push(await sw(a)); await sleep(150) }

    // File tree: Files page, owner row click -> a file visible
    const b1 = others.find((a) => a.name === 'Bot 01'), b2 = others.find((a) => a.name === 'Bot 02')
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const nav = page.getByRole('navigation', { name: 'All files' })
    await nav.waitFor()
    const ownerBtn = () => nav.getByRole('button', { name: 'Bot 01', exact: true })
    const seen = () => document.querySelector('nav[aria-label="All files"]')?.textContent.includes('notes.md')
    out.treeCold = await timedClick(ownerBtn(), seen)
    await ownerBtn().click() // collapse
    await sleep(300)
    out.treeWarm = await timedClick(ownerBtn(), seen) // same page, cached or refetched
    await row(b2).click() // leave, come back (remount)
    await sleep(300)
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    await nav.waitFor()
    out.treeRemount = await timedClick(ownerBtn(), seen)

    // Bot panel Library tab (BotFiles)
    await row(b2).click()
    await page.getByRole('button', { name: 'Show side panel' }).click()
    const pane = page.locator('.right-pane')
    const lib = pane.getByRole('tab', { name: 'Library' })
    await lib.waitFor()
    const inPane = () => document.querySelector('.right-pane')?.textContent.includes('notes.md')
    out.panelCold = await timedClick(lib, inPane)
    const other = pane.getByRole('tab').filter({ hasNotText: 'Library' }).first()
    await other.click(); await sleep(300)
    out.panelWarm = await timedClick(lib, inPane)
  } finally { await app.close().catch(() => {}) }
  return out
}

const result = { label: arg('label', ''), mode: bundled ? 'bundle' : 'tsx', runs: RUNS, node: process.version, ts: new Date().toISOString() }
try {
  const emptyMs = []
  for (let i = 0; i < RUNS; i++) {
    const d = mkdtempSync(join(tmp, 'empty-'))
    const s = await startServer(d); emptyMs.push(s.ms); await s.stop()
    process.stderr.write(`cold start (empty data) ${i + 1}/${RUNS}: ${s.ms.toFixed(0)}ms\n`)
  }
  const seeded = join(tmp, 'seeded')
  mkdirSync(seeded)
  const { agents } = await seed(seeded)
  const seededMs = []
  for (let i = 0; i < RUNS; i++) {
    const s = await startServer(seeded); seededMs.push(s.ms); await s.stop()
    process.stderr.write(`cold start (seeded data) ${i + 1}/${RUNS}: ${s.ms.toFixed(0)}ms\n`)
  }
  result.serverColdEmpty = { median: median(emptyMs), all: emptyMs }
  result.serverColdSeeded = { median: median(seededMs), all: seededMs }
  if (!process.argv.includes('--server-only')) {
    const s = await startServer(seeded)
    const per = []
    try {
      for (let i = 0; i < RUNS; i++) { per.push(await electronRun(agents, result.label)); process.stderr.write(`electron run ${i + 1}/${RUNS}: ${JSON.stringify(per.at(-1), (k, v) => (typeof v === 'number' ? Math.round(v) : v))}\n`) }
    } finally { await s.stop() }
    const m = (k) => median(per.flatMap((r) => (Array.isArray(r[k]) ? r[k] : [r[k]])))
    for (const k of ['railMs', 'firstChatMs', 'coldSwitch', 'warmSwitch', 'hoverSwitch', 'treeCold', 'treeWarm', 'treeRemount', 'panelCold', 'panelWarm']) result[k] = { median: m(k) }
    result.raw = per
  }
} finally { cleanup() }
const rows = [
  ['Server cold start, empty data (spawn -> /health)', 'serverColdEmpty'], ['Server cold start, seeded data', 'serverColdSeeded'],
  ['Renderer launch -> rail visible', 'railMs'], ['Renderer launch -> first chat rendered', 'firstChatMs'],
  ['Chat switch, first visit (no hover)', 'coldSwitch'], ['Chat switch, revisit', 'warmSwitch'], ['Chat switch, after hover', 'hoverSwitch'],
  ['Files page: open Bot (first)', 'treeCold'], ['Files page: reopen same page', 'treeWarm'], ['Files page: open after leaving page', 'treeRemount'],
  ['Bot panel Library tab (first)', 'panelCold'], ['Bot panel Library tab (revisit)', 'panelWarm'],
].filter(([, k]) => result[k])
console.log(`\n| metric (median of ${RUNS} runs, server ${result.mode}${result.label ? `, ${result.label}` : ''}) | ms |\n|---|---|\n${rows.map(([n, k]) => `| ${n} | ${result[k].median.toFixed(0)} |`).join('\n')}`)
const json = arg('json', '')
if (json && json !== true) writeFileSync(json, JSON.stringify(result, null, 2))
