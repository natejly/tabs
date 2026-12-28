import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { resolveCommand } from './spawn.js'

/**
 * A Node for a script of ours that must outlive this process. Never the packaged app's own binary: its RunAsNode fuse is off (desktop/build/afterPack.mjs), so
 * `Tabs -e …` runs no script, it opens a second Tabs. The computer's own Node is asked for its real path (a version manager's stand-in picks one by folder). Undefined: there is none.
 */
export function helperNode(electron = !!process.versions.electron, find: () => Promise<string | undefined> = () => resolveCommand('node')): string | Promise<string | undefined> {
  return electron ? find().then((bin) => bin && realNode(bin)) : process.execPath
}

const realNode = (bin: string): Promise<string | undefined> => new Promise((res) => {
  execFile(bin, ['-p', 'parseInt(process.versions.node) >= 18 && process.execPath'], { timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8' }, (e, out) => {
    const p = String(out ?? '').trim()
    res(!e && isAbsolute(p) ? p : undefined)
  })
})
