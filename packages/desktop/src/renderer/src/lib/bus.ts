/** App-wide event bus. Events: 'new-conversation' (⌘N), 'stop-run' (⌘.). Chat listens. 'open-onboarding' (Settings replay): the welcome tour listens. */
export const bus = new EventTarget()
export type BusEvent = 'new-conversation' | 'stop-run' | 'open-onboarding' | 'open-computer' | 'talk:toggle'
/** 'talk:toggle' carries the agentId as its detail (the /talk provider listens). */
export const emit = (name: BusEvent, detail?: unknown): void => { bus.dispatchEvent(new CustomEvent(name, { detail })) }
/** Subscribe; returns an unsubscribe function (use in useEffect cleanup). */
export function on(name: BusEvent, cb: (detail?: unknown) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent).detail)
  bus.addEventListener(name, h)
  return () => bus.removeEventListener(name, h)
}
