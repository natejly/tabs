/** The screen of a Docker box: the commands baked into the display image (`box-display`, `scrot`, `xdotool`, `socat`). The Docker half of the sandbox adapter. */
import type { ChildProcess } from 'node:child_process'
import { spawnCli } from './backend.js'
import type { DisplayAction, DisplayStream, Sandbox, SandboxDisplay } from '../../slots.js'
import { recordError } from '../../errors.js'
import { DEFAULT_BOX_IMAGE, resolveImage, type DockerFn } from './docker.js'

export const SCREEN = { width: 1280, height: 800 }
const ENV = ['env', 'DISPLAY=:1']
const KEYS = /^[A-Za-z0-9_+\- ]{1,100}$/
const BUTTON = { left: '1', middle: '2', right: '3' } as const
const WHEEL = { up: '4', down: '5', left: '6', right: '7' } as const
export const MAX_TYPE_CHARS = 2000
const START_BACKSTOP_MS = 150_000
const INPUT_BACKSTOP_MS = 90_000
const CLEAR_LOCK = 'pgrep -r R,S,D -u chrome -x Xvfb >/dev/null || rm -f /tmp/.X1-lock /tmp/.X11-unix/X1; exec box-display'

type Spawn = (cmd: string, args: string[]) => ChildProcess

