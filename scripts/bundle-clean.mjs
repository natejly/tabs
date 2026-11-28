// Dev junk that must not ship: .pyc/__pycache__ inside the bundle break the codesign seal.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// cpSync filter: false = skip. Paths are absolute; only the basename matters.
export const keepFile = (src) => !/^(__pycache__|\.DS_Store|test_.*\.py|.*\.pyc)$/.test(src.split(/[\\/]/).pop())

// Relative paths of junk found under dir (does not descend into a junk dir twice).
export function findJunk(dir, rel = '') {
  const out = []
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = join(rel, e.name)
    if (e.name === '__pycache__' || e.name.endsWith('.pyc')) out.push(r)
    else if (e.isDirectory()) out.push(...findJunk(dir, r))
  }
  return out
}

// Sandbox toolchain locks (packages/server/src/sandbox) -> Resources/sandbox (RUNTIME_FILES in runtime.ts); the deck plugin's vendored render/check scripts (plugins/genui/deck/py) -> Resources/deck/py (DECK_PY).
export const SANDBOX_FILES = ['requirements.lock.txt', 'package.json', 'package-lock.json']
