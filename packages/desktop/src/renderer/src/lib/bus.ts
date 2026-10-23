/** App-wide event bus. Events: 'new-conversation' (⌘N), 'stop-run' (⌘.), 'prefill' (detail: string, fills the Composer). Chat/Composer listen. */
export const bus = new EventTarget()
export type BusEvent = 'new-conversation' | 'stop-run' | 'prefill'
export const emit = (name: BusEvent, detail?: string): void => { bus.dispatchEvent(new CustomEvent(name, { detail })) }
/** Subscribe; returns an unsubscribe function (use in useEffect cleanup). */
export function on(name: BusEvent, cb: (detail?: string) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent<string | undefined>).detail)
  bus.addEventListener(name, h)
  return () => bus.removeEventListener(name, h)
}
