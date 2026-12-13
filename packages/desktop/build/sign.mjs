// electron-builder custom sign hook: electron-builder's default signer, but the Computer Use helper gets its own narrower entitlements.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const req = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
const { sign } = req('app-builder-lib/out/codeSign/macCodeSign.js')
const cuaEntitlements = resolve(import.meta.dirname, 'entitlements.computeruse.plist')

export default async function customSign(opts) {
  if (!opts.identity) {
    // package.mjs found no identity and chose an unsigned build (CSC_IDENTITY_AUTO_DISCOVERY=false): ad-hoc, since the fuse flip broke the linker signature and arm64 refuses unsigned code.
    // Any other missing identity (a CSC_* that did not resolve) still fails closed.
    if (process.env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') throw new Error('no signing identity: refusing to sign (fail closed)')
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', opts.app], { stdio: 'inherit' })
    return
  }
  const base = opts.optionsForFile
  const optionsForFile = (path) => /Boathouse Computer Use\.app(\/|$)/.test(path) ? { ...base(path), entitlements: cuaEntitlements } : base(path)
  return sign({ ...opts, optionsForFile })
}
