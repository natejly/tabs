/** Most recently visited keys, oldest first. Visiting moves a key to the end; the oldest fall off past `max`. */
export function touchKeys(keys: readonly string[], key: string, max: number): string[] {
  const next = [...keys.filter((k) => k !== key), key]
  return next.length > max ? next.slice(next.length - max) : next
}
