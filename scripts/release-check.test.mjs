import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { HELPERS, PROGRAMS, stageHelpers } from './native-helpers.mjs'
import { FEED, buildProblems, refuseCommit, refuseVersion } from './release-check.mjs'

const root = resolve(import.meta.dirname, '..')
const desktop = createRequire(resolve(root, 'packages/desktop/package.json'))
const builder = createRequire(createRequire(desktop.resolve('electron-builder')).resolve('app-builder-lib'))
const updater = createRequire(desktop.resolve('electron-updater'))
const put = (file, text, mode) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); if (mode) chmodSync(file, mode) }
const inTemp = async (fn) => { const d = mkdtempSync(join(tmpdir(), 'tabs-release-')); try { return await fn(d) } finally { rmSync(d, { recursive: true, force: true }) } }

/** A release folder as `pnpm package` leaves it, with empty-headed files. The feed is written by the electron-builder that is installed, from the real config. */
async function release(dir, version) {
  const res = join(dir, 'mac-arm64/Tabs.app/Contents/Resources')
  for (const p of ['app.asar', 'server/server.mjs', 'daemon/daemon.mjs', 'tabs/tabs.mjs']) put(join(res, p), p)
  for (const p of PROGRAMS) put(join(res, 'bin', p), p, 0o755)
  const zip = `Tabs-${version}-arm64-mac.zip`, dmg = `Tabs-${version}-arm64.dmg`
  for (const f of [zip, dmg]) { put(join(dir, f), `the bytes of ${f}`); put(join(dir, `${f}.blockmap`), 'map') }
  put(join(dir, 'builder-debug.yml'), 'x: 1\n')
  put(join(dir, 'tabs-cli.mjs'), 'cli')
  put(join(dir, 'tabs-cli.mjs.sha256'), `${createHash('sha256').update('cli').digest('hex')}  tabs-cli.mjs\n`)

  const { Platform } = builder('app-builder-lib')
  const { createUpdateInfoTasks, writeUpdateInfoFiles } = builder('app-builder-lib/out/publish/updateInfoBuilder.js')
  const { AppInfo } = builder('app-builder-lib/out/appInfo.js')
  const config = (await import(resolve(root, 'packages/desktop/electron-builder.config.mjs'))).default
  const metadata = { name: '@boathouse/desktop', version }
  const appInfo = new AppInfo({ metadata, config, devMetadata: {}, platformSpecificBuildOptions: {} }, null, config.mac)
  assert.equal(appInfo.channel, version.includes('-beta') ? 'beta' : null)
  const packager = { platform: Platform.MAC, config, platformSpecificBuildOptions: config.mac, appInfo, metadata, info: { metadata, config, appInfo, repositoryInfo: Promise.resolve(null) }, getResource: async () => null, expandMacro: (s) => s, dispatchArtifactCreated() {} }
  const tasks = []
  for (const f of [dmg, zip]) tasks.push(...await createUpdateInfoTasks({ file: join(dir, f), arch: 3, packager, target: { outDir: dir, options: null }, safeArtifactName: null, updateInfo: null, isWriteUpdateInfo: true }, config.publish.map((p) => ({ ...p }))))
  await writeUpdateInfoFiles(tasks, packager)
  return { zip, dmg, res }
}

for (const [channel, version] of [['stable', '0.2.0'], ['beta', '0.2.0-beta.1']]) test(`${channel}: the installed electron-builder writes ${FEED}, and the app's updater asks for that name and finds the zip in it`, () => inTemp(async (dir) => {
  const { zip } = await release(dir, version)
  assert.deepEqual(readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort(), ['builder-debug.yml', FEED])
  assert.deepEqual(buildProblems(dir, version), [])

  // The provider the app gets from setFeedURL({ private: true, token }), set up as channelOptions does (updaterLogic.ts), against a fake GitHub that has this release.
  const { PrivateGitHubProvider } = updater('./providers/PrivateGitHubProvider.js')
  const beta = channel === 'beta'
  const app = { allowPrerelease: beta, ...(beta ? { channel: 'beta' } : {}) }
  const p = new PrivateGitHubProvider({ provider: 'github', owner: 'o', repo: 'r', private: true }, app, 'token', { platform: 'darwin', executor: {} })
  const rel = { name: version, draft: false, prerelease: beta, assets: readdirSync(dir).map((name) => ({ name, url: `https://api.github.com/assets/${name}` })) }
  p.httpRequest = async (url) => (url.pathname.startsWith('/assets/') ? readFileSync(join(dir, url.pathname.slice('/assets/'.length)), 'utf8') : JSON.stringify(url.pathname.endsWith('/latest') ? rel : [rel]))
  const info = await p.getLatestVersion()
  assert.equal(info.version, version)
  assert.ok(p.resolveFiles(info).some((f) => f.url.pathname === `/assets/${zip}`))
  // the name release.yml used to upload for a beta
  rel.assets = rel.assets.map((a) => (a.name === FEED ? { ...a, name: 'beta-mac.yml' } : a))
  await assert.rejects(p.getLatestVersion(), /Cannot find latest-mac\.yml/)
}))

