// Unsigned by default. Signing: CSC_LINK + CSC_KEY_PASSWORD (or a keychain identity via CSC_NAME). Notarizing: APPLE_ID,
// APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID, or an App Store Connect API key: APPLE_API_KEY (path to the .p8), APPLE_API_KEY_ID, APPLE_API_ISSUER. scripts/package.mjs sets CSC_IDENTITY_AUTO_DISCOVERY=false when none is given.
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { CURSOR_NATIVE } from '../../scripts/cursor-stage.mjs'

// Extra Mach-O files under Resources, signed explicitly (with the same identity + inherit entitlements) when signing is on.
// osx-sign also walks Resources for binaries; listing them makes the intent explicit and fails loudly if one goes missing.
const bin = resolve(import.meta.dirname, '../../.stage/bin')
const sttBin = 'boathouse-stt.app/Contents/MacOS/boathouse-stt'
const actBin = 'boathouse-act.app/Contents/MacOS/boathouse-act'
// The Computer Use helper: its main executable and the two bundled agent-desktop Mach-Os are signed individually, then the bundle seals them (the daemon pins its designated requirement: docs/shipping.md).
const cuaApp = 'Boathouse Computer Use.app'
const cuaBins = [`${cuaApp}/Contents/MacOS/boathouse-computeruse`, `${cuaApp}/Contents/Resources/agent-desktop/agent-desktop-darwin-arm64`, `${cuaApp}/Contents/Resources/agent-desktop/agent-desktop-macos-helper-darwin-arm64`]
const binaries = [
  'Contents/Resources/server/node_modules/better-sqlite3/prebuilds/darwin-arm64.node',
  'Contents/Resources/server/node_modules/node-pty/prebuilds/darwin-arm64/pty.node',
  'Contents/Resources/server/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper',
  'Contents/Resources/server/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude',
  ...CURSOR_NATIVE.map((f) => `Contents/Resources/server/node_modules/@cursor/sdk-darwin-arm64/${f}`),
  ...(existsSync(bin) ? readdirSync(bin).filter((f) => !f.startsWith('.') && f !== 'boathouse-stt.app' && f !== 'boathouse-act.app' && f !== cuaApp).map((f) => `Contents/Resources/bin/${f}`) : []),
  ...[sttBin, actBin].filter((f) => existsSync(resolve(bin, f))).map((f) => `Contents/Resources/bin/${f}`),
  ...cuaBins.filter((f) => existsSync(resolve(bin, f))).map((f) => `Contents/Resources/bin/${f}`),
]

const env = process.env
const notarize = Boolean((env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) || (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER))
// The one build that may drop the hardened runtime: scripts/package.mjs picked "Grain Local Signing" itself. A stray BOATHOUSE_LOCAL_SIGN in the shell or CI never turns it off
// for a real identity (CSC_LINK, any other CSC_NAME) or a notarized build.
const localSelfSigned = env.BOATHOUSE_LOCAL_SIGN === '1' && env.CSC_NAME === 'Grain Local Signing' && !env.CSC_LINK && !notarize

export default {
  appId: 'com.natejly.boathouse',
  productName: 'Tabs',
  directories: { output: 'release', buildResources: 'build' },
  files: ['out/**', 'build/icon.png', 'build/tray*Template*.png', 'package.json'],
  // .stage/ is assembled by scripts/package.mjs: server/ daemon/ (bundles + native modules), docs/. Future compiled helpers
  // (Swift meetings) go to .stage/bin/; they are signed with the same identity as the app (see scripts/package.mjs).
  extraResources: [{ from: '../../.stage', to: '.', filter: ['**/*'] }],
  asar: true,
  // http and https make Tabs selectable as the default browser (Settings > Browser); html files open as a page tab. Nothing registers until the owner asks.
  protocols: [{ name: 'Tabs', schemes: ['boathouse', 'grokbot-clone'] }, { name: 'Web site URL', schemes: ['http', 'https'] }],
  // html opens as a page tab; the rest are Alternate (never the default), so a file dropped on the Dock icon or sent with Open With attaches to the front chat (NM-023).
  fileAssociations: [
    { ext: ['html', 'htm'], name: 'HTML document', role: 'Viewer', rank: 'Alternate' },
    { ext: ['pdf', 'txt', 'md', 'csv', 'json', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'docx', 'xlsx'], name: 'Attachment', role: 'Viewer', rank: 'Alternate' },
  ],
  afterPack: 'build/afterPack.mjs',
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }, { target: 'zip', arch: ['arm64'] }, { target: 'dir', arch: ['arm64'] }],
    icon: 'build/icon.icns', // older systems; macOS 26 reads Assets.car (build/Tabs.icon, compiled in afterPack.mjs)
    category: 'public.app-category.productivity',
    // Off only for the self-signed local identity (see localSelfSigned): library validation needs a Team ID, which a self-signed cert lacks, so dyld rejects Electron Framework and every helper dies.
    hardenedRuntime: !localSelfSigned,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    sign: 'build/sign.mjs', // narrows the Computer Use helper's entitlements and ad-hoc signs when package.mjs chose an unsigned build; otherwise electron-builder's default signer
    binaries,
    notarize,
    extendInfo: {
      CFBundleIconName: 'Tabs',
      NSMicrophoneUsageDescription: 'Tabs uses the microphone to record meetings, and for a website in a Browser tab when you allow it.',
      NSLocationUsageDescription: 'Tabs shares your location only when you allow a website in a Browser tab to use it.',
      NSLocationWhenInUseUsageDescription: 'Tabs shares your location only when you allow a website in a Browser tab to use it.',
      NSCameraUsageDescription: 'Tabs uses the camera only when you allow a website in a Browser tab to use it.',
      NSScreenCaptureUsageDescription: 'Tabs captures the screen and system audio to record and summarize meetings.',
      NSAppleEventsUsageDescription: 'Tabs controls Messages to read and send iMessages on your behalf.',
    },
  },
  // Unpacked and unsigned, for this machine: `pnpm install-local` copies it to ~/.local/opt/Tabs and writes the launcher entry. No auto-update.
  linux: { target: [{ target: 'dir' }], executableName: 'tabs', icon: 'build/icon.png', category: 'Office' },
  // Update feed: electron-builder writes latest-mac.yml (or beta-mac.yml when the app version has a -beta.N suffix; the channel comes from the version) next to the zip. The zip target above is required by electron-updater's MacUpdater.
  // Private repo: the app reads releases with BOATHOUSE_GH_TOKEN (see src/main/updater.ts). electron-builder never publishes here
  // (publish: never is passed by `pnpm package`).
  publish: [{ provider: 'github', owner: 'natejly', repo: 'tabs', private: true }],
}
