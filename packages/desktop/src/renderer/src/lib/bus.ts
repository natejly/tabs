/** App-wide event bus. Events: 'new-conversation' (⌘N), 'stop-run' (⌘.). Chat listens. 'open-onboarding' (Settings replay): the welcome tour listens. */
export const bus = new EventTarget()
export type BusEvent = 'new-conversation' | 'stop-run' | 'open-onboarding' | 'open-computer'
export const emit = (name: BusEvent): void => { bus.dispatchEvent(new Event(name)) }
/** Subscribe; returns an unsubscribe function (use in useEffect cleanup). */
export function on(name: BusEvent, cb: () => void): () => void {
  bus.addEventListener(name, cb)
  return () => bus.removeEventListener(name, cb)
}
