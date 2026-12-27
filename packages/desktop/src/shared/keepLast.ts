/** For a state that is sent when it changes: whoever starts listening later is told the last value first. */
export function keepLast<T>(listen: (fn: (v: T) => void) => () => void): (cb: (v: T) => void) => () => void {
  let last: { v: T } | undefined
  listen((v) => { last = { v } })
  return (cb) => { if (last) cb(last.v); return listen(cb) }
}
