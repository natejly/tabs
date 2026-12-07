/** The slice of Vite's `import.meta.hot` this needs. */
export interface HotData { data: Record<string, unknown> }

/**
 * A value made once and kept across hot updates of the module that defines it. A React context re-created by an HMR re-run of its module is a
 * different object from the one the still-mounted provider holds, so a freshly mounted consumer threw "useApp outside provider" (dev only).
 * Without HMR (production, tests) this is just `make()`.
 */
export function hotStable<T>(hot: HotData | undefined, key: string, make: () => T): T {
  if (!hot) return make()
  if (!(key in hot.data)) hot.data[key] = make()
  return hot.data[key] as T
}
