import type { AudioCapture } from '@boathouse/protocol'

/** Pure and runner-agnostic (the renderer has no node types): pass node:test's `test` from the caller. */
export function audioCaptureContract(name: string, make: () => AudioCapture | Promise<AudioCapture>, test: (name: string, fn: () => Promise<void>) => void): void {
  const ok = (c: boolean, msg: string) => { if (!c) throw new Error(msg) }
  test(`${name}: probe then start yields me; stop ends every track`, async () => {
    const a = await make()
    ok((await a.probe()) === 'available', 'probe')
    const t = await a.start({})
    ok(t.me.readyState === 'live', 'me live')
    await a.stop()
    ok(t.me.readyState === 'ended' && (!t.them || t.them.readyState === 'ended'), 'tracks ended')
  })
  test(`${name}: a second start without stop is refused`, async () => {
    const a = await make()
    await a.start({})
    let refused = false
    await a.start({}).catch(() => { refused = true })
    ok(refused, 'second start refused')
    await a.stop()
  })
}
