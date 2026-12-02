/** The end of a command's output for the event log: whole lines only (never a line cut in half), and `cut` counts the lines left out so the tab can say so. A single last line longer than `max` is the one case that still starts mid-line (`partial`). */
export function outputTail(s: string, max = 2048): { tail: string; cut?: number; partial?: true } {
  if (s.length <= max) return { tail: s }
  const from = s.length - max
  const nl = s[from - 1] === '\n' ? from : s.indexOf('\n', from) + 1
  const lines = (x: string): number => (x.match(/\n/g) ?? []).length
  if (nl === 0 || nl >= s.length) return { tail: s.slice(from), cut: lines(s.slice(0, from)), partial: true } // no line start inside the window
  return { tail: s.slice(nl), cut: lines(s.slice(0, nl)) }
}
