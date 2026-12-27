// pnpm package: bundle server+daemon, stage native modules/docs, build the desktop app, run electron-builder (signs with CSC_*, else the local "Grain Local Signing" identity, else ad-hoc).
// macOS builds Tabs.app (arm64). Linux builds an unpacked, unsigned app for this machine's arch in release/linux-unpacked.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findJunk } from './bundle-clean.mjs'
import { CURSOR_HOOK, CURSOR_NATIVE, CURSOR_WORKER } from './cursor-stage.mjs'
import { root, run, stageServer, target } from './stage-server.mjs'

const stage = resolve(root, '.stage')
const mac = process.platform === 'darwin'
if (!mac && process.platform !== 'linux') throw new Error(`pnpm package supports macOS and Linux, not ${process.platform}`)
rmSync(stage, { recursive: true, force: true })

await stageServer(stage)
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
