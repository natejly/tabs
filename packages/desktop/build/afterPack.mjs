// Flips Electron fuses on the packed app, before electron-builder signs it (builder 25 has no `electronFuses` option).
// RunAsNode off: the server/daemon run as utilityProcess children, so nothing needs ELECTRON_RUN_AS_NODE, and an attacker
// can no longer run arbitrary Node through the signed binary. NODE_OPTIONS / --inspect off. The asar is integrity-checked
// (hash in Info.plist, written by electron-builder) and is the only place app code is loaded from.
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses'
import { join } from 'node:path'

export default async function afterPack(context) {
  const plat = context.electronPlatformName
  if (plat !== 'darwin' && plat !== 'linux') return
  const app = plat === 'darwin' ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`) : join(context.appOutDir, context.packager.executableName)
  await flipFuses(app, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: plat === 'darwin', // arm64 refuses a modified binary with a stale signature; real signing replaces this
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: plat === 'darwin', // Electron checks asar integrity on macOS and Windows only
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  })
}
