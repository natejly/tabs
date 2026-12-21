// pnpm package: bundle server+daemon, stage native modules/docs, build the desktop app, run electron-builder (signs with CSC_*, else the local "Grain Local Signing" identity, else ad-hoc).
// macOS builds Tabs.app (arm64). Linux builds an unpacked, unsigned app for this machine's arch in release/linux-unpacked.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, chmodSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { SANDBOX_FILES, findJunk, keepFile } from './bundle-clean.mjs'
import { CURSOR_HOOK, CURSOR_NATIVE, CURSOR_PACKAGES, CURSOR_WORKER } from './cursor-stage.mjs'

const root = resolve(import.meta.dirname, '..')
const stage = resolve(root, '.stage')
const mac = process.platform === 'darwin'
if (!mac && process.platform !== 'linux') throw new Error(`pnpm package supports macOS and Linux, not ${process.platform}`)
const target = mac ? 'darwin-arm64' : `linux-${process.arch}` // suffix of the per-platform native packages and prebuilds
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts })
rmSync(stage, { recursive: true, force: true })

// CJS deps inside an ESM bundle need require(); import.meta.dirname-style reads must not be used (use resourcePath()).
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', banner, logLevel: 'warning', external: ['better-sqlite3', 'node-pty'] }
// /health reports these (loopback only); install-local's smoke test compares them with the build it just made.
const buildVersion = JSON.parse(readFileSync(resolve(root, 'packages/desktop/package.json'), 'utf8')).version
let buildCommit = 'unknown'
try { buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() } catch { /* not a git checkout */ }
const buildDefine = { 'process.env.TABS_BUILD_VERSION': JSON.stringify(buildVersion), 'process.env.TABS_BUILD_COMMIT': JSON.stringify(buildCommit) }
await build({ ...common, define: buildDefine, entryPoints: { server: 'packages/server/src/main.ts' }, outdir: `${stage}/server`, outExtension: { '.js': '.mjs' } })
await build({ ...common, entryPoints: { 'extract.worker': 'packages/server/src/uploads/extract.worker.ts' }, outdir: `${stage}/server`, outExtension: { '.js': '.mjs' } })
await build({ ...common, entryPoints: { 'inspect.worker': 'packages/server/src/plugins/files/inspect.worker.ts' }, outdir: `${stage}/server`, outExtension: { '.js': '.mjs' } }) // the files plugin's own worker entry (uploads/extract.ts runEntry)
await build({ ...common, entryPoints: { daemon: 'packages/daemon/src/main.ts' }, outdir: `${stage}/daemon`, outExtension: { '.js': '.mjs' } })

// The `tabs` command (Settings > About installs a launcher that runs this on the system Node).
await build({ ...common, entryPoints: { tabs: 'packages/daemon/src/tabs/main.ts' }, outdir: `${stage}/tabs`, outExtension: { '.js': '.mjs' } })

// better-sqlite3 13 and node-pty are N-API: one prebuilt binary per platform serves Node 22 and Electron (no per-ABI rebuild). The staged copy gets the target's binary only; the workspace copy is untouched.
const bsqlDir = resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('better-sqlite3/package.json'), '..')
const ptyVersion = JSON.parse(readFileSync(resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('node-pty/package.json')), 'utf8')).version
const bsqlVersion = JSON.parse(readFileSync(resolve(bsqlDir, 'package.json'), 'utf8')).version
mkdirSync(`${stage}/server`, { recursive: true })
writeFileSync(`${stage}/server/package.json`, '{"private":true,"type":"module"}')
// The SDK require.resolve()s its native claude binary from the bundle's location, so stage it beside better-sqlite3 (same version as the SDK).
const sdkDir = resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('@anthropic-ai/claude-agent-sdk'), '..') // bare id: the SDK's exports hide ./package.json; sdk.mjs sits at the package root
const sdkVersion = JSON.parse(readFileSync(resolve(sdkDir, 'package.json'), 'utf8')).version
const cursorVersion = JSON.parse(readFileSync(resolve(root, 'packages/server/package.json'), 'utf8')).dependencies['@cursor/sdk'] // pinned exact; the Cursor worker (run outside the bundle) imports it from Resources/server/node_modules
const cursorPkgs = mac ? CURSOR_PACKAGES.map((p) => `${p}@${cursorVersion}`) : [] // the platform package is darwin-arm64: the Cursor engine is Mac-only
run('npm', ['install', `better-sqlite3@${bsqlVersion}`, `node-pty@${ptyVersion}`, `@anthropic-ai/claude-agent-sdk-${target}@${sdkVersion}`, ...cursorPkgs, '--no-save', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: `${stage}/server` })
for (const f of readdirSync(`${stage}/server/node_modules/better-sqlite3/prebuilds`)) if (f !== `${target}.node`) rmSync(`${stage}/server/node_modules/better-sqlite3/prebuilds/${f}`)
// node-pty is N-API (one prebuilt pty.node serves Node and Electron), so --ignore-scripts is enough. Keep the darwin prebuilds only and make spawn-helper executable (npm drops the bit).
for (const d of readdirSync(`${stage}/server/node_modules/node-pty/prebuilds`)) if (d !== target) rmSync(`${stage}/server/node_modules/node-pty/prebuilds/${d}`, { recursive: true, force: true })
rmSync(`${stage}/server/node_modules/node-pty/third_party`, { recursive: true, force: true })
if (mac) chmodSync(`${stage}/server/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper`, 0o755)
else {
  // node-pty ships no Linux prebuild: take the pty.node that `pnpm install` compiled in the workspace (N-API, so the Node build loads in Electron).
  const built = resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('node-pty/package.json'), '../build/Release/pty.node')
  if (!existsSync(built)) throw new Error(`node-pty is not compiled (${built} missing). Run: pnpm --filter @boathouse/server rebuild node-pty`)
  cpSync(built, `${stage}/server/node_modules/node-pty/build/Release/pty.node`, { recursive: true })
}
if (mac) for (const f of ['bin/cursorsandbox', 'bin/rg']) chmodSync(`${stage}/server/node_modules/@cursor/sdk-darwin-arm64/${f}`, 0o755) // npm may drop the exec bit, as for spawn-helper
rmSync(`${stage}/server/node_modules/better-sqlite3/deps`, { recursive: true, force: true }) // sqlite sources: not needed at runtime
rmSync(`${stage}/server/node_modules/better-sqlite3/src`, { recursive: true, force: true })