test('build check: one missing helper, a bundle without its program and a program that cannot run are each named', () => inTemp(async (dir) => {
  const { res } = await release(dir, '0.2.0')
  rmSync(join(res, 'bin/boathouse-apple-speech'))
  rmSync(join(res, 'bin/boathouse-wake.app/Contents/MacOS/boathouse-wake'))
  chmodSync(join(res, 'bin/whisper-cli'), 0o644)
  writeFileSync(join(res, 'bin/boathouse-ptt'), '')
  assert.deepEqual(buildProblems(dir, '0.2.0'), ['the app has no bin/boathouse-apple-speech', 'the app has no bin/boathouse-ptt', 'the app has no bin/boathouse-wake.app/Contents/MacOS/boathouse-wake', 'bin/whisper-cli in the app cannot be run (not executable)'])
}))

test('build check: a feed that does not describe the zip that was built is refused', () => inTemp(async (dir) => {
  const { zip, dmg } = await release(dir, '0.2.0')
  const feed = readFileSync(join(dir, FEED), 'utf8')
  writeFileSync(join(dir, zip), 'other bytes')
  assert.deepEqual(buildProblems(dir, '0.2.0'), [`${FEED} has the wrong hash for ${zip}`])
  await release(dir, '0.2.0')
  assert.deepEqual(buildProblems(dir, '0.2.0'), [])

  writeFileSync(join(dir, FEED), feed.replaceAll(zip, 'Tabs-0.1.0-arm64-mac.zip'))
  assert.deepEqual(buildProblems(dir, '0.2.0'), [`${FEED} does not name ${zip}`, `${FEED} names Tabs-0.1.0-arm64-mac.zip, which was not built`])
  writeFileSync(join(dir, FEED), feed.replace('version: 0.2.0', 'version: 0.1.0'))
  assert.deepEqual(buildProblems(dir, '0.2.0'), [`${FEED} says version 0.1.0, not 0.2.0`])
  for (const text of ['', 'a: [', 'version: 0.2.0\n']) { writeFileSync(join(dir, FEED), text); assert.match(buildProblems(dir, '0.2.0').join('\n'), /^latest-mac\.yml /m, JSON.stringify(text)) }
  writeFileSync(join(dir, 'beta-mac.yml'), feed); rmSync(join(dir, FEED))
  assert.deepEqual(buildProblems(dir, '0.2.0'), [`beta-mac.yml is a second update feed: only ${FEED} is uploaded and read`, `${FEED} is missing: installed copies would find no update`])
  assert.ok(existsSync(join(dir, dmg)))
}))

test('build check: every other file a release uploads', () => inTemp(async (dir) => {
  const { zip, dmg } = await release(dir, '0.2.0')
  rmSync(join(dir, 'tabs-cli.mjs'))
  rmSync(join(dir, `${zip}.blockmap`))
  put(join(dir, 'Tabs-0.1.0-arm64.dmg'), 'an older one')
  assert.deepEqual(buildProblems(dir, '0.2.0').sort(), [`${zip}.blockmap is missing`, `expected one .dmg file, found Tabs-0.1.0-arm64.dmg, ${dmg}`, 'tabs-cli.mjs is missing'])
  await release(dir, '0.2.0'); rmSync(join(dir, 'Tabs-0.1.0-arm64.dmg'))
  put(join(dir, 'tabs-cli.mjs'), 'changed')
  assert.deepEqual(buildProblems(dir, '0.2.0'), ['tabs-cli.mjs.sha256 does not match tabs-cli.mjs'])
  assert.ok(buildProblems(join(dir, 'nothing-here'), '0.2.0').length > PROGRAMS.length)
}))

test('guard: only main and build, and only a commit whose CI run finished and passed', () => {
  const ok = { status: 'completed', conclusion: 'success' }, on = (ref, ...runs) => refuseCommit({ ref, runs })
  for (const b of ['main', 'build']) assert.equal(on(`refs/heads/${b}`, ok), undefined)
  for (const ref of ['refs/heads/feat/x', 'refs/heads/feat/main', 'refs/heads/mainline', 'refs/tags/main', 'main', '', undefined]) assert.match(on(ref, ok) ?? '', /main or build only/, String(ref))
  assert.match(on('refs/heads/build'), /has not finished/)
  assert.match(on('refs/heads/build', { status: 'completed', conclusion: 'cancelled' }), /cancelled/)
  assert.match(on('refs/heads/build', { status: 'in_progress', conclusion: '' }), /still running/)
  assert.match(on('refs/heads/build', ok, { status: 'queued', conclusion: '' }), /still running/)
  for (const conclusion of ['failure', 'timed_out', 'skipped', 'startup_failure', 'action_required']) assert.match(on('refs/heads/build', ok, { status: 'completed', conclusion }), /did not pass/, conclusion)
  assert.equal(on('refs/heads/build', { status: 'completed', conclusion: 'cancelled' }, ok), undefined, 'run again after a newer push cancelled it')
})

