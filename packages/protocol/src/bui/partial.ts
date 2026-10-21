const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' }

/** Reads a JSON string body starting after its opening quote. `end` is the index after the closing quote, or -1 while unterminated. A trailing incomplete escape is left out. */
function readString(s: string, from: number): { value: string; end: number } {
  let out = ''
  for (let i = from; i < s.length; i++) {
    const c = s[i]!
    if (c === '"') return { value: out, end: i + 1 }
    if (c !== '\\') { out += c; continue }
    const e = s[i + 1]
    if (e === undefined) break
    if (e === 'u') {
      const hex = s.slice(i + 2, i + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break
      out += String.fromCharCode(parseInt(hex, 16))
      i += 5
    } else {
      out += ESC[e] ?? e
      i++
    }
  }
  return { value: out, end: -1 }
}

/** Index after the value starting at `i` (string, object/array or scalar), or -1 if it has not fully arrived. */
function skipValue(s: string, i: number): number {
  if (s[i] === '"') return readString(s, i + 1).end
  if (s[i] === '{' || s[i] === '[') {
    let depth = 0
    for (; i < s.length; i++) {
      const c = s[i]
      if (c === '"') { i = readString(s, i + 1).end - 1; if (i < 0) return -1 }
      else if (c === '{' || c === '[') depth++
      else if ((c === '}' || c === ']') && --depth === 0) return i + 1
    }
    return -1
  }
  const m = /^[^,}\]\s]+/.exec(s.slice(i))
  const end = i + (m?.[0].length ?? 0)
  return end < s.length ? end : -1 // a scalar still at the end may be incomplete
}

/**
 * The value of top-level string field `field` in PARTIAL JSON object text, as far as it has arrived.
 * Undefined until the field's value has started. Never throws; every prefix's result is a prefix of the next one's.
 */
export function partialJsonString(json: string, field: string): string | undefined {
  const ws = (i: number) => { while (i < json.length && /\s/.test(json[i]!)) i++; return i }
  let i = ws(0)
  if (json[i] !== '{') return undefined
  for (i = ws(i + 1); i < json.length; i = ws(i)) {
    if (json[i] === ',') { i++; continue }
    if (json[i] !== '"') return undefined
    const key = readString(json, i + 1)
    if (key.end < 0) return undefined
    i = ws(key.end)
    if (json[i] !== ':') return undefined
    i = ws(i + 1)
    if (i >= json.length) return undefined
    if (key.value === field) return json[i] === '"' ? readString(json, i + 1).value : undefined
    i = skipValue(json, i)
    if (i < 0) return undefined
  }
  return undefined
}
