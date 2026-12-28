/** The screen of a Docker box: the commands baked into the display image (`box-display`, `scrot`, `xdotool`, `socat`). The Docker half of the sandbox adapter. */
import type { ChildProcess } from 'node:child_process'
import { spawnCli } from './backend.js'
import type { DisplayAction, DisplayStream, Sandbox, SandboxDisplay } from '../../slots.js'
import { recordError } from '../../errors.js'
import { DEFAULT_BOX_IMAGE, resolveImage, type DockerFn } from './docker.js'

export const SCREEN = { width: 1280, height: 800 }
// The locale is for `xdotool type`: in the C locale a box starts in, it refuses anything that is not ASCII.
const ENV = ['env', 'DISPLAY=:1', 'LANG=C.UTF-8']
const KEYS = /^[A-Za-z0-9_+\- ]{1,100}$/
const BUTTON = { left: '1', middle: '2', right: '3' } as const
const WHEEL = { up: '4', down: '5', left: '6', right: '7' } as const
export const MAX_TYPE_CHARS = 2000
const START_BACKSTOP_MS = 150_000
const INPUT_BACKSTOP_MS = 90_000
/** Base64 of one picture. A busy screen is well over the 100,000 characters kept of ordinary output, and a cut JPEG shows only its top. */
const PICTURE_CHARS = 8_000_000
const CLEAR_LOCK = 'pgrep -r R,S,D -u chrome -x Xvfb >/dev/null || rm -f /tmp/.X1-lock /tmp/.X11-unix/X1; exec box-display'

type Spawn = (cmd: string, args: string[]) => ChildProcess

