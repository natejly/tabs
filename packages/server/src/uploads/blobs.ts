import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ID = /^[0-9a-f]{64}$/
const dir = (root: string) => path.join(root, 'blobs')
export const sha256 = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

/** Content-addressed: returns the sha256, writing only when it is new. */
export function putBlob(root: string, bytes: Buffer): string {
  const id = sha256(bytes)
  const f = path.join(dir(root), id)
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
    const tmp = `${f}.${process.pid}.tmp`
    fs.writeFileSync(tmp, bytes, { mode: 0o600 })
    fs.renameSync(tmp, f)
  }
  return id
}
export const readBlob = (root: string, id: string): Buffer | undefined => {
  if (!ID.test(id)) return undefined
  try { return fs.readFileSync(path.join(dir(root), id)) } catch { return undefined }
}
/** Delete every blob not in `referenced`; returns how many went. */
export function sweepBlobs(root: string, referenced: Set<string>): number {
  let n = 0
  let names: string[] = []
  try { names = fs.readdirSync(dir(root)) } catch { return 0 }
  for (const f of names) {
    if (ID.test(f) && !referenced.has(f)) { fs.rmSync(path.join(dir(root), f), { force: true }); n++ }
  }
  try { // the extracted text cached next to a blob goes with it
    for (const f of fs.readdirSync(path.join(root, 'blobtext'))) if (!referenced.has(f.replace(/\.txt$/, ''))) fs.rmSync(path.join(root, 'blobtext', f), { force: true })
  } catch { /* no cache yet */ }
  return n
}
