// electron-builder custom sign hook: electron-builder's default signer, but the Computer Use helper gets its own narrower entitlements.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const req = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
const { sign } = req('app-builder-lib/out/codeSign/macCodeSign.js')
const cuaEntitlements = resolve(import.meta.dirname, 'entitlements.computeruse.plist')

export default async function customSign(opts) {
  if (!opts.identity) throw new Error('no signing identity: refusing to sign (fail closed)') // electron-builder still calls the hook with a null identity when none was found
  const base = opts.optionsForFile
  const optionsForFile = (path) => /Boathouse Computer Use\.app(\/|$)/.test(path) ? { ...base(path), entitlements: cuaEntitlements } : base(path)
  return sign({ ...opts, optionsForFile })
}
