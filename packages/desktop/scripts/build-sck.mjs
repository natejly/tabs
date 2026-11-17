// Compiles native/sck/main.swift -> resources/native/boathouse-sck (darwin only; skips with a warning without swiftc).
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') process.exit(0)
try {
  execFileSync('swiftc', ['--version'], { stdio: 'ignore' })
} catch {
  console.warn('[build-sck] swiftc not found; skipping system-audio helper (it will be compiled on first use if swiftc appears)')
  process.exit(0)
}
const dest = join(root, 'resources/native')
mkdirSync(dest, { recursive: true })
const compile = (name, bin) => {
  execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native', name, 'main.swift'), '-o', join(dest, bin)], { stdio: 'inherit' })
}
compile('sck', 'boathouse-sck')
compile('ptt', 'boathouse-ptt')
compile('render', 'boathouse-render')
const wakeMac = join(dest, 'boathouse-wake.app/Contents/MacOS')
mkdirSync(wakeMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/wake/main.swift'), '-o', join(wakeMac, 'boathouse-wake')], { stdio: 'inherit' })
cpSync(join(root, 'native/wake/Info.plist'), join(dest, 'boathouse-wake.app/Contents/Info.plist'))
const sttMac = join(dest, 'boathouse-stt.app/Contents/MacOS')
mkdirSync(sttMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/stt/main.swift'), '-o', join(sttMac, 'boathouse-stt')], { stdio: 'inherit' })
cpSync(join(root, 'native/stt/Info.plist'), join(dest, 'boathouse-stt.app/Contents/Info.plist'))
const actMac = join(dest, 'boathouse-act.app/Contents/MacOS')
mkdirSync(actMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/act/common.swift'), join(root, 'native/act/main.swift'), '-o', join(actMac, 'boathouse-act')], { stdio: 'inherit' })
cpSync(join(root, 'native/act/Info.plist'), join(dest, 'boathouse-act.app/Contents/Info.plist'))

// Computer Use helper: its own app so Accessibility / Screen Recording are granted to it, not to Boathouse. Bundles agent-desktop (arm64 only).
const cuaApp = join(dest, 'Boathouse Computer Use.app')
const cuaMac = join(cuaApp, 'Contents/MacOS')
const cuaAd = join(cuaApp, 'Contents/Resources/agent-desktop')
mkdirSync(cuaMac, { recursive: true })
mkdirSync(cuaAd, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/act/common.swift'), join(root, 'native/computeruse/main.swift'), '-o', join(cuaMac, 'boathouse-computeruse')], { stdio: 'inherit' })
cpSync(join(root, 'native/computeruse/Info.plist'), join(cuaApp, 'Contents/Info.plist'))
// Dev build only: an ad-hoc helper otherwise refuses run/prompt. scripts/package.mjs strips this key from the staged release copy.
execFileSync('/usr/bin/plutil', ['-insert', 'BHDevAllowSameUser', '-bool', 'YES', join(cuaApp, 'Contents/Info.plist')])
const adBin = join(root, '../server/node_modules/agent-desktop/bin')
for (const f of ['agent-desktop-darwin-arm64', 'agent-desktop-macos-helper-darwin-arm64']) {
  try { cpSync(join(adBin, f), join(cuaAd, f)); chmodSync(join(cuaAd, f), 0o755) } catch { console.warn(`[build-sck] ${f} not found; Computer Use helper will lack agent-desktop`) }
}
// Inner binaries first, then the bundle (ad-hoc; release signing re-signs with the Developer ID).
const sign = (p) => execFileSync('codesign', ['-s', '-', '--force', p], { stdio: 'inherit' })
for (const f of ['agent-desktop-darwin-arm64', 'agent-desktop-macos-helper-darwin-arm64']) try { sign(join(cuaAd, f)) } catch { /* missing above */ }
sign(join(cuaMac, 'boathouse-computeruse'))
sign(cuaApp)
