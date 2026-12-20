/** Small pure helpers of the file viewer: line endings, audio peaks, heading slugs, shebang language. */

/** The text a textarea shows: it always holds LF. */
export const normalizeLf = (t: string): string => t.replace(/\r\n?/g, '\n')

const endings = (t: string): string[] => t.match(/\r\n|\r|\n/g) ?? []

/**
 * The edited text (LF only, as a textarea gives it) with the original file's line endings put back, mixed ones included.
 * Lines before the first change and after the last keep the ending they had; new lines in between take the original's most common ending.
 */
export function restoreEndings(original: string, edited: string): string {
  const oe = endings(original)
  if (!oe.some((e) => e !== '\n')) return edited
  const a = normalizeLf(original).split('\n'), b = edited.split('\n')
  let head = 0
  while (head < a.length - 1 && head < b.length - 1 && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - 1 - head && tail < b.length - 1 - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const count = new Map<string, number>()
  for (const e of oe) count.set(e, (count.get(e) ?? 0) + 1)
  const dominant = [...count.entries()].sort((x, y) => y[1] - x[1])[0]![0]
  let out = ''
  for (let i = 0; i < b.length; i++) {
    out += b[i]
    if (i === b.length - 1) break
    const fromEnd = b.length - 2 - i // index of this break counted from the last one
    out += i < head ? oe[i] ?? dominant : fromEnd < tail ? oe[oe.length - 1 - fromEnd] ?? dominant : dominant
  }
  return out
}

/** `n` bars (0..1) of the loudest sample in each equal slice of `samples`. */
export function peaks(samples: Float32Array, n: number): number[] {
  const out: number[] = []
  const step = Math.max(1, Math.floor(samples.length / n))
  let top = 0
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let k = i * step, e = Math.min(samples.length, k + step); k < e; k++) m = Math.max(m, Math.abs(samples[k]!))
    out.push(m); top = Math.max(top, m)
  }
  return top > 0 ? out.map((v) => v / top) : out
}

/** GitHub-style heading anchors: lower case, punctuation dropped, spaces to dashes, repeats numbered. `seen` is shared across one document. */
export function slugOf(text: string, seen: Map<string, number>): string {
  const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
  const n = seen.get(base) ?? 0
  seen.set(base, n + 1)
  return n ? `${base}-${n}` : base
}

const SHEBANG: [RegExp, string][] = [[/^(ba|z|k|da|a)?sh$/, 'bash'], [/^python[\d.]*$/, 'python'], [/^(node|deno|bun|tsx|ts-node)$/, 'typescript']]
/** The language a script names on its `#!` line (`#!/usr/bin/env python3`), or ''. */
export function shebangLang(text: string): string {
  const m = /^#!\s*(\S+)(?:\s+(?:-\S+\s+)*(\S+))?/.exec(text)
  if (!m) return ''
  const bin = m[1]!.split('/').pop()!
  const prog = bin === 'env' ? (m[2] ?? '').split('/').pop()! : bin
  return SHEBANG.find(([re]) => re.test(prog))?.[1] ?? ''
}