cpSync(resolve(root, CURSOR_HOOK.from), `${stage}/${CURSOR_HOOK.to}`) // the approval hook Cursor runs before each tool call
cpSync(resolve(root, CURSOR_WORKER.from), `${stage}/${CURSOR_WORKER.to}`) // the Cursor engine's worker process: plain ESM, run by a real Node (the RunAsNode fuse is off)

// pdf.js loads its own worker module by path relative to the bundle it was bundled into.
const pdfjs = createRequire(createRequire(resolve(root, 'packages/server/package.json')).resolve('unpdf'))
cpSync(resolve(pdfjs.resolve('pdfjs-dist/package.json'), '../legacy/build/pdf.worker.mjs'), `${stage}/server/pdf.worker.mjs`)
cpSync(resolve(root, 'docs/guide'), `${stage}/docs/guide`, { recursive: true })
cpSync(resolve(root, 'docs/skills'), `${stage}/docs/skills`, { recursive: true })
for (const f of SANDBOX_FILES) cpSync(resolve(root, 'packages/server/src/sandbox', f), `${stage}/sandbox/${f}`, { recursive: true, filter: keepFile }) // pinned toolchain locks for sandboxed scripts
cpSync(resolve(root, 'packages/server/src/plugins/genui/deck/py'), `${stage}/deck/py`, { recursive: true, filter: keepFile }) // vendored render/check scripts for the deck plugin
cpSync(resolve(root, 'packages/server/docker/box-display'), `${stage}/docker/box-display`, { recursive: true, filter: keepFile }) // the Bot computer image is built in-app from this
mkdirSync(`${stage}/bin`, { recursive: true }) // hook: compiled helpers (Swift) are copied here before electron-builder runs

