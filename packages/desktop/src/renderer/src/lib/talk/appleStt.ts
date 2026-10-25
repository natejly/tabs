/**
 * On-device Apple speech (SFSpeechRecognizer, via the boathouse-stt helper) with the same shape as LiveStt,
 * so a call turn can use either. Fed from the same echo-cancelled mic frames.
 */
import type { AppleSttEvent } from '@boathouse/protocol'
import { toPcm16 } from './liveStt'

export interface AppleSttIo {
  open(): Promise<boolean>
  send(kind: 'S' | 'A' | 'C' | 'D', payload?: Uint8Array): void
  close(): Promise<void> | void
  on(cb: (e: AppleSttEvent) => void): () => void
}
export interface AppleSttOpts { io: AppleSttIo; sampleRate: number; prerollMs?: number; timeoutMs?: number; onDelta?(t: string): void; onFailed?(why: string): void }

const bytes = (p: Int16Array) => new Uint8Array(p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength))

export function createAppleStt(o: AppleSttOpts) {
  const ring: Int16Array[] = []
  let ringLen = 0
  const ringMax = Math.round(((o.prerollMs ?? 300) * o.sampleRate) / 1000)
  let up = false, dead = false, streaming = false, sent = 0, text = ''
  let waiting: { resolve(t: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> } | null = null
  const settle = (f: (w: NonNullable<typeof waiting>) => void) => { const w = waiting; waiting = null; if (w) { clearTimeout(w.timer); f(w) } }
  const die = (why: string) => {
    if (dead) return
    dead = true; up = false
    settle((w) => w.reject(new Error(why)))
    off(); o.onFailed?.(why)
  }
  const off = o.io.on((e) => {
    if (e.t === 'ready') up = true
    else if (e.t === 'partial') { text = e.text; o.onDelta?.(text) }
    else if (e.t === 'final') settle((w) => w.resolve(e.text.trim()))
    else if (e.t === 'error') die(e.message)
    else if (e.t === 'exit') die('helper exited')
  })
  void o.io.open().then((ok) => { if (!ok) die('unavailable') }, () => die('unavailable'))
  const out = (p: Int16Array) => { o.io.send('A', bytes(p)); sent += p.length }
  return {
    get up(): boolean { return up && !dead },
    get text(): string { return text },
    push(f: Float32Array): void {
      if (dead) return
      const pcm = toPcm16(f)
      if (streaming) { out(pcm); return }
      ring.push(pcm); ringLen += pcm.length
      while (ring.length > 1 && ringLen - ring[0]!.length >= ringMax) ringLen -= ring.shift()!.length
    },
    start(): void {
      if (dead || !up || streaming) return
      o.io.send('S', new TextEncoder().encode(String(o.sampleRate)))
      streaming = true; sent = 0; text = ''
      for (const p of ring.splice(0)) out(p)
      ringLen = 0
    },
    commit(): Promise<string> {
      if (dead || !up) return Promise.reject(new Error('apple speech is down'))
      if (!streaming || sent < o.sampleRate / 10) { streaming = false; return Promise.reject(new Error('no audio streamed')) }
      streaming = false
      settle((w) => w.reject(new Error('superseded')))
      o.io.send('C')
      return new Promise((resolve, reject) => {
        waiting = { resolve, reject, timer: setTimeout(() => { waiting = null; text ? resolve(text.trim()) : reject(new Error('apple speech timed out')) }, o.timeoutMs ?? 2500) }
      })
    },
    discard(): void { if (!streaming) return; streaming = false; text = ''; if (!dead) o.io.send('D') },
    context(_turns: string[]): void { /* on-device recognizer takes no context */ },
    close(): void { if (dead) return; dead = true; up = false; settle((w) => w.reject(new Error('closed'))); off(); void o.io.close() },
  }
}
export type AppleStt = ReturnType<typeof createAppleStt>
