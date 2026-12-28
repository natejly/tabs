// pnpm install-local [--no-install] [--ref <rev>]: package origin/build (or <rev>) in a detached sibling worktree, smoke-test the packaged app on temp data, then install it.
// macOS: swapped into /Applications (old app kept as one zipped backup). Linux: copied to ~/.local/opt/Tabs with a launcher entry (old app kept as Tabs.prev).
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { appPids, cleanupAfterInstall, linuxRestorePlan, macRestorePlan, smokeHealthMismatch, waitEnd } from './install-backups.mjs'
import { APPARMOR_FILE, ICON_SIZES, apparmorProfile, desktopEntry, launchArgs, linuxPaths, mainCheckout, sandboxFix, sandboxReady } from './install-linux.mjs'

const root = resolve(import.meta.dirname, '..')
const parent = dirname(root)
const wt = resolve(parent, 'wt-package')
const mac = process.platform === 'darwin'
const rel = mac ? 'packages/desktop/release/mac-arm64/Tabs.app' : `packages/desktop/release/${process.arch === 'x64' ? 'linux-unpacked' : `linux-${process.arch}-unpacked`}`
const dest = '/Applications/Tabs.app'
const legacy = '/Applications/Boathouse.app' // the pre-rename bundle (same appId): quit and back it up too, or two apps fight over one id
const noInstall = process.argv.includes('--no-install')
const refAt = process.argv.indexOf('--ref')
const ref = refAt >= 0 ? process.argv[refAt + 1] : 'origin/build' // --ref installs a build that is not merged yet
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (m) => { throw new Error(m) }
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts })
const out = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts }).trim()
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const freePort = () => new Promise((res, rej) => { const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
async function until(what, ms, fn, upgrading = () => false) {
  const start = Date.now()
  let end = start + ms
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch (e) { if (e.fatal) throw e } ; await sleep(500); end = waitEnd({ start, end, now: Date.now(), ms, upgrading: upgrading() }) }
  fail(`timed out after ${Math.round((Date.now() - start) / 1000)}s waiting for ${what}`)
}
const getJson = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(2000) }); return r.ok ? r.json() : null }
/** The active backend (settings.json in the data root): its remote URL, else the local server. Waits for that one's /health. */
async function waitActiveHealth() {
  let url = 'http://127.0.0.1:4000', name = 'local server', upgrading
  try {
    const { resolveDataRoot } = await import(resolve(root, 'packages/protocol/src/dataroot.ts'))
    upgrading = () => existsSync(resolve(resolveDataRoot(), 'upgrade-progress.json')) // the server answers only after it
    const s = JSON.parse(readFileSync(resolve(resolveDataRoot(), 'settings.json'), 'utf8'))
    const b = (s.backends ?? []).find((x) => x.id === s.activeBackendId && x.kind === 'remote' && x.url)
    if (b) { url = b.url.replace(/\/+$/, ''); name = `remote backend ${b.name ?? url}` }
  } catch {} // no settings yet: the local server
  const health = await until(`${url}/health`, 30_000, () => getJson(`${url}/health`), upgrading)
  return { health, name }
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const readOr = (f) => { try { return readFileSync(f, 'utf8').trim() } catch { return undefined } }
/** Can Chromium's sandbox start for the app at `dir`? Reads the helper's owner and mode, the kernel switches and our AppArmor profile. */
const linuxSandboxReady = (dir) => {
  let st
  try { st = statSync(`${dir}/chrome-sandbox`) } catch { /* no helper */ }
  return sandboxReady(`${dir}/tabs`, { helperUid: st?.uid, helperMode: st?.mode ?? 0, usernsClone: readOr('/proc/sys/kernel/unprivileged_userns_clone'), apparmorRestrict: readOr('/proc/sys/kernel/apparmor_restrict_unprivileged_userns'), profile: readOr(APPARMOR_FILE) })
}
/** Main processes of the app at `exe`, by /proc/<pid>/exe (never by name pattern); Chromium's children carry --type=. */
const linuxMainPids = (exe) => readdirSync('/proc').filter((d) => /^\d+$/.test(d)).filter((d) => {
  try { return readlinkSync(`/proc/${d}/exe`) === exe && !readFileSync(`/proc/${d}/cmdline`, 'utf8').includes('--type=') } catch { return false }
}).map(Number)
const killTree = (c) => { for (const sig of ['SIGTERM', 'SIGKILL']) { try { process.kill(-c.pid, sig) } catch {} try { process.kill(c.pid, sig) } catch {} } }

// 1. Node 22
if (process.versions.node.split('.')[0] !== '22') { console.error(`install-local needs Node 22 (.nvmrc says ${readFileSync(resolve(root, '.nvmrc'), 'utf8').trim()}), running ${process.versions.node}. Switch with nvm and retry.`); process.exit(1) }

/** Runs the steps of a restore plan from install-backups.mjs. */
const runPlan = (plan) => {
  for (const s of plan) {
    if (s.op === 'remove') rmSync(s.path, { recursive: true, force: true })
    else if (s.op === 'move') { mkdirSync(dirname(s.to), { recursive: true }); renameSync(s.from, s.to) }
    else if (s.op === 'unzip') sh('ditto', ['-x', '-k', s.zip, s.into])
  }
}
let rollback = null // set once the old app has been moved aside; cleared when the new one is healthy
let ok = false
try {
  // 2. fresh detached worktree at origin/build
  sh('git', ['fetch', 'origin', 'build'], { cwd: root })
  const sha1 = out('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: root })
  if (existsSync(wt)) { try { sh('git', ['worktree', 'remove', '--force', wt], { cwd: root }) } catch { rmSync(wt, { recursive: true, force: true }) } }
  sh('git', ['worktree', 'prune'], { cwd: root })
  sh('git', ['worktree', 'add', '--detach', wt, sha1], { cwd: root })
  console.log(`\n== packaging ${out('git', ['log', '--oneline', '-1'], { cwd: wt })}`)

  // 3. install + package
  sh('pnpm', ['install', '--frozen-lockfile'], { cwd: wt })
  sh('pnpm', ['package'], { cwd: wt })
  const built = resolve(wt, rel)
  const bin = mac ? `${built}/Contents/MacOS/Tabs` : `${built}/tabs`
  existsSync(bin) || fail(`packaged binary missing: ${bin}`)

  // 4. sealed smoke test: the packaged app (it starts its own packaged server), temp HOME/data, fake provider, E2E mode
  console.log('\n== smoke test')
  const tmp = mkdtempSync(resolve(tmpdir(), 'tabs-smoke-'))
  const [port, dbg] = [await freePort(), await freePort()]
  const env = { ...process.env, HOME: tmp, TABS_DATA_ROOT: tmp, PORT: String(port) }
  const kids = []
  let second = []
  try {
    // No source server: TABS_E2E_SPAWN_SERVER=1 (temp data folder only, see spawnGuard.ts) makes the packaged app start its OWN packaged server on PORT.
    // never launch without TABS_E2E=1 and the temp HOME: production mode can start colima in HOME
    // Linux: the build folder has no AppArmor profile or setuid helper, so the smoke run (temp data, the app's own page only) may need the sandbox off. The installed app never gets this flag.
    const noSandbox = !mac && !linuxSandboxReady(built) ? ['--no-sandbox'] : []
    if (noSandbox.length) console.log('smoke test runs with --no-sandbox (no sandbox available for the build folder)')
    // macOS: the temp HOME has no login keychain, so macOS would ask on screen to make one, and the app could not quit until that is answered.
    const mockKeychain = mac ? ['--use-mock-keychain'] : []
    const app = spawn(bin, [`--user-data-dir=${tmp}/ud`, `--remote-debugging-port=${dbg}`, ...noSandbox, ...mockKeychain], { env: { ...env, TABS_E2E: '1', TABS_E2E_SPAWN_SERVER: '1', TABS_FAKE_PROVIDER: '1', TABS_NO_DAEMON: '1', TABS_NO_FOCUS: '1' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true })
    kids.push(app)
    let exited = null, err = ''
    app.on('exit', (code, sig) => { exited = `code ${code} signal ${sig}` })
    app.stderr.on('data', (d) => { err = (err + d).slice(-2000) })
    const t0 = Date.now()
    const page = await until('renderer page', 30_000, async () => {
      if (exited) throw Object.assign(new Error(`app exited (crash?) ${exited} - ${mac ? 'see ~/Library/Logs/DiagnosticReports' : ''}\n${err}`), { fatal: true })
      return (await getJson(`http://127.0.0.1:${dbg}/json/list`))?.find((p) => /out\/renderer\/index\.html(\?|#|$)/.test(p.url ?? ''))
    })
    console.log(`renderer loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${page.url}`)
    // The packaged server must be the one answering: /health carries the version and commit it was bundled with.
    const want = JSON.parse(readFileSync(resolve(wt, 'packages/desktop/package.json'), 'utf8')).version
    const health = await until('packaged server /health', 60_000, async () => {
      if (exited) throw Object.assign(new Error(`app exited ${exited}\n${err}`), { fatal: true })
      return (await getJson(`http://127.0.0.1:${port}/health`))?.ok ? getJson(`http://127.0.0.1:${port}/health`) : null
    })
    const bad = smokeHealthMismatch(health, want)
    if (bad) fail(`smoke test: ${bad}`)
    if (health.commit !== sha1) fail(`smoke test: server commit ${health.commit} is not the packaged commit ${sha1}`)
    console.log(`packaged server healthy on :${port} (${health.version} @ ${health.commit.slice(0, 9)})`)
  } finally {
    kids.reverse().forEach(killTree)
    await sleep(1000)
    second = appPids(out('ps', ['-axww', '-o', 'pid=,command=']), [bin, `${built}/Contents/Frameworks/Tabs Helper.app/Contents/MacOS/Tabs Helper`]) // on a Mac the server and daemon run as the helper
    for (const pid of second) { try { process.kill(pid, 'SIGTERM') } catch { /* it just ended */ } }
    // The app's helper processes can still be writing (a graphics shader cache). A leftover temp folder is no reason to stop an install.
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch (e) { console.warn(`could not remove ${tmp}: ${e.message}`) }
  }
  // The app started its own program for a helper of its own: with the RunAsNode fuse off that opens a second Tabs, which stays (daemon/src/node.ts).
  if (second.length) fail(`smoke test: closing the app left ${second.length} more of it running (stopped now)`)
  console.log('smoke test passed')
  if (noInstall) ok = true
  else if (!mac) {
  // 5L. Linux install: quit the running app, keep the old one as Tabs.prev, copy, verify asar, write the launcher entry and icons
  console.log('\n== install')
  const lp = linuxPaths(homedir())
  for (const pid of linuxMainPids(lp.exe)) { try { process.kill(pid, 'SIGTERM') } catch {} }
  await until('Tabs to quit', 15_000, () => linuxMainPids(lp.exe).length === 0)
  const hadPrev = existsSync(lp.dest)
  if (hadPrev) { rmSync(lp.prev, { recursive: true, force: true }); renameSync(lp.dest, lp.prev); console.log(`old app -> ${lp.prev}`) }
  rollback = async () => { // a failed copy, asar check or health check puts the previous app back
    for (const pid of linuxMainPids(lp.exe)) { try { process.kill(pid, 'SIGTERM') } catch {} }
    await sleep(1500)
    runPlan(linuxRestorePlan(lp, hadPrev))
  }
  mkdirSync(dirname(lp.dest), { recursive: true })
  sh('cp', ['-a', built, lp.dest])
  const asar = 'resources/app.asar'
  sha(`${lp.dest}/${asar}`) === sha(`${built}/${asar}`) || fail('installed app.asar sha256 differs from the built one')
  console.log('app.asar sha256 verified')
  // Where this copy came from: the app's update check asks this checkout's remote (main/updaterLinux.ts).
  writeFileSync(`${lp.dest}/source.json`, JSON.stringify({ root: mainCheckout(out('git', ['worktree', 'list', '--porcelain'], { cwd: root })), commit: sha1 }))
  for (const px of ICON_SIZES) { mkdirSync(dirname(lp.icon(px)), { recursive: true }); cpSync(resolve(wt, `packages/desktop/build/icon-sizes/icon-${px}.png`), lp.icon(px)) }
  mkdirSync(dirname(lp.desktop), { recursive: true })
  writeFileSync(lp.desktop, desktopEntry(lp.exe), { mode: 0o644 })
  try { sh('update-desktop-database', [dirname(lp.desktop)]) } catch { /* optional tool */ }
  console.log(`launcher entry -> ${lp.desktop}`)
  const profileSrc = `${lp.dest}/tabs.apparmor`
  writeFileSync(profileSrc, apparmorProfile(lp.exe))
  if (!linuxSandboxReady(lp.dest)) {
    // Never started with --no-sandbox: the app opens web pages. One sudo step lets its sandbox start; it survives reinstalls (the profile names the path).
    console.log(`\nInstalled, not started: this system blocks Chromium's sandbox for ${lp.exe} until it has an AppArmor profile. Run once, then open Tabs from the app launcher:\n  ${sandboxFix(lp.exe, profileSrc).join('\n  ')}`)
    rollback = null
    ok = true
  } else {
    // 7L. launch + health
    try { sh('systemd-run', launchArgs(lp.exe)) } catch { spawn(lp.exe, [], { detached: true, stdio: 'ignore' }).unref() } // no systemd for this user
    const h = await waitActiveHealth()
    console.log(`installed app health: ${JSON.stringify(h.health)} (${h.name})`)
    rollback = null
    ok = true
  }
  } else {
  // 5. install: quit running app, back up, ditto, verify asar
  console.log('\n== install')
  const lives = [[dest, 'Tabs'], [legacy, 'Boathouse']].map(([app, name]) => ({ app, name, bin: `${app}/Contents/MacOS/${name}` }))
  const running = (l) => { try { return out('pgrep', ['-f', l.bin]) !== '' } catch { return false } }
  for (const l of lives) if (running(l)) {
    try { sh('osascript', ['-e', `tell application "${l.name}" to quit`]) } catch {}
    await until(`${l.name} to quit`, 15_000, () => !running(l))
  }
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`
  // Backups are zipped: a second .app with our bundle id shows up as a duplicate in Launchpad/Spotlight/Open With.
  // Restore: `ditto -x -k <parent>/Tabs-backup-<stamp>.zip /Applications` (then `lsregister -f /Applications/Tabs.app`).
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
  const unreg = (p) => { try { sh(lsregister, ['-u', p]) } catch {} }
  const moved = lives.map((l) => ({ app: l.app, zip: resolve(parent, `${l.name}-backup-${stamp}.zip`), trash: resolve(homedir(), '.Trash', `${l.name}-${stamp}.app`), moved: false }))
  rollback = async () => { // a failed copy, asar check or health check puts the previous apps back
    try { sh('osascript', ['-e', 'tell application "Tabs" to quit']) } catch {}
    await sleep(1500)
    unreg(dest)
    runPlan(macRestorePlan(moved, dest, existsSync))
    for (const m of moved) if (m.moved) sh(lsregister, ['-f', m.app])
  }
  for (const m of moved) if (existsSync(m.app)) {
    unreg(m.app)
    sh('ditto', ['-c', '-k', '--keepParent', m.app, m.zip])
    sh('mv', [m.app, m.trash]) // recoverable, and not a second registered app
    m.moved = true
    console.log(`old app -> ${m.zip}`)
  }
  sh('ditto', [built, dest])
  const asar = 'Contents/Resources/app.asar'
  sha(`${dest}/${asar}`) === sha(`${built}/${asar}`) || fail('installed app.asar sha256 differs from the built one')
  console.log('app.asar sha256 verified')
  unreg(dest); sh(lsregister, ['-f', dest])

  // 6. launch + health: only a healthy new app lets old backups go
  sh('open', ['-a', dest])
  const h = await waitActiveHealth()
  console.log(`installed app health: ${JSON.stringify(h.health)} (${h.name})`)
  rollback = null
  // 7. keep the newest zip backup; move legacy *-backup-*.app bundles to the Trash (unregistered first)
  const clean = cleanupAfterInstall(readdirSync(parent), true)
  for (const n of clean.legacy) { unreg(resolve(parent, n)); sh('mv', [resolve(parent, n), resolve(homedir(), '.Trash', n)]); console.log(`legacy backup ${n} -> Trash`) }
  for (const n of clean.prune) { rmSync(resolve(parent, n), { force: true }); console.log(`deleted old backup ${n}`) }
  ok = true
  }
} catch (e) {
  console.error(`\ninstall-local FAILED: ${e.message}`)
  if (rollback) { try { await rollback(); console.error('the previous app was put back') } catch (re) { console.error(`restoring the previous app failed: ${re.message}. Backups are kept next to the repo (Tabs-backup-*.zip) and in the Trash.`) } }
} finally {
  // 8. remove the build worktree
  try { sh('git', ['worktree', 'remove', '--force', wt], { cwd: root }) } catch {}
  process.exitCode = ok ? 0 : 1
}
