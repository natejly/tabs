// Sign a plugin folder: pnpm sign-plugin <folder> [--key <pem>]
// Reads the folder the way the server reads a folder upload, so the hash covers exactly the files the server will keep.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SIGNATURE, signFiles, trust } from '../packages/server/src/plugins/packages/signing.js'
import { fromFolder, validate } from '../packages/server/src/plugins/packages/validate.js'

const args = process.argv.slice(2)
const k = args.indexOf('--key')
const keyArg = k >= 0 ? args.splice(k, 2)[1] : undefined
const folderArg = args[0]
if (!folderArg) { console.error('Usage: pnpm sign-plugin <folder> [--key <pem>]'); process.exit(1) }
const folder = path.resolve(process.env.INIT_CWD ?? process.cwd(), folderArg) // pnpm runs us from another package dir
const keyPath = path.resolve(keyArg ?? path.join(os.homedir(), '.boathouse-signing', 'plugin-signing-ed25519.pem'))

const rec: Record<string, string> = {}
const walk = (rel: string): void => {
  for (const e of fs.readdirSync(path.join(folder, rel), { withFileTypes: true })) {
    if (e.name === '.git') continue
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) walk(r)
    else if (e.isFile()) {
      if (fs.statSync(path.join(folder, r)).mode & 0o111) { console.log(`Skipping ${r}: executable bit set (the server drops these when it reads a zip)`); continue }
      rec[r] = fs.readFileSync(path.join(folder, r), 'utf8')
    }
  }
}
walk('')

const files = fromFolder(rec, true) // same lenient read as an upload
const v = validate(files)
if (!v.ok) { console.error(`Not signing: the folder is not a valid plugin.\n${v.problems.join('\n')}`); process.exit(1) }

const pem = fs.readFileSync(keyPath, 'utf8')
const keyId = crypto.createHash('sha256').update(crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('base64url')
if (!trust.keys.some((t) => t.id === keyId)) console.warn(`Warning: key ${keyId} is not pinned in Boathouse; installs will refuse this signature.`)
const sig = signFiles(v.files, pem, keyId)
fs.writeFileSync(path.join(folder, SIGNATURE), JSON.stringify(sig, null, 2) + '\n')
console.log(`Signed ${v.manifest.id}@${v.manifest.version} with key ${keyId}\nsha256 ${sig.sha256}\nWrote ${path.join(folder, SIGNATURE)}`)
