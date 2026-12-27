// The server as it ships: the server, daemon and `tabs` bundles, their native modules and the files they read, in a layout BOATHOUSE_RESOURCES can point at.
// Shared by package.mjs (inside the desktop app) and server-release.mjs (on its own, for a server without the app). For this machine's system and processor.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { SANDBOX_FILES, keepFile } from './bundle-clean.mjs'
import { CURSOR_HOOK, CURSOR_PACKAGES, CURSOR_WORKER } from './cursor-stage.mjs'

export const root = resolve(import.meta.dirname, '..')
const mac = process.platform === 'darwin'
export const target = mac ? 'darwin-arm64' : `linux-${process.arch}` // suffix of the per-platform native packages and prebuilds
export const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts })
/** The desktop app's version. */
export const appVersion = () => JSON.parse(readFileSync(resolve(root, 'packages/desktop/package.json'), 'utf8')).version

// CJS deps inside an ESM bundle need require(); import.meta.dirname-style reads must not be used (use resourcePath()).
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', banner, logLevel: 'warning', external: ['better-sqlite3', 'node-pty'] }
/** One self-contained <name>.mjs in `outdir` for each entry of `entryPoints` (name -> source file). */
export const bundle = (entryPoints, outdir, define) => build({ ...common, absWorkingDir: root, ...(define && { define }), entryPoints, outdir, outExtension: { '.js': '.mjs' } })

/** Fills `stage`, an empty folder. /health reports the version and commit (loopback only); install-local's smoke test compares them with the build it just made. */
export async function stageServer(stage, buildVersion = appVersion()) {
  let buildCommit = 'unknown'
  try { buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() } catch { /* not a git checkout */ }
  const buildDefine = { 'process.env.TABS_BUILD_VERSION': JSON.stringify(buildVersion), 'process.env.TABS_BUILD_COMMIT': JSON.stringify(buildCommit) }
  await bundle({ server: 'packages/server/src/main.ts' }, `${stage}/server`, buildDefine)
  await bundle({ 'extract.worker': 'packages/server/src/uploads/extract.worker.ts', 'inspect.worker': 'packages/server/src/plugins/files/inspect.worker.ts', 'dbcheck.worker': 'packages/server/src/dbcheck.worker.ts' }, `${stage}/server`)
  await bundle({ daemon: 'packages/daemon/src/main.ts' }, `${stage}/daemon`)

  // The `tabs` command (Settings > About installs a launcher that runs this on the system Node).
  await bundle({ tabs: 'packages/daemon/src/tabs/main.ts' }, `${stage}/tabs`)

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
  return { version: buildVersion, commit: buildCommit }
}
