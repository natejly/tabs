// Compiles the Swift helpers in native/ into resources/native (darwin only; skips with a warning without swiftc, except in a release build).
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') process.exit(0)
/** A helper that cannot be built: a release (release.yml sets TABS_RELEASE_BUILD) must not ship without it, any other build goes on. */
const without = (why, then) => {
  if (process.env.TABS_RELEASE_BUILD === '1') throw new Error(`[build-sck] ${why}: a release needs every helper`)
  console.warn(`[build-sck] ${why}; ${then}`)
}
try {
  execFileSync('swiftc', ['--version'], { stdio: 'ignore' })
} catch {
  without('swiftc not found', 'skipping system-audio helper (it will be compiled on first use if swiftc appears)')
  process.exit(0)
}
const dest = join(root, 'resources/native')
mkdirSync(dest, { recursive: true })
const compile = (name, bin) => {
  execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native', name, 'main.swift'), '-o', join(dest, bin)], { stdio: 'inherit' })
}
compile('sck', 'boathouse-sck')
compile('render', 'boathouse-render')
compile('snap', 'boathouse-snap')
compile('ptt', 'boathouse-ptt') // Talk mode: global fn hold

// "Hey Tabby" listener: an app bundle, so TCC reads its microphone and speech usage strings.
const wakeApp = join(dest, 'boathouse-wake.app')
mkdirSync(join(wakeApp, 'Contents/MacOS'), { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/wake/main.swift'), '-o', join(wakeApp, 'Contents/MacOS/boathouse-wake')], { stdio: 'inherit' })
cpSync(join(root, 'native/wake/Info.plist'), join(wakeApp, 'Contents/Info.plist'))
execFileSync('codesign', ['-s', '-', '--force', wakeApp], { stdio: 'inherit' })

// Speech and action helpers as app bundles, so macOS reads their usage strings (microphone, speech) and Accessibility is granted to them, not to Tabs.
const bundle = (name, sources) => {
  const mac = join(dest, `boathouse-${name}.app/Contents/MacOS`)
  mkdirSync(mac, { recursive: true })
  execFileSync('swiftc', ['-O', '-swift-version', '5', ...sources.map((f) => join(root, 'native', name, f)), '-o', join(mac, `boathouse-${name}`)], { stdio: 'inherit' })
  cpSync(join(root, 'native', name, 'Info.plist'), join(dest, `boathouse-${name}.app/Contents/Info.plist`))
}
bundle('stt', ['main.swift'])
bundle('act', ['common.swift', 'main.swift'])

// Apple's on-device recogniser (SpeechAnalyzer) needs the macOS 26 SDK (Xcode 26). Older toolchains skip it: Apple speech is then simply not offered.
try {
  execFileSync('xcrun', ['swiftc', '-O', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos26.0`,
    join(root, 'native/apple-speech/AppleSpeech.swift'), join(root, 'native/apple-speech/AppleSpeechEngine.swift'), '-o', join(dest, 'boathouse-apple-speech')], { stdio: 'inherit' })
} catch {
  without('Apple speech helper needs Xcode 26 or later', 'skipping (on-device Apple speech will not be offered in this build)')
}

// Computer Use helper: its own app so Accessibility / Screen Recording are granted to it, not to Boathouse. Bundles agent-desktop (arm64 only).
const cuaApp = join(dest, 'Boathouse Computer Use.app')
const cuaMac = join(cuaApp, 'Contents/MacOS')
const cuaAd = join(cuaApp, 'Contents/Resources/agent-desktop')
mkdirSync(cuaMac, { recursive: true })
mkdirSync(cuaAd, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/shared/common.swift'), join(root, 'native/computeruse/main.swift'), '-o', join(cuaMac, 'boathouse-computeruse')], { stdio: 'inherit' })
cpSync(join(root, 'native/computeruse/Info.plist'), join(cuaApp, 'Contents/Info.plist'))
// Dev build only: an ad-hoc helper otherwise refuses run/prompt. scripts/package.mjs strips this key from the staged release copy.
execFileSync('/usr/bin/plutil', ['-insert', 'BHDevAllowSameUser', '-bool', 'YES', join(cuaApp, 'Contents/Info.plist')])
const adBin = join(root, '../server/node_modules/agent-desktop/bin')
for (const f of ['agent-desktop-darwin-arm64', 'agent-desktop-macos-helper-darwin-arm64']) {
  try { cpSync(join(adBin, f), join(cuaAd, f)); chmodSync(join(cuaAd, f), 0o755) } catch { without(`${f} not found`, 'Computer Use helper will lack agent-desktop') }
}
// Inner binaries first, then the bundle (ad-hoc; release signing re-signs with the Developer ID).
const sign = (p) => execFileSync('codesign', ['-s', '-', '--force', p], { stdio: 'inherit' })
for (const f of ['agent-desktop-darwin-arm64', 'agent-desktop-macos-helper-darwin-arm64']) try { sign(join(cuaAd, f)) } catch { /* missing above */ }
sign(join(cuaMac, 'boathouse-computeruse'))
sign(cuaApp)
