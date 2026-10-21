/**
 * The ONE place the computer plugin reaches the Bot's sandbox. Types here mirror the `Sandbox` slot interface in
 * docs/superpowers/specs/2026-10-22-capability-slots-design.md; when slots land, replace this file's body with
 * `ctx.slots.get('sandbox', { agent })` and import the types from slots.ts. Nothing else in the plugin imports box.ts.
 */
import type { BoxState } from '@grokbot/protocol'
import { boxName, dockerCli, type Box } from '../../box.js'
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { createDockerDisplay } from './docker-display.js'

export interface ExecOpts { timeoutSec?: number; signal?: AbortSignal; onChunk?: (s: string) => void }
export interface ExecResult { output: string; exitCode: number | null }
export type DisplayAction =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: 1 | 2 | 3 }
  | { type: 'move' | 'drag'; x: number; y: number; toX?: number; toY?: number }
  | { type: 'type'; text: string }
  | { type: 'key'; keys: string }
  | { type: 'scroll'; x: number; y: number; dir: 'up' | 'down' | 'left' | 'right'; amount: number }
export interface DisplayStream { send(b: Buffer): void; onData(cb: (b: Buffer) => void): void; onClose(cb: () => void): void; close(): void }
export type DisplayView =
  | { kind: 'rfb'; open(): Promise<DisplayStream> }
  | { kind: 'url'; url: string; control?: boolean }
export interface SandboxDisplay {
  size: { width: number; height: number }
  /** `unavailable` when this sandbox has no display image. Starts the box and the screen on first use. */
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  /** `ready`: the screen is up. `asleep`: it would start on `ensure`. `unavailable`: no display image (or no Docker). Never starts anything. */
  status(agentId: string): Promise<'ready' | 'asleep' | 'unavailable'>
  screenshot(agentId: string, o?: { maxWidth?: number }): Promise<{ jpegBase64: string; width: number; height: number }>
  input(agentId: string, a: DisplayAction): Promise<void>
  view(agentId: string): Promise<DisplayView>
}
export interface Sandbox {
  state(agentId: string): Promise<BoxState>
  label(agentId: string): string
  exec(agentId: string, command: string, o?: ExecOpts): Promise<ExecResult>
  readFile(agentId: string, path: string): Promise<string>
  writeFile(agentId: string, path: string, content: string): Promise<void>
  list(agentId: string, path: string): Promise<string>
  reset(agentId: string): Promise<void>
  display?: SandboxDisplay
  /**
   * EXTENSION beyond the slot spec, needed by `browser:box` to reach Chromium's loopback DevTools port: a raw byte pipe to 127.0.0.1:<port>
   * inside the sandbox. Either the slot spec adds it to `Sandbox`, or `browser:box` moves into the docker sandbox provider.
   */
  pipe?(agentId: string, port: number): Promise<DisplayStream>
}

const cache = new WeakMap<Box, Sandbox>()
const overrides = new WeakMap<Ctx, Sandbox>()
/** Tests: run the plugin against a fake sandbox (with or without a screen). */
export const useSandbox = (ctx: Ctx, s: Sandbox): void => void overrides.set(ctx, s)

/** Today: the Docker box in `ctx.box`, plus its screen. `agent` is unused until a Bot can pick its own sandbox. */
export function sandboxFor(ctx: Ctx, _agent?: Agent | string): Sandbox {
  const o = overrides.get(ctx)
  if (o) return o
  let s = cache.get(ctx.box)
  if (!s) {
    const box = ctx.box
    const display = createDockerDisplay({ box, run: dockerCli, name: boxName, image: ctx.cfg.boxImage })
    s = {
      state: (a) => box.state(a), exec: (a, c, o) => box.exec(a, c, o), readFile: (a, p) => box.readFile(a, p), writeFile: (a, p, c) => box.writeFile(a, p, c),
      list: (a, p) => box.list(a, p), reset: (a) => box.reset(a), label: boxName,
      display, pipe: display.openPipe,
    }
    cache.set(box, s)
  }
  return s
}
