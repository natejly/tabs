export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>

/** Latest published version of an npm package (the registry's `latest` tag). */
export async function latestOf(pkg: string, f: Fetch = fetch as Fetch): Promise<string | undefined> {
  try {
    const r = await f(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`, { signal: AbortSignal.timeout(15_000) })
    const v = r.ok ? ((await r.json()) as { version?: unknown }).version : undefined
    return typeof v === 'string' ? v : undefined
  } catch { return undefined }
}
/** When a version was published (ms), from the package's `time` map: for "install a release a day after it ships". The full document is big, so only auto-update asks. */
export async function releasedAt(pkg: string, version: string, f: Fetch = fetch as Fetch): Promise<number | undefined> {
  try {
    const r = await f(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}`, { signal: AbortSignal.timeout(30_000) })
    const t = r.ok ? ((await r.json()) as { time?: Record<string, string> }).time?.[version] : undefined
    const ms = t ? Date.parse(t) : NaN
    return Number.isFinite(ms) ? ms : undefined
  } catch { return undefined }
}
