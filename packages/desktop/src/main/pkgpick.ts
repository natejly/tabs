import fs from 'node:fs'
import path from 'node:path'
import type { PickedPackage } from '@boathouse/protocol'

const TEXT = ['.md', '.txt', '.json', '.yaml', '.yml', '.csv']
const SKIP = new Set(['.git', '.DS_Store', 'node_modules'])
const MAX_FILES = 200
const MAX_FILE = 1_000_000
const MAX_ZIP = 5_000_000

/**
 * Read a package the owner picked (folder or .zip) so the renderer can send it to the server, which may be on another machine.
 * Only text files are read; a file of any other type is sent as a name with empty text so the server refuses it by name.
 */
export function readPackage(p: string): PickedPackage {
  const st = fs.statSync(p)
  const name = path.basename(p)
  if (st.isFile()) {
    if (st.size > MAX_ZIP) throw new Error('The zip is larger than 5 MB.')
    return { kind: 'zip', name, data: new Uint8Array(fs.readFileSync(p)) }
  }
  const files: Record<string, string> = {}
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(p, rel), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) {
        if (Object.keys(files).length >= MAX_FILES) throw new Error(`The folder has more than ${MAX_FILES} files.`)
        const abs = path.join(p, r)
        if (!TEXT.includes(path.extname(e.name).toLowerCase())) files[r] = ''
        else if (fs.statSync(abs).size > MAX_FILE) throw new Error(`${r} is larger than 1 MB.`)
        else files[r] = fs.readFileSync(abs, 'utf8')
      }
    }
  }
  walk('')
  return { kind: 'folder', name, files }
}
