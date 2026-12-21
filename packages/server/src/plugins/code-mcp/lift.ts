import { redactSecrets } from '../../redact.js'

/**
 * Secrets written into a server's arguments or URL (`--token abc`, `Authorization: Bearer abc`, `?key=abc`, `user:pw@host`, or a value shaped like a key).
 * `lift` hands each secret part to `put` and keeps what it returns in its place; an existing `${REF}` is not a secret. Used when a server is saved (the secret
 * is sealed and the text keeps a reference) and when an agent's config is read (the secret is left behind).
 */
const REF = /^\$\{[^}]*\}$/
const plainRef = (v: string): boolean => v === '' || REF.test(v)
const NAME = '(?:key|token|secret|pass(?:word|wd)?|pwd|auth(?:orization)?|credential|signature|sig|bearer|cookie|(?<![a-z])(?:pat|pw|jwt)(?![a-z]))'
const NOTFILE = '(?![\\w-]*-(?:file|path|dir|url)$)' // `--key-file x` names a file, not a secret
const FLAG = new RegExp(`^--?${NOTFILE}[\\w-]*${NAME}[\\w-]*$`, 'i')
const EQ = new RegExp(`^(--?${NOTFILE.replace('$)', '(?==))')}[\\w-]*${NAME}[\\w-]*=)([\\s\\S]+)$`, 'i')
const HEADER = new RegExp(`^(?!-)([\\w-]*${NAME}[\\w-]*\\s*[:=]\\s*(?:(?:Bearer|Basic|Token)\\s+)?)([\\s\\S]+)$`, 'i')
const BARE = /^((?:Bearer|Basic|Token)\s+)(\S[\s\S]*)$/i
const QUERY = new RegExp(`([?&;#]([^=&#\\s]*))=([^&#\\s]*)`, 'g')
const URLISH = /^[a-z][a-z0-9+.-]{0,19}:\/\//i
const shaped = (v: string): boolean => redactSecrets(v) !== v

export function liftUrl(u: string, put: (secret: string) => string): string {
  let out = u.replace(/^([a-z][a-z0-9+.-]{0,19}:\/\/[^\s/:@?#]+:)([^\s/@?#]+)(@)/i, (m, a: string, pw: string, at: string) => (plainRef(pw) ? m : a + put(pw) + at))
  out = out.replace(QUERY, (m, head: string, name: string, v: string) => (!plainRef(v) && (new RegExp(NAME, 'i').test(safe(name)) || shaped(decodeURIComponent(safe(v)))) ? `${head}=${put(v)}` : m))
  return out
}
const safe = (v: string): string => { try { return decodeURIComponent(v) } catch { return v } }

export function liftArgs(args: string[], put: (secret: string) => string): string[] {
  return args.map((a, i) => {
    const prev = args[i - 1]
    if (prev && FLAG.test(prev) && !a.startsWith('-') && !plainRef(a)) return put(a) // `--token abc`
    const eq = EQ.exec(a)
    if (eq && !plainRef(eq[2]!)) return eq[1] + put(eq[2]!)
    const h = HEADER.exec(a)
    if (h && !plainRef(h[2]!)) return h[1] + put(h[2]!)
    const b = BARE.exec(a)
    if (b && !plainRef(b[2]!)) return b[1] + put(b[2]!)
    if (URLISH.test(a)) return liftUrl(a, put)
    return shaped(a) ? put(a) : a
  })
}
