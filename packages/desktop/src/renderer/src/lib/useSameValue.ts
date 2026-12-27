import { useRef } from 'react'

type Kept<T> = { v: T; json: string | undefined }
/** `v`, or the previous object while it reads the same (as JSON). */
export function sameValue<T>(last: Kept<T> | undefined, v: T): Kept<T> {
  if (last && last.v === v) return last
  const json = JSON.stringify(v)
  return { v: last && last.json === json ? last.v : v, json }
}
/** A re-read that changed nothing then does not re-render what memoizes on the object. */
export function useSameValue<T>(v: T): T {
  const last = useRef<Kept<T>>(undefined)
  last.current = sameValue(last.current, v)
  return last.current.v
}
