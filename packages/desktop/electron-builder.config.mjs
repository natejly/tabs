// Unsigned by default. Signing: CSC_LINK + CSC_KEY_PASSWORD (or a keychain identity via CSC_NAME). Notarizing: APPLE_ID,
// APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID. scripts/package.mjs sets CSC_IDENTITY_AUTO_DISCOVERY=false when none is given.
export default {
  appId: 'com.natejly.boathouse',
  productName: 'Boathouse',
  directories: { output: 'release', buildResources: 'build' },
  files: ['out/**', 'build/icon.png', 'build/trayTemplate*.png', 'package.json'],
  // .stage/ is assembled by scripts/package.mjs: server/ daemon/ (bundles + native modules), docs/. Future compiled helpers
  // (Swift meetings/speech) go to .stage/bin/; they are signed with the same identity as the app (see scripts/package.mjs).
  extraResources: [{ from: '../../.stage', to: '.', filter: ['**/*'] }],
  asar: true,
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }, { target: 'dir', arch: ['arm64'] }],
    icon: 'build/icon.icns',
    category: 'public.app-category.productivity',
    hardenedRuntime: true,
    notarize: Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID),
    extendInfo: { NSMicrophoneUsageDescription: 'Boathouse uses the microphone for voice conversations.' },
  },
  // Private repo: the app reads releases with BOATHOUSE_GH_TOKEN (see src/main/updater.ts). electron-builder never publishes here
  // (publish: never is passed by `pnpm package`).
  publish: [{ provider: 'github', owner: 'natejly', repo: 'boathouse', private: true }],
}