const int = (v: unknown, lo: number, hi: number, what: string): string => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what} must be a whole number from ${lo} to ${hi}`)
  return String(v)
}
const point = (x: unknown, y: unknown): string[] => [int(x, 0, SCREEN.width - 1, 'x'), int(y, 0, SCREEN.height - 1, 'y')]

/** One action as xdotool argv. Pure; user text is a single argv element after `--`, never interpolated into a shell. */
export function xdotoolArgs(a: DisplayAction): string[] {
  switch (a.type) {
    case 'click': {
      const count = a.count ?? 1
      if (![1, 2, 3].includes(count)) throw new Error('count must be 1, 2 or 3')
      return ['mousemove', ...point(a.x, a.y), 'click', '--repeat', String(count), '--delay', '60', BUTTON[a.button ?? 'left']]
    }
    case 'move': return ['mousemove', ...point(a.x, a.y)]
    case 'drag': {
      if (a.toX === undefined || a.toY === undefined) throw new Error('drag needs a destination')
      return ['mousemove', ...point(a.x, a.y), 'mousedown', '1', 'mousemove', ...point(a.toX, a.toY), 'mouseup', '1']
    }
    case 'type':
      if (typeof a.text !== 'string' || !a.text || a.text.length > MAX_TYPE_CHARS) throw new Error(`text must be 1 to ${MAX_TYPE_CHARS} characters`)
      return ['type', '--delay', '12', '--clearmodifiers', '--', a.text]
    case 'key':
      if (typeof a.keys !== 'string' || !KEYS.test(a.keys)) throw new Error('keys must be xdotool key names such as "Return" or "ctrl+l"')
      return ['key', '--clearmodifiers', '--', ...a.keys.trim().split(/\s+/)]
    case 'scroll':
      return ['mousemove', ...point(a.x, a.y), 'click', '--repeat', int(a.amount, 1, 50, 'amount'), WHEEL[a.dir]]
  }
}

export function createDockerDisplay(o: { box: Pick<Sandbox, 'exec' | 'state' | 'isolated'>; run: DockerFn; name: (agentId: string) => string; spawn?: Spawn; /** CLI that execs socat. Docker when omitted. */ bin?: string; /** The configured box image (Config.boxImage). */ image?: string; /** After the screen came up (e.g. re-hide the dock). Best effort. */ onReady?: (agentId: string) => Promise<void> }): SandboxDisplay & { closeAll(agentId: string): void; openPipe(agentId: string, target: number | 'cdp'): Promise<DisplayStream> } {
  const { box, run, name } = o
  const bin = o.bin ?? 'docker'
  const spawn: Spawn = o.spawn ?? ((c, a) => spawnCli(c, a, { stdio: ['pipe', 'pipe', 'ignore'] }))
  const ensuring = new Map<string, Promise<'ready' | 'unavailable'>>()
  const streams = new Map<string, Set<DisplayStream>>()
  const noDisplay = new Set<string>()
  /** Starts the box if needed and re-arms its idle stop (the box's own exec counts as activity). */
  const awake = (id: string) => box.exec(id, ':')

  async function start(id: string): Promise<'ready' | 'unavailable'> {
    await awake(id)
    // On an isolated box the screen and browser belong to the `chrome` user (the Bot's shell must not own them); the root exec below only reads and types.
    const asChrome = (await box.isolated?.(id)) ? ['-u', 'chrome'] : []
    // The script waits up to 60 s per stage; the host-side kill is only a backstop for a hung `docker exec`.
    // Images in the wild: PID 1 never reaps and /tmp survives a stop, so a stale X lock (naming a PID alive in the fresh VM) must go before box-display runs. A live Xvfb keeps its lock.
    const go = () => run(['exec', ...asChrome, name(id), 'sh', '-c', CLEAR_LOCK], { killAfterMs: START_BACKSTOP_MS })
    let r = await go()
    if (r.code !== 0 && r.code !== null && r.code !== 127) r = await go() // once: the script's x11vnc start can race its own exec
    if (r.code === 0) {
      noDisplay.delete(id)
      await o.onReady?.(id).catch(() => undefined)
      // The dock's Terminal runs as `box` (never `chrome`, which owns the browser profile); a listener there opens it when the dock asks. Best effort: no terminal is not fatal.
      if (asChrome.length) await run(['exec', '-u', 'box', name(id), 'box-term-listen'], { killAfterMs: 10_000 }).catch(() => undefined)
      return 'ready'
    }
    if (r.code === 127 || /not found|executable file/i.test(r.stderr)) return (noDisplay.add(id), 'unavailable')
    const err = new Error(`The screen did not start: ${r.stderr.trim() || (r.code === null ? 'it took longer than 2.5 minutes' : `exit code ${r.code}`)}. Reset this Bot's computer in Settings if it keeps happening.`)
    recordError(err, { source: 'exec', scope: 'display', botId: id })
    throw err
  }

  /** A raw byte pipe inside the box (one `docker exec socat` per pipe): to 127.0.0.1:<port>, or `'cdp'`, the browser's unix socket (only `chrome` can open it). Not wrapped in busy(): a watching window must not keep an idle box awake. */
  async function openPipe(id: string, target: number | 'cdp'): Promise<DisplayStream> {
    const child = target === 'cdp'
      ? spawn(bin, ['exec', '-i', '-u', 'chrome', name(id), 'socat', '-', 'UNIX-CONNECT:/home/chrome/run/cdp.sock'])
      : spawn(bin, ['exec', '-i', name(id), 'socat', '-', `TCP:127.0.0.1:${int(target, 1, 65535, 'port')}`])
    let closed = false
    const closeCbs: (() => void)[] = []
    const set = streams.get(id) ?? streams.set(id, new Set()).get(id)!
    const stream: DisplayStream = {
      send: (b) => void child.stdin?.write(b),
      onData: (cb) => void child.stdout?.on('data', cb),
      onClose: (cb) => void (closed ? cb() : closeCbs.push(cb)),
      close: () => { child.kill(); fin() },
    }
    const fin = () => { if (closed) return; closed = true; set.delete(stream); closeCbs.splice(0).forEach((f) => f()) }
    set.add(stream)
    child.stdin?.on('error', () => {})
    child.on('close', fin)
    child.on('error', (e) => { recordError(e, { source: 'exec', scope: target === 'cdp' ? 'cdp' : 'display', botId: id }); fin() })
    return stream
  }

  return {
    size: SCREEN,
    ensure(id) {
      let p = ensuring.get(id)
      if (!p) ensuring.set(id, (p = start(id).finally(() => ensuring.delete(id))))
      return p
    },
    async status(id) {
      const s = await box.state(id)
      if (s === 'unavailable') return 'unavailable'
      if (s === 'absent') {
        noDisplay.delete(id)
        // A new box would start from the resolved image: the plain node image has no screen.
        return (await resolveImage(o.image ?? DEFAULT_BOX_IMAGE, run)) === DEFAULT_BOX_IMAGE ? 'unavailable' : 'asleep'
      }
      if (s === 'stopped') return noDisplay.has(id) ? 'unavailable' : 'asleep'
      const up = await run(['exec', name(id), ...ENV, 'xdotool', 'getdisplaygeometry']).catch(() => undefined)
      if (up?.code === 0) return 'ready'
      const has = await run(['exec', name(id), 'sh', '-c', 'command -v box-display']).catch(() => undefined)
      return has?.code === 0 ? 'asleep' : 'unavailable'
    },
    async screenshot(id, opt = {}) {
      const w = Number(int(opt.maxWidth ?? SCREEN.width, 16, SCREEN.width, 'maxWidth'))
      await awake(id)
      const r = await run(['exec', name(id), ...ENV, 'sh', '-c', 'f=$(mktemp /tmp/s.XXXXXX.png) && trap \'rm -f "$f"\' EXIT && scrot -o "$f" && convert "$f" -resize "${1}x" -quality 70 jpg:- | base64 -w0', 'sh', String(w)], { killAfterMs: INPUT_BACKSTOP_MS })
      const b64 = r.stdout.trim()
      if (r.code !== 0 || !b64) { const err = new Error(`Screenshot failed: ${r.stderr.trim() || `exit code ${r.code}`}`); recordError(err, { source: 'exec', scope: 'display', botId: id }); throw err }
      return { jpegBase64: b64, width: w, height: Math.round((SCREEN.height * w) / SCREEN.width) }
    },
    async input(id, a, io) {
      const args = xdotoolArgs(a)
      io?.signal?.throwIfAborted()
      await awake(id)
      io?.signal?.throwIfAborted() // Stop can land while the box wakes
      const r = await run(['exec', name(id), ...ENV, 'xdotool', ...args], { killAfterMs: INPUT_BACKSTOP_MS, signal: io?.signal })
      if (r.code !== 0) { const err = new Error(`Input failed: ${r.stderr.trim() || `exit code ${r.code}`}`); recordError(err, { source: 'exec', scope: 'display', botId: id }); throw err }
    },
    openPipe,
    async view(id) {
      return { kind: 'rfb', open: () => openPipe(id, 5900) }
    },
    /** Reset or delete of a Bot: end every viewer pipe. */
    closeAll(id) {
      for (const s of [...(streams.get(id) ?? [])]) s.close()
    },
  }
}
