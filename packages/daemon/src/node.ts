import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { inLoginShell, installed } from './spawn.js'

/**
 * A Node for a script of ours that must outlive this process. Never the packaged app's own binary: its RunAsNode fuse is off (desktop/build/afterPack.mjs), so
 * `Tabs -e …` runs no script, it opens a second Tabs. Undefined: this computer has none that is new enough.
 */
export function helperNode(electron = !!process.versions.electron, found: () => string[] = () => installed('node'), shell: () => Promise<string | undefined> = () => inLoginShell('node')): string | Promise<string | undefined> {
  return electron ? lookUp(found(), shell) : process.execPath
}

async function lookUp(found: string[], shell: () => Promise<string | undefined>): Promise<string | undefined> {
  for (const bin of found) { const p = await realNode(bin); if (p) return p }
  const bin = await shell() // an old one from an installer often comes first, with the owner's own (nvm) known only here
  return bin && !found.includes(bin) ? realNode(bin) : undefined
}

/** Its own path: a version manager's stand-in picks one by folder. Undefined: too old, or it does not run (made for another processor, no version set). */
async function realNode(bin: string): Promise<string | undefined> {
  try {
    const p = (await promisify(execFile)(bin, ['-p', 'parseInt(process.versions.node) >= 18 && process.execPath'], { timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8' })).stdout.trim()
    return isAbsolute(p) ? p : undefined
  } catch { return undefined }
}
