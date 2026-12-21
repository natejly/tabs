// Flips Electron fuses on the packed app, before electron-builder signs it (builder 25 has no `electronFuses` option).
// RunAsNode off: the server/daemon run as utilityProcess children, so nothing needs ELECTRON_RUN_AS_NODE, and an attacker
// can no longer run arbitrary Node through the signed binary. NODE_OPTIONS / --inspect off. The asar is integrity-checked
// (hash in Info.plist, written by electron-builder) and is the only place app code is loaded from.
//
// NM-023: on macOS it also compiles build/Tabs.icon (Icon Composer) into Contents/Resources/Assets.car, so macOS 26 and later draws the
// real layered icon instead of putting icon.icns in a grey plate. Info.plist names it (mac.extendInfo.CFBundleIconName = 'Tabs');
// icon.icns stays for older systems. Packaged-untested: a compile check is `node build/afterPack.mjs --compile-icon <outDir>`.
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const ICON_NAME = 'Tabs'

/** The actool argument list (no shell: execFile takes it as an array). */
export const actoolArgs = (iconDir, resources, partialPlist) => [
  'actool', iconDir, '--compile', resources, '--app-icon', ICON_NAME, '--platform', 'macosx',
  '--minimum-deployment-target', '26.0', '--output-partial-info-plist', partialPlist,
]

/** Compiles the .icon into `resources`; resolves false (and says why) when Xcode's actool is missing, so a build on a bare machine still packages with icon.icns. */
export async function compileIcon(resources, iconDir = resolve(import.meta.dirname, `${ICON_NAME}.icon`)) {
  if (!existsSync(iconDir)) return false
  mkdirSync(resources, { recursive: true })
  const partial = join(mkdtempSync(join(tmpdir(), 'tabs-icon-')), 'partial.plist')
  try {
    await run('xcrun', actoolArgs(iconDir, resources, partial))
  } catch (e) {
    console.warn(`[afterPack] actool failed, the app keeps icon.icns only: ${e instanceof Error ? e.message.split('\n')[0] : e}`)
    return false
  }
  return existsSync(join(resources, 'Assets.car'))
}

export default async function afterPack(context) {
  const plat = context.electronPlatformName
  if (plat !== 'darwin' && plat !== 'linux') return
  const app = plat === 'darwin' ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`) : join(context.appOutDir, context.packager.executableName)
  if (plat === 'darwin') await compileIcon(join(app, 'Contents', 'Resources'))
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

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--compile-icon') {
  const ok = await compileIcon(resolve(process.argv[3] ?? '.'))
  console.log(ok ? 'Assets.car written' : 'icon not compiled')
  process.exit(ok ? 0 : 1)
}