const int = (v: unknown, lo: number, hi: number, what: string): string => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what} must be a whole number from ${lo} to ${hi}`)
  return String(v)
}
const point = (x: unknown, y: unknown): string[] => [int(x, 0, SCREEN.width - 1, 'x'), int(y, 0, SCREEN.height - 1, 'y')]

const MODIFIERS = ['ctrl', 'shift', 'alt', 'super'] as const
const SINGLE_KEY = /^[A-Za-z0-9_\-]{1,40}$/
/** xdotool command words are not key names: as a key they would start another command in the same call. */
const KEY_WORDS = new Set(['exec', 'sleep', 'click', 'mousemove', 'key', 'type', 'search'])
export const MAX_PATH_POINTS = 20
export const MIN_REGION = 16

const modifiers = (m: unknown): string[] => {
  if (m === undefined) return []
  if (!Array.isArray(m) || m.length > MODIFIERS.length || new Set(m).size !== m.length || !m.every((k) => typeof k === 'string' && (MODIFIERS as readonly string[]).includes(k))) throw new Error(`modifiers must be a list of ${MODIFIERS.join(', ')}`)
  return m as string[]
}
const button = (b: unknown): string => {
  if (b !== undefined && b !== 'left' && b !== 'middle' && b !== 'right') throw new Error('button must be left, middle or right')
  return BUTTON[(b as keyof typeof BUTTON | undefined) ?? 'left']
}
const singleKey = (k: unknown): string => {
  if (typeof k !== 'string' || !SINGLE_KEY.test(k) || KEY_WORDS.has(k.toLowerCase())) throw new Error('key must be one xdotool key name such as "shift" or "a"')
  return k
}
/** Modifiers held around one command: keydown before, keyup after, all in one xdotool call. */
const wrapMods = (mods: string[], body: string[]): string[] => (mods.length ? ['keydown', ...mods, ...body, 'keyup', ...mods] : body)

/** One action as xdotool argv. Pure; user text is a single argv element after `--`, never interpolated into a shell. */
export function xdotoolArgs(a: DisplayAction): string[] {
  switch (a.type) {
    case 'click': {
      const count = a.count ?? 1
      if (![1, 2, 3].includes(count)) throw new Error('count must be 1, 2 or 3')
      return wrapMods(modifiers(a.modifiers), ['mousemove', ...point(a.x, a.y), 'click', '--repeat', String(count), '--delay', '60', button(a.button)])
    }
    case 'move': return ['mousemove', ...point(a.x, a.y)]
    case 'drag': {
      const b = button(a.button)
      const via: string[] = []
      if (a.path !== undefined) {
        if (!Array.isArray(a.path) || a.path.length < 1 || a.path.length > MAX_PATH_POINTS) throw new Error(`path must have 1 to ${MAX_PATH_POINTS} points`)
        for (const p of a.path) via.push('mousemove', ...point(p?.x, p?.y))
      }
      if (a.toX !== undefined || a.toY !== undefined || a.path === undefined) {
        if (a.toX === undefined || a.toY === undefined) throw new Error('drag needs a destination')
        via.push('mousemove', ...point(a.toX, a.toY))
      }
      return ['mousemove', ...point(a.x, a.y), 'mousedown', b, ...via, 'mouseup', b]
    }
    case 'keydown': return ['keydown', singleKey(a.key)]
    case 'keyup': return ['keyup', singleKey(a.key)]
    case 'hold': {
      const k = singleKey(a.key)
      if (typeof a.seconds !== 'number' || !Number.isFinite(a.seconds) || a.seconds < 0.1 || a.seconds > 10) throw new Error('seconds must be from 0.1 to 10')
      return ['keydown', k, 'sleep', String(a.seconds), 'keyup', k]
    }
    case 'mousedown':
    case 'mouseup': {
      if ((a.x === undefined) !== (a.y === undefined)) throw new Error('give both x and y, or neither')
      return [...(a.x === undefined ? [] : ['mousemove', ...point(a.x, a.y)]), a.type, button(a.button)]
    }
    case 'type':
      if (typeof a.text !== 'string' || !a.text || a.text.length > MAX_TYPE_CHARS) throw new Error(`text must be 1 to ${MAX_TYPE_CHARS} characters`)
      return ['type', '--delay', '12', '--clearmodifiers', '--', a.text]
    case 'key':
      if (typeof a.keys !== 'string' || !KEYS.test(a.keys)) throw new Error('keys must be xdotool key names such as "Return" or "ctrl+l"')
      return ['key', '--clearmodifiers', '--', ...a.keys.trim().split(/\s+/)]
    case 'scroll':
      return wrapMods(modifiers(a.modifiers), ['mousemove', ...point(a.x, a.y), 'click', '--repeat', int(a.amount, 1, 50, 'amount'), WHEEL[a.dir]])
  }
}

/** The same action as separate xdotool calls, one per key command: `keydown`, `key` and `keyup` read key names up to the end of their call, so a chain such as `keydown ctrl mousemove ...` is not safe to rely on. Mouse commands have fixed argument counts and stay chained. Run in order; `xdotoolSteps(a).flat()` equals `xdotoolArgs(a)`. */
export function xdotoolSteps(a: DisplayAction): string[][] {
  const args = xdotoolArgs(a)
  switch (a.type) {
    case 'hold': return [args.slice(0, 2), args.slice(2, 4), args.slice(4)]
    case 'click':
    case 'scroll': {
      const n = modifiers(a.modifiers).length
      if (!n) return [args]
      return [args.slice(0, 1 + n), args.slice(1 + n, args.length - 1 - n), args.slice(args.length - 1 - n)]
    }
    default: return [args]
  }
}

/** What undoes a failed action's held state (a key or button left down), as xdotool argv; undefined when nothing can stay down. */
export function releaseArgs(a: DisplayAction): string[] | undefined {
  switch (a.type) {
    case 'hold': return ['keyup', singleKey(a.key)]
    case 'click':
    case 'scroll': { const m = modifiers(a.modifiers); return m.length ? ['keyup', ...m] : undefined }
    case 'drag': return ['mouseup', button(a.button)]
    default: return undefined
  }
}

/** A screen region as the five integers the crop script takes (checked inside the screen). */
function regionArgs(r: { x: number; y: number; width: number; height: number }, maxWidth: number | undefined): string[] {
  const x = Number(int(r?.x, 0, SCREEN.width - MIN_REGION, 'x')), y = Number(int(r?.y, 0, SCREEN.height - MIN_REGION, 'y'))
  const w = Number(int(r?.width, MIN_REGION, SCREEN.width - x, 'width')), h = Number(int(r?.height, MIN_REGION, SCREEN.height - y, 'height'))
  return [x, y, w, h, Number(int(maxWidth ?? SCREEN.width, MIN_REGION, SCREEN.width, 'maxWidth'))].map(String)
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
      if (!opt.peek) await awake(id)
      const r = await run(['exec', name(id), ...ENV, 'sh', '-c', `f=$(mktemp /tmp/s.XXXXXX.png) && trap 'rm -f "$f"' EXIT && scrot -o ${opt.pointer ? '-p ' : ''}"$f" && convert "$f" -resize "\${1}x" -quality 70 jpg:- | base64 -w0${opt.pixels ? ` && printf '\\n' && { identify -format '%#' "$f" 2>/dev/null || true; }` : ''}`, 'sh', String(w)], { killAfterMs: INPUT_BACKSTOP_MS, maxOutput: PICTURE_CHARS })
      const [b64 = '', pixels = ''] = r.stdout.trim().split('\n')
      if (r.code !== 0 || !b64 || r.cut) { const err = new Error(`Screenshot failed: ${r.stderr.trim() || (r.cut ? 'the picture is too large' : `exit code ${r.code}`)}`); if (!opt.peek) recordError(err, { source: 'exec', scope: 'display', botId: id }); throw err }
      return { jpegBase64: b64, width: w, height: Math.round((SCREEN.height * w) / SCREEN.width), ...(pixels ? { pixels } : {}) }
    },
    async zoom(id, region, opt = {}) {
      const [x, y, w, h, mw] = regionArgs(region, opt.maxWidth)
      opt.signal?.throwIfAborted()
      await awake(id)
      // The five integers are positional parameters: no value is ever part of the script text.
      const r = await run(['exec', name(id), ...ENV, 'sh', '-c', 'f=$(mktemp /tmp/s.XXXXXX.png) && trap \'rm -f "$f"\' EXIT && scrot -o -p "$f" && convert "$f" -crop "${3}x${4}+${1}+${2}" +repage -resize "${5}x>" -quality 70 jpg:- | base64 -w0', 'sh', x, y, w, h, mw], { killAfterMs: INPUT_BACKSTOP_MS, signal: opt.signal, maxOutput: PICTURE_CHARS })
      const b64 = r.stdout.trim()
      if (r.code !== 0 || !b64 || r.cut) { const err = new Error(`Zoom failed: ${r.stderr.trim() || (r.cut ? 'the picture is too large' : `exit code ${r.code}`)}`); recordError(err, { source: 'exec', scope: 'display', botId: id }); throw err }
      const width = Math.min(Number(w), Number(mw))
      return { jpegBase64: b64, width, height: Math.round((Number(h) * width) / Number(w)) }
    },
    async input(id, a, io) {
      const steps = xdotoolSteps(a)
      io?.signal?.throwIfAborted()
      await awake(id)
      io?.signal?.throwIfAborted() // Stop can land while the box wakes
      const xd = (argv: string[], signal?: AbortSignal) => run(['exec', name(id), ...ENV, 'xdotool', ...argv], { killAfterMs: INPUT_BACKSTOP_MS, signal })
      // A held key or button must never stay down: when the call fails (or is stopped), release it with a second call that ignores the stop signal.
      const release = releaseArgs(a)
      let r: Awaited<ReturnType<typeof xd>>
      r = { code: 0, stdout: '', stderr: '' } as Awaited<ReturnType<typeof xd>>
      try {
        for (const step of steps) { r = await xd(step, io?.signal); if (r.code !== 0) break }
      } catch (e) { if (release) await xd(release).catch(() => undefined); throw e }
      if (r.code !== 0 && release) await xd(release).catch(() => undefined)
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