run('pnpm', ['--filter', '@boathouse/desktop', 'build'])
if (mac) run('node', ['scripts/local-bins.mjs', '--out', `${stage}/bin`]) // macOS arm64 only (Linux ships without the local speech and model binaries): whisper-cli, whisper-server, llama-server + dylibs (cached outside .stage)
for (const bin of ['boathouse-sck', 'boathouse-render', 'boathouse-snap', 'boathouse-apple-speech', 'boathouse-ptt', 'boathouse-wake.app', 'boathouse-stt.app', 'boathouse-act.app', 'Boathouse Computer Use.app']) { // built by the desktop build; signed with the app via Resources/bin
  const src = resolve(root, 'packages/desktop/resources/native', bin)
  if (existsSync(src)) cpSync(src, `${stage}/bin/${bin}`, { recursive: true })
}
// The dev-only "same user is enough" switch must never ship: strip it from the staged helper before electron-builder signs it, and fail if it is still there.
const cuaPlist = `${stage}/bin/Boathouse Computer Use.app/Contents/Info.plist`
if (existsSync(cuaPlist)) {
  try { execFileSync('plutil', ['-remove', 'BHDevAllowSameUser', cuaPlist]) } catch { /* key absent */ }
  let left = true
  try { execFileSync('plutil', ['-extract', 'BHDevAllowSameUser', 'raw', '-o', '-', cuaPlist], { stdio: 'pipe' }) } catch { left = false } // exits non-zero when the key is gone
  if (left) throw new Error('BHDevAllowSameUser is still in the staged Boathouse Computer Use Info.plist')
}
mkdirSync(`${stage}/canvas-kit`, { recursive: true })
cpSync(resolve(root, 'packages/desktop/out/canvas-kit/runtime.js'), `${stage}/canvas-kit/runtime.js`) // read by the server for sandboxed canvas thumbnails
const env = { ...process.env }
const LOCAL_IDENTITY = 'Grain Local Signing' // self-signed, login keychain; gives the Computer Use helper a real signature
if (mac && !env.CSC_LINK && !env.CSC_NAME) {
  let ids = ''
  try { ids = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }) } catch { /* treat as not found */ }
  if (ids.includes(`"${LOCAL_IDENTITY}"`)) { env.CSC_NAME = LOCAL_IDENTITY; env.BOATHOUSE_LOCAL_SIGN = '1'; console.log(`signing with local identity "${LOCAL_IDENTITY}"`) }
  else {
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
    console.warn(`WARNING: no CSC_LINK/CSC_NAME and no "${LOCAL_IDENTITY}" identity: the app will be ad-hoc signed and the Boathouse Computer Use helper will refuse native Mac control (why: unsigned). Set CSC_NAME to a local code-signing identity to fix it.`)
  }
}
run('pnpm', ['exec', 'electron-builder', ...(mac ? ['--mac', '--arm64'] : ['--linux', `--${process.arch}`]), '--publish', 'never', '--config', 'electron-builder.config.mjs'], { cwd: resolve(root, 'packages/desktop'), env })

// Post-build checks on the produced app: the SDK's native claude binary shipped (extraResources, outside app.asar), fuses as intended and (when signing) every Mach-O under Resources signed.
const linuxDir = resolve(root, 'packages/desktop/release', process.arch === 'x64' ? 'linux-unpacked' : `linux-${process.arch}-unpacked`)
const app = mac ? resolve(root, 'packages/desktop/release/mac-arm64/Tabs.app') : linuxDir
const res = mac ? `${app}/Contents/Resources` : `${app}/resources`
if (!mac) accessSync(`${res}/server/node_modules/node-pty/build/Release/pty.node`)
accessSync(`${res}/${CURSOR_WORKER.to}`)
accessSync(`${res}/${CURSOR_HOOK.to}`)
if (mac) for (const f of CURSOR_NATIVE) accessSync(`${res}/server/node_modules/@cursor/sdk-darwin-arm64/${f}`) // the Cursor SDK's platform package shipped
accessSync(`${res}/server/node_modules/@anthropic-ai/claude-agent-sdk-${target}/claude`, constants.X_OK) // throws ENOENT/EACCES if the bundled claude binary is missing or not executable
const junk = findJunk(app)
if (junk.length) throw new Error(`bundle contains files that break the codesign seal:\n${junk.join('\n')}`)
const fuses = execFileSync('pnpm', ['exec', 'electron-fuses', 'read', '--app', mac ? app : `${app}/tabs`], { cwd: resolve(root, 'packages/desktop'), encoding: 'utf8' })
for (const want of ['RunAsNode is Disabled', 'EnableNodeOptionsEnvironmentVariable is Disabled', 'EnableNodeCliInspectArguments is Disabled', ...(mac ? ['EnableEmbeddedAsarIntegrityValidation is Enabled'] : []), 'OnlyLoadAppFromAsar is Enabled']) // Electron validates asar integrity on macOS and Windows only
  if (!fuses.includes(want)) throw new Error(`fuse check failed: expected "${want}"\n${fuses}`)
if (mac && env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') {
  const machos = execFileSync('find', [`${app}/Contents/Resources`, '-type', 'f', '(', '-name', '*.node', '-o', '-name', '*.dylib', '-o', '-perm', '+111', ')'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  for (const f of machos) if (/Mach-O/.test(execFileSync('file', [f], { encoding: 'utf8' }))) run('codesign', ['--verify', '--strict', f])
  run('codesign', ['--verify', '--deep', '--strict', app])
}
// The standalone `tabs` command for packaging/install.sh and the Homebrew cask: the same bundle the app carries, with its checksum. Release assets are published by hand (docs/cli.md).
const rel = resolve(root, 'packages/desktop/release')
copyFileSync(`${stage}/tabs/tabs.mjs`, `${rel}/tabs-cli.mjs`)
writeFileSync(`${rel}/tabs-cli.mjs.sha256`, `${createHash('sha256').update(readFileSync(`${rel}/tabs-cli.mjs`)).digest('hex')}  tabs-cli.mjs\n`)