test('guard: a branch that may not release stops the workflow without asking GitHub', () => {
  const run = (cmd, env) => spawnSync(process.execPath, [join(root, 'scripts/release-check.mjs'), ...cmd], { encoding: 'utf8', env: { PATH: '', ...env } })
  const r = run(['guard'], { GITHUB_REF: 'refs/heads/feat/x', GITHUB_SHA: 'abc' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /main or build only, not from refs\/heads\/feat\/x/)
  assert.equal(run(['guard'], { GITHUB_REF: 'refs/heads/build', GITHUB_SHA: 'abc' }).status, 1, 'no answer from GitHub is a no')
  assert.equal(run([], {}).status, 1)
})

test('version: a beta ends in -beta.N, a stable one has no suffix', () => {
  assert.equal(refuseVersion('0.2.0', 'stable'), undefined)
  assert.equal(refuseVersion('0.2.0-beta.1', 'beta'), undefined)
  for (const [v, c] of [['0.2.0-beta.1', 'stable'], ['0.2.0-rc.1', 'stable'], ['0.2.0', 'beta'], ['0.2.0-beta', 'beta'], ['0.2.0-alpha.1', 'beta'], ['0.2.0', ''], ['0.2.0', undefined]]) assert.ok(refuseVersion(v, c), `${v} on ${c}`)
})

test('staging: a release stops on a helper that was not built, any other build goes on without it', () => inTemp((dir) => {
  const from = join(dir, 'native'), to = join(dir, 'bin')
  for (const p of PROGRAMS.filter((p) => HELPERS.includes(p.split('/')[0]))) put(join(from, p), p, 0o755)
  stageHelpers(from, to, true)
  assert.deepEqual(readdirSync(to).sort(), [...HELPERS].sort())
  rmSync(to, { recursive: true }); rmSync(join(from, 'boathouse-apple-speech')); rmSync(join(from, 'boathouse-act.app'), { recursive: true })
  assert.throws(() => stageHelpers(from, to, true), /not built: boathouse-apple-speech, boathouse-act\.app/)
  assert.equal(existsSync(to), false, 'nothing is staged by half')
  stageHelpers(from, to, false)
  assert.deepEqual(readdirSync(to).sort(), HELPERS.filter((h) => !['boathouse-apple-speech', 'boathouse-act.app'].includes(h)).sort())
  assert.match(readFileSync(join(root, 'scripts/package.mjs'), 'utf8'), /^stageHelpers\(/m)
}))

test('helper build: without the Apple speech toolchain, or any Swift, a release stops and a local build goes on', { skip: process.platform === 'win32' }, () => inTemp((dir) => {
  // The real script on a copy of its sources, with stand-ins for Apple's tools: swiftc makes the file it is asked for, xcrun has no macOS 26 SDK.
  const src = join(root, 'packages/desktop'), pkg = join(dir, 'packages/desktop'), bin = join(dir, 'bin'), none = join(dir, 'none')
  mkdirSync(none)
  cpSync(join(src, 'native'), join(pkg, 'native'), { recursive: true })
  put(join(pkg, 'scripts/build-sck.mjs'), readFileSync(join(src, 'scripts/build-sck.mjs'), 'utf8'))
  put(join(bin, 'swiftc'), '#!/bin/sh\nwhile [ $# -gt 1 ]; do [ "$1" = -o ] && echo built > "$2"; shift; done\nexit 0\n', 0o755)
  put(join(bin, 'codesign'), '#!/bin/sh\nexit 0\n', 0o755)
  put(join(bin, 'xcrun'), '#!/bin/sh\nexit 1\n', 0o755)
  const mac = `data:text/javascript,${encodeURIComponent("Object.defineProperty(process, 'platform', { value: 'darwin' })")}`
  const build = (path, release) => spawnSync(process.execPath, ['--import', mac, join(pkg, 'scripts/build-sck.mjs')], { encoding: 'utf8', env: { PATH: path, ...(release ? { TABS_RELEASE_BUILD: '1' } : {}) } })
  const tools = [bin, '/usr/bin', '/bin'].join(delimiter)

  const noSwift = build(none, false)
  assert.equal(noSwift.status, 0, noSwift.stderr)
  assert.match(noSwift.stderr, /swiftc not found; skipping/)
  const noSwiftRelease = build(none, true)
  assert.notEqual(noSwiftRelease.status, 0)
  assert.match(noSwiftRelease.stderr, /swiftc not found: a release needs every helper/)

  const cua = join(pkg, 'resources/native/Boathouse Computer Use.app') // built right after the speech helper
  const release = build(tools, true)
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /Apple speech helper needs Xcode 26 or later: a release needs every helper/)
  assert.equal(existsSync(cua), false, 'it stopped there')
  const local = build(tools, false) // ends later on Linux, where plutil is missing
  assert.match(local.stderr, /Apple speech helper needs Xcode 26 or later; skipping/)
  assert.equal(existsSync(cua), true, 'it went on')
}))
