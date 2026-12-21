import { spawn, type ChildProcess } from 'node:child_process'
import type { PluginManifest } from '../types.js'
import { BusySet } from './awake.js'

/** Release the hold this long after the last run ends, so a short gap between turns does not let the Mac nap. */
const GRACE_MS = 60_000

/**
 * A server running without the desktop app (a headless Mac) keeps itself awake while work runs: `caffeinate -i -w <pid>`.
 * With the desktop app hosting the server, desktop main holds an Electron powerSaveBlocker instead (BOATHOUSE_DESKTOP_HOST=1), so this stays out.
 */
const keepawake: PluginManifest = {
  id: 'keepawake',
  halt: () => 0, // no agent work
  name: 'Keep awake',
  icon: 'activity',
  version: '1.0.0',
  description: 'A headless Mac stays awake while Bots and coding sessions work',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  start(ctx) {
    if (process.platform !== 'darwin' || process.env.BOATHOUSE_DESKTOP_HOST === '1') return () => {}
    const busy = new BusySet()
    let child: ChildProcess | undefined
    let release: NodeJS.Timeout | undefined
    const stop = () => { clearTimeout(release); release = undefined; child?.kill(); child = undefined }
    const sync = () => {
      if (busy.size > 0 && ctx.settings.get().keepAwake) {
        clearTimeout(release); release = undefined
        if (!child) {
          const c = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
          c.on('error', () => { if (child === c) child = undefined }) // no caffeinate: nothing to hold
          c.on('exit', () => { if (child === c) child = undefined })
          c.unref()
          child = c
        }
      } else if (child && !release) { release = setTimeout(stop, GRACE_MS); release.unref() }
    }
    const off = ctx.hub.subscribe((ch, p) => {
      if (ch === 'agent') busy.agent(p as Parameters<BusySet['agent']>[0])
      else if (ch === 'task') busy.task(p as Parameters<BusySet['task']>[0])
      else if (ch !== 'settings') return
      sync()
    })
    for (const a of ctx.agents.list()) busy.agent(a)
    for (const t of ctx.tasks.list()) busy.task(t)
    sync()
    return () => (off(), stop())
  },
}
export default keepawake
