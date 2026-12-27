// The Swift helpers and local speech and model binaries in Contents/Resources/bin of the Mac app. One list for package.mjs (staging) and release-check.mjs (is each one in the app?).
import { cpSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

/** Compiled by packages/desktop/scripts/build-sck.mjs into packages/desktop/resources/native. */
export const HELPERS = ['boathouse-sck', 'boathouse-render', 'boathouse-snap', 'boathouse-apple-speech', 'boathouse-ptt', 'boathouse-wake.app', 'boathouse-stt.app', 'boathouse-act.app', 'Boathouse Computer Use.app']
/** Made by scripts/local-bins.mjs. */
export const LOCAL_BINS = ['whisper-cli', 'whisper-server', 'llama-server']

const CUA = 'Boathouse Computer Use.app/Contents'
/** Every program a complete app has in Resources/bin: a bundle can be there and still lack its program. */
export const PROGRAMS = [
  ...HELPERS.filter((h) => !h.endsWith('.app')),
  ...['wake', 'stt', 'act'].map((n) => `boathouse-${n}.app/Contents/MacOS/boathouse-${n}`),
  `${CUA}/MacOS/boathouse-computeruse`, `${CUA}/Resources/agent-desktop/agent-desktop-darwin-arm64`, `${CUA}/Resources/agent-desktop/agent-desktop-macos-helper-darwin-arm64`,
  ...LOCAL_BINS,
]

/** Set by .github/workflows/release.yml, in a practice run too: a helper that could not be built then stops the build. Any other build goes on without it. */
export const releaseBuild = (env = process.env) => env.TABS_RELEASE_BUILD === '1'

/** Copies the helpers the desktop build made; they are signed with the app. */
export function stageHelpers(from, to, release = releaseBuild()) {
  const missing = HELPERS.filter((h) => !existsSync(resolve(from, h)))
  if (release && missing.length) throw new Error(`a release needs every helper, and these were not built: ${missing.join(', ')}`)
  for (const h of HELPERS) if (!missing.includes(h)) cpSync(resolve(from, h), resolve(to, h), { recursive: true })
}
