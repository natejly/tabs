import { api } from '../../../api'

let cached: { at: number; on: boolean } | null = null
/** The "open panels proactively" setting (off by default), re-read at most every 10 s. */
export async function proactiveOn(): Promise<boolean> {
  if (cached && Date.now() - cached.at < 10_000) return cached.on
  const on = await api.settings().then((s) => s.plugins?.['claude-code']?.proactivePanels === true).catch(() => false)
  cached = { at: Date.now(), on }
  return on
}
