// pnpm package: bundle server+daemon, stage native modules/docs, build the desktop app, run electron-builder (signs with CSC_*, else the local "Grain Local Signing" identity, else ad-hoc).
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { accessSync, chmodSync, constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { SANDBOX_FILES, findJunk, keepFile } from './bundle-clean.mjs'
import { CURSOR_HOOK, CURSOR_NATIVE, CURSOR_PACKAGES, CURSOR_WORKER } from './cursor-stage.mjs'

const root = resolve(import.meta.dirname, '..')
const stage = resolve(root, '.stage')
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts })
rmSync(stage, { recursive: true, force: true })

// CJS deps inside an ESM bundle need require(); import.meta.dirname-style reads must not be used (use resourcePath()).
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', banner, logLevel: 'warning', external: ['better-sqlite3', 'node-pty'] }
await build({ ...common, entryPoints: { server: 'packages/server/src/main.ts' }, outdir: `${stage}/server`, outExtension: { '.js': '.mjs' } })
await build({ ...common, entryPoints: { 'extract.worker': 'packages/server/src/uploads/extract.worker.ts' }, outdir: `${stage}/server`, outExtension: { '.js': '.mjs' } })
await build({ ...common, entryPoints: { daemon: 'packages/daemon/src/main.ts' }, outdir: `${stage}/daemon`, outExtension: { '.js': '.mjs' } })

// better-sqlite3 13 and node-pty are N-API: one prebuilt binary per platform serves Node 22 and Electron (no per-ABI rebuild). The staged copy gets the arm64 binary only; the workspace copy is untouched.
const bsqlDir = resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('better-sqlite3/package.json'), '..')
const ptyVersion = JSON.parse(readFileSync(resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('node-pty/package.json')), 'utf8')).version
const bsqlVersion = JSON.parse(readFileSync(resolve(bsqlDir, 'package.json'), 'utf8')).version
mkdirSync(`${stage}/server`, { recursive: true })
writeFileSync(`${stage}/server/package.json`, '{"private":true,"type":"module"}')
// The SDK require.resolve()s its native claude binary from the bundle's location, so stage it beside better-sqlite3 (same version as the SDK).
const sdkDir = resolve(createRequire(resolve(root, 'packages/server/package.json')).resolve('@anthropic-ai/claude-agent-sdk'), '..') // bare id: the SDK's exports hide ./package.json; sdk.mjs sits at the package root
const sdkVersion = JSON.parse(readFileSync(resolve(sdkDir, 'package.json'), 'utf8')).version
const cursorVersion = JSON.parse(readFileSync(resolve(root, 'packages/server/package.json'), 'utf8')).dependencies['@cursor/sdk'] // pinned exact; the Cursor worker (run outside the bundle) imports it from Resources/server/node_modules
run('npm', ['install', `better-sqlite3@${bsqlVersion}`, `node-pty@${ptyVersion}`, `@anthropic-ai/claude-agent-sdk-darwin-arm64@${sdkVersion}`, ...CURSOR_PACKAGES.map((p) => `${p}@${cursorVersion}`), '--no-save', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: `${stage}/server` })
for (const f of readdirSync(`${stage}/server/node_modules/better-sqlite3/prebuilds`)) if (f !== 'darwin-arm64.node') rmSync(`${stage}/server/node_modules/better-sqlite3/prebuilds/${f}`)
// node-pty is N-API (one prebuilt pty.node serves Node and Electron), so --ignore-scripts is enough. Keep the darwin prebuilds only and make spawn-helper executable (npm drops the bit).
for (const d of ['win32-x64', 'win32-arm64', 'darwin-x64']) rmSync(`${stage}/server/node_modules/node-pty/prebuilds/${d}`, { recursive: true, force: true })
rmSync(`${stage}/server/node_modules/node-pty/third_party`, { recursive: true, force: true })
chmodSync(`${stage}/server/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper`, 0o755)
for (const f of ['bin/cursorsandbox', 'bin/rg']) chmodSync(`${stage}/server/node_modules/@cursor/sdk-darwin-arm64/${f}`, 0o755) // npm may drop the exec bit, as for spawn-helper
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
run('node', ['scripts/local-bins.mjs', '--out', `${stage}/bin`]) // whisper-cli, whisper-server, llama-server + dylibs (cached outside .stage)
for (const bin of ['boathouse-sck', 'boathouse-ptt', 'boathouse-render', 'boathouse-notch', 'boathouse-wake.app', 'boathouse-stt.app', 'boathouse-act.app', 'Boathouse Computer Use.app']) { // built by the desktop build; signed with the app via Resources/bin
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
if (!env.CSC_LINK && !env.CSC_NAME) {
  let ids = ''
  try { ids = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }) } catch { /* treat as not found */ }
  if (ids.includes(`"${LOCAL_IDENTITY}"`)) { env.CSC_NAME = LOCAL_IDENTITY; env.BOATHOUSE_LOCAL_SIGN = '1'; console.log(`signing with local identity "${LOCAL_IDENTITY}"`) }
  else {
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
    console.warn(`WARNING: no CSC_LINK/CSC_NAME and no "${LOCAL_IDENTITY}" identity: the app will be ad-hoc signed and the Boathouse Computer Use helper will refuse native Mac control (why: unsigned). Set CSC_NAME to a local code-signing identity to fix it.`)
  }
}
run('pnpm', ['exec', 'electron-builder', '--mac', '--arm64', '--publish', 'never', '--config', 'electron-builder.config.mjs'], { cwd: resolve(root, 'packages/desktop'), env })

// Post-build checks on the produced app: the SDK's native claude binary shipped (extraResources, outside app.asar), fuses as intended and (when signing) every Mach-O under Resources signed.
const app = resolve(root, 'packages/desktop/release/mac-arm64/Boathouse.app')
accessSync(`${app}/Contents/Resources/server/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`, constants.X_OK) // throws ENOENT/EACCES if the bundled claude binary is missing or not executable
for (const f of CURSOR_NATIVE) accessSync(`${app}/Contents/Resources/server/node_modules/@cursor/sdk-darwin-arm64/${f}`) // the Cursor SDK's platform package shipped
accessSync(`${app}/Contents/Resources/${CURSOR_WORKER.to}`)
accessSync(`${app}/Contents/Resources/${CURSOR_HOOK.to}`)
const junk = findJunk(app)
if (junk.length) throw new Error(`bundle contains files that break the codesign seal:\n${junk.join('\n')}`)
const fuses = execFileSync('pnpm', ['exec', 'electron-fuses', 'read', '--app', app], { cwd: resolve(root, 'packages/desktop'), encoding: 'utf8' })
for (const want of ['RunAsNode is Disabled', 'EnableNodeOptionsEnvironmentVariable is Disabled', 'EnableNodeCliInspectArguments is Disabled', 'EnableEmbeddedAsarIntegrityValidation is Enabled', 'OnlyLoadAppFromAsar is Enabled'])
  if (!fuses.includes(want)) throw new Error(`fuse check failed: expected "${want}"\n${fuses}`)
if (env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') {
  const machos = execFileSync('find', [`${app}/Contents/Resources`, '-type', 'f', '(', '-name', '*.node', '-o', '-name', '*.dylib', '-o', '-perm', '+111', ')'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  for (const f of machos) if (/Mach-O/.test(execFileSync('file', [f], { encoding: 'utf8' }))) run('codesign', ['--verify', '--strict', f])
  run('codesign', ['--verify', '--deep', '--strict', app])
}
