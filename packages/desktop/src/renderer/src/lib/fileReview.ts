// Pure logic behind the file review view (unit-tested): which Bot change needs a look, the stale-base check, unsaved text kept across relaunch, line ranges.

export interface VersionLite { version: number; author?: string }

/** The Bot change waiting for the owner: the trailing run of agent versions, compared with the last version the owner has seen (their own version before the run, or the one they marked Reviewed inside it). Null when nothing is waiting. */
export function reviewRange(versions: VersionLite[], reviewed: number): { from: number; to: number; changes: number } | null {
  const rows = [...versions].sort((x, y) => y.version - x.version)
  const latest = rows[0]
  if (!latest || latest.author !== 'agent' || reviewed >= latest.version) return null
  let i = 0
  while (i < rows.length && rows[i]!.author === 'agent') i++
  const before = rows[i]?.version ?? 0 // the newest version that is not the Bot's
  const from = Math.max(before, reviewed)
  if (from < 1 || !rows.some((r) => r.version === from)) return null // v1 written by a Bot has nothing before it to compare with
  return { from, to: latest.version, changes: rows.filter((r) => r.version > from && r.version <= latest.version).length }
}

export const CONFLICT_MSG = 'Bot changed this file while you were editing. Review the diff.'

/** What the editor should do about the server's version while it is open. */
export function editState(o: { dirty: boolean; baseVersion: number; serverVersion: number }): 'ok' | 'adopt' | 'conflict' {
  if (o.serverVersion <= o.baseVersion) return 'ok'
  return o.dirty ? 'conflict' : 'adopt'
}

// Unsaved text lives in renderer storage under fileId + the version it was typed on, so a draft is never applied to a file that moved on without a look.
const PREFIX = 'boathouse.fileDraft:'
export const draftKey = (fileId: string, baseVersion: number): string => `${PREFIX}${fileId}:v${baseVersion}`
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>

/** Keep `text` as the draft for this base, or drop the draft when it equals the saved text. Storage may be blocked: never throws. */
export function putDraft(store: Store | undefined, fileId: string, baseVersion: number, text: string, saved: string): void {
  try {
    if (text === saved) store?.removeItem(draftKey(fileId, baseVersion))
    else store?.setItem(draftKey(fileId, baseVersion), text)
  } catch { /* storage blocked or full */ }
}

/** The newest unsaved draft of a file and the version it was typed on, or null. */
export function findDraft(store: Store | undefined, fileId: string): { base: number; text: string } | null {
  try {
    if (!store || typeof store.key !== 'function' || store.length === undefined) return null
    let best: { base: number; text: string } | null = null
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      const m = k?.startsWith(`${PREFIX}${fileId}:v`) ? Number(k.slice(`${PREFIX}${fileId}:v`.length)) : NaN
      const text = Number.isInteger(m) ? store.getItem(k!) : null
      if (text !== null && (!best || m > best.base)) best = { base: m, text }
    }
    return best
  } catch { return null }
}

/** Forget every draft of a file (saved, or discarded on purpose). */
export function clearDrafts(store: Store | undefined, fileId: string): void {
  try {
    if (!store || typeof store.key !== 'function' || store.length === undefined) return
    const dead: string[] = []
    for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k?.startsWith(`${PREFIX}${fileId}:v`)) dead.push(k) }
    dead.forEach((k) => store.removeItem(k))
  } catch { /* storage blocked */ }
}

/** 1-based inclusive line range of the characters [start, end) of `text`. A selection that ends right after a newline does not include the next line. */
export function lineRange(text: string, start: number, end: number): { from: number; to: number } {
  const s = Math.max(0, Math.min(start, end)), e = Math.max(start, end)
  const at = (i: number) => text.slice(0, i).split('\n').length
  const from = at(s)
  const to = e > s && text[e - 1] === '\n' ? at(e - 1) : at(e)
  return { from, to: Math.max(from, to) }
}

/** The prompt text of an ask-to-change; the file id, version and range travel beside it as the viewing ref, so this stays human. */
export const askPrompt = (o: { name: string; version: number; from: number; to: number; ask: string }): string =>
  `${o.name} v${o.version}, ${o.from === o.to ? `line ${o.from}` : `lines ${o.from}-${o.to}`}: ${o.ask.trim()}`

const LANGS: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', json: 'json', sh: 'bash', bash: 'bash', zsh: 'bash', py: 'python', html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', css: 'css', yml: 'yaml', yaml: 'yaml', sql: 'sql', swift: 'swift', md: 'markdown', markdown: 'markdown', diff: 'diff', patch: 'diff' }
/** The highlighter's language for a file name, or '' (plain text). */
export const langOf = (name: string): string => LANGS[name.toLowerCase().split('.').pop() ?? ''] ?? ''
